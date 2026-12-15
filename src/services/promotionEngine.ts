import {
  FlavorRecipe,
  PriceCategoryOption,
  ProductCategory,
  PromotionRule,
} from '../types';
import { getEffectivePriceCategories, getRecipeSellingPrice } from './fifoEngine';

export interface PromoCartItemInput {
  id: string;
  productId: string;
  name: string;
  category: string;
  unitPrice: number;
  qty: number;
  flavor1?: string;
  flavor2?: string;
  category1?: string;
  category2?: string;
}

export interface EvaluatedPromotion {
  promo: PromotionRule;
  eligible: boolean;
  isApplied: boolean;
  /** จำนวนเงินที่ลดได้จริงสำหรับโปรฯ นี้ (บาท) */
  discountAmount: number;
  matchedQty: number;
  matchedSubtotal: number;
  /** ข้อความแนะนำ Upsell กรณียังขาดอีกนิดจะครบเงื่อนไข */
  nearMissHint?: string;
}

export interface CartPromotionEvaluation {
  subtotal: number;
  itemDiscountTotal: number;
  billDiscountTotal: number;
  totalDiscount: number;
  netTotal: number;
  /** โปรฯ ที่เข้าเงื่อนไขทั้งหมด (พร้อมสถานะว่าถูกเลือกใช้อยู่หรือไม่) */
  eligiblePromotions: EvaluatedPromotion[];
  /** โปรฯ ที่กำลังถูกใช้งานอยู่ในบิลนี้ */
  appliedPromotions: EvaluatedPromotion[];
  /** คำแนะนำ Upsell กรณีขาดอีกนิดเดียวจะครบเงื่อนไข */
  nearMissHints: { promoId: string; promoName: string; message: string }[];
  /** ส่วนลดราย Item ต่อ cartItem.id */
  itemDiscountsByCartId: Record<string, { discount: number; promoNames: string[] }>;
  /** สรุปชื่อโปรฯ ที่ใช้ในบิลนี้ (คั่นด้วย ", ") */
  appliedPromoSummary: string;
}

export interface AllocatedUnitDiscount {
  netAmount: number;
  discountAmount: number;
  promotionLabel: string;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function resolveRecipePriceGroupId(
  recipe: FlavorRecipe,
  allGroups: PriceCategoryOption[]
): string | null {
  if (recipe.priceCategoryId === 'custom') return null;
  if (recipe.priceCategoryId && allGroups.some((g) => g.id === recipe.priceCategoryId)) {
    return recipe.priceCategoryId;
  }
  const price = getRecipeSellingPrice(recipe);
  const matched = allGroups.find((g) => g.singlePrice === price);
  return matched ? matched.id : null;
}

function doesCartItemMatchPromo(
  item: PromoCartItemInput,
  promo: PromotionRule,
  recipesById: Map<string, FlavorRecipe>,
  recipesByName: Map<string, FlavorRecipe>,
  categoriesById: Map<string, ProductCategory>,
  allGroups: PriceCategoryOption[]
): boolean {
  if (promo.targetType === 'all') return true;

  // ค้นหาสูตรที่ตรงกับ item (รองรับทั้งสินค้าปกติและ 2 รส)
  const matchedRecipes: FlavorRecipe[] = [];
  const direct = recipesById.get(item.productId);
  if (direct) matchedRecipes.push(direct);
  if (matchedRecipes.length === 0 && item.flavor1) {
    const r1 = recipesByName.get(item.flavor1.trim().toLowerCase());
    if (r1) matchedRecipes.push(r1);
  }
  if (item.flavor2) {
    const r2 = recipesByName.get(item.flavor2.trim().toLowerCase());
    if (r2 && !matchedRecipes.some((r) => r.id === r2.id)) matchedRecipes.push(r2);
  }
  if (matchedRecipes.length === 0) {
    const byName = recipesByName.get(item.name.trim().toLowerCase());
    if (byName) matchedRecipes.push(byName);
  }

  if (promo.targetType === 'recipes') {
    const targetIds = promo.targetRecipeIds || [];
    if (targetIds.length === 0) return false;
    if (targetIds.includes(item.productId)) return true;
    return matchedRecipes.some((r) => targetIds.includes(r.id));
  }

  if (promo.targetType === 'category') {
    const targetCatIds = promo.targetCategoryIds || [];
    if (targetCatIds.length === 0) return false;
    const targetCatNames = new Set(
      targetCatIds
        .map((id) => categoriesById.get(id)?.name?.trim().toLowerCase())
        .filter(Boolean) as string[]
    );
    if (
      matchedRecipes.some(
        (r) =>
          (r.categoryId && targetCatIds.includes(r.categoryId)) ||
          targetCatNames.has((r.category || '').trim().toLowerCase())
      )
    ) {
      return true;
    }
    const itemCatNames = [item.category, item.category1, item.category2]
      .map((c) => (c || '').trim().toLowerCase())
      .filter(Boolean);
    return itemCatNames.some((c) => targetCatNames.has(c));
  }

  if (promo.targetType === 'price_group') {
    const targetGroupIds = promo.targetPriceGroupIds || [];
    if (targetGroupIds.length === 0) return false;
    if (
      matchedRecipes.some((r) => {
        const gid = resolveRecipePriceGroupId(r, allGroups);
        return gid !== null && targetGroupIds.includes(gid);
      })
    ) {
      return true;
    }
    // fallback: เทียบราคาต่อชิ้นตรงกับ Price Group
    return allGroups.some(
      (g) => targetGroupIds.includes(g.id) && g.singlePrice === item.unitPrice
    );
  }

  return false;
}

function computePromoDiscount(
  promo: PromotionRule,
  matchedQty: number,
  baseAmount: number
): number {
  if (baseAmount <= 0 || promo.discountValue <= 0) return 0;

  let raw = 0;
  if (promo.discountType === 'percent') {
    raw = (baseAmount * promo.discountValue) / 100;
    if (promo.maxDiscountAmount && promo.maxDiscountAmount > 0) {
      raw = Math.min(raw, promo.maxDiscountAmount);
    }
  } else {
    // discountType === 'amount'
    const minQty = Math.max(0, promo.minQty || 0);
    if (promo.scope === 'item') {
      const basis = promo.amountBasis || (minQty > 1 ? 'per_bundle' : 'per_unit');
      if (basis === 'per_bundle') {
        const bundles =
          promo.repeatPerMinQty && minQty > 0 ? Math.floor(matchedQty / minQty) : 1;
        raw = bundles * promo.discountValue;
      } else {
        raw = matchedQty * promo.discountValue;
      }
    } else {
      // bill-level amount
      const bundles =
        promo.repeatPerMinQty && minQty > 1 ? Math.floor(matchedQty / minQty) : 1;
      raw = bundles * promo.discountValue;
    }
  }

  return round2(Math.min(Math.max(0, raw), baseAmount));
}

export function evaluateCartPromotions(params: {
  cart: PromoCartItemInput[];
  promotions: PromotionRule[];
  recipes: FlavorRecipe[];
  categories: ProductCategory[];
  priceCategories?: PriceCategoryOption[];
  selectedPromotionIds: string[];
  dismissedAutoPromotionIds: string[];
}): CartPromotionEvaluation {
  const {
    cart,
    promotions,
    recipes,
    categories,
    priceCategories,
    selectedPromotionIds,
    dismissedAutoPromotionIds,
  } = params;

  const subtotal = round2(cart.reduce((sum, item) => sum + item.unitPrice * item.qty, 0));

  if (cart.length === 0 || promotions.length === 0) {
    return {
      subtotal,
      itemDiscountTotal: 0,
      billDiscountTotal: 0,
      totalDiscount: 0,
      netTotal: subtotal,
      eligiblePromotions: [],
      appliedPromotions: [],
      nearMissHints: [],
      itemDiscountsByCartId: {},
      appliedPromoSummary: '',
    };
  }

  const allGroups = getEffectivePriceCategories(priceCategories);
  const recipesById = new Map<string, FlavorRecipe>();
  const recipesByName = new Map<string, FlavorRecipe>();
  for (const r of recipes) {
    recipesById.set(r.id, r);
    recipesByName.set(r.name.trim().toLowerCase(), r);
  }
  const categoriesById = new Map<string, ProductCategory>();
  for (const c of categories) {
    categoriesById.set(c.id, c);
  }

  const activePromos = [...promotions]
    .filter((p) => p.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  // ขั้นตอน 1: ประเมินเงื่อนไขของทุกโปรฯ
  interface PromoMatchInfo {
    promo: PromotionRule;
    matchedItems: PromoCartItemInput[];
    matchedQty: number;
    matchedSubtotal: number;
    eligible: boolean;
    isApplied: boolean;
    nearMissHint?: string;
  }

  const matchInfos: PromoMatchInfo[] = activePromos.map((promo) => {
    const matchedItems = cart.filter((item) =>
      doesCartItemMatchPromo(item, promo, recipesById, recipesByName, categoriesById, allGroups)
    );
    const matchedQty = matchedItems.reduce((sum, i) => sum + i.qty, 0);
    const matchedSubtotal = round2(
      matchedItems.reduce((sum, i) => sum + i.unitPrice * i.qty, 0)
    );

    const minQty = Math.max(0, promo.minQty || 0);
    const minAmount = Math.max(0, promo.minAmount || 0);

    const hasMatchedItems = matchedQty > 0;
    const meetsQty = minQty <= 0 || matchedQty >= minQty;
    const meetsAmount =
      minAmount <= 0 ||
      (promo.scope === 'bill' && promo.targetType === 'all'
        ? subtotal >= minAmount
        : matchedSubtotal >= minAmount);

    const eligible = hasMatchedItems && meetsQty && meetsAmount;

    let nearMissHint: string | undefined;
    if (!eligible && hasMatchedItems) {
      if (minQty > 0 && matchedQty < minQty) {
        const diff = minQty - matchedQty;
        nearMissHint = `เพิ่มอีก ${diff} ชิ้น เพื่อรับโปรฯ "${promo.name}"`;
      } else if (minAmount > 0) {
        const currentAmt =
          promo.scope === 'bill' && promo.targetType === 'all' ? subtotal : matchedSubtotal;
        if (currentAmt < minAmount) {
          const diff = Math.ceil(minAmount - currentAmt);
          nearMissHint = `เพิ่มอีก ฿${diff} เพื่อรับโปรฯ "${promo.name}"`;
        }
      }
    }

    const isApplied =
      eligible &&
      ((promo.applyMode === 'auto' && !dismissedAutoPromotionIds.includes(promo.id)) ||
        selectedPromotionIds.includes(promo.id));

    return {
      promo,
      matchedItems,
      matchedQty,
      matchedSubtotal,
      eligible,
      isApplied,
      nearMissHint,
    };
  });

  // ขั้นตอน 2: คำนวณส่วนลดราย Item ที่ถูก Apply ก่อน
  const itemRemainingByCartId: Record<string, number> = {};
  const itemDiscountsByCartId: Record<string, { discount: number; promoNames: string[] }> = {};
  for (const item of cart) {
    itemRemainingByCartId[item.id] = round2(item.unitPrice * item.qty);
    itemDiscountsByCartId[item.id] = { discount: 0, promoNames: [] };
  }

  let itemDiscountTotal = 0;
  const evaluatedMap = new Map<string, EvaluatedPromotion>();

  for (const info of matchInfos) {
    if (info.promo.scope !== 'item') continue;

    // ยอดคงเหลือของสินค้าที่เข้าเงื่อนไข
    const remainingMatchedSum = round2(
      info.matchedItems.reduce((sum, i) => sum + (itemRemainingByCartId[i.id] || 0), 0)
    );
    const previewBase = info.isApplied ? remainingMatchedSum : info.matchedSubtotal;
    const discountAmount = info.eligible
      ? computePromoDiscount(info.promo, info.matchedQty, previewBase)
      : 0;

    if (info.isApplied && discountAmount > 0 && remainingMatchedSum > 0) {
      let distributed = 0;
      info.matchedItems.forEach((mItem, idx) => {
        const rem = itemRemainingByCartId[mItem.id] || 0;
        if (rem <= 0) return;
        const share =
          idx === info.matchedItems.length - 1
            ? round2(Math.min(rem, discountAmount - distributed))
            : round2(Math.min(rem, (discountAmount * rem) / remainingMatchedSum));
        if (share > 0) {
          itemRemainingByCartId[mItem.id] = round2(rem - share);
          itemDiscountsByCartId[mItem.id].discount = round2(
            itemDiscountsByCartId[mItem.id].discount + share
          );
          itemDiscountsByCartId[mItem.id].promoNames.push(info.promo.name);
          distributed = round2(distributed + share);
        }
      });
      itemDiscountTotal = round2(itemDiscountTotal + distributed);
    }

    evaluatedMap.set(info.promo.id, {
      promo: info.promo,
      eligible: info.eligible,
      isApplied: info.isApplied,
      discountAmount,
      matchedQty: info.matchedQty,
      matchedSubtotal: info.matchedSubtotal,
      nearMissHint: info.nearMissHint,
    });
  }

  // ขั้นตอน 3: คำนวณส่วนลดท้ายบิล (Bill-level) จากยอดคงเหลือหลังหักราย Item
  let billRemaining = round2(Math.max(0, subtotal - itemDiscountTotal));
  let billDiscountTotal = 0;

  for (const info of matchInfos) {
    if (info.promo.scope !== 'bill') continue;

    const previewBase = info.isApplied ? billRemaining : Math.max(0, subtotal - itemDiscountTotal);
    const discountAmount = info.eligible
      ? computePromoDiscount(info.promo, info.matchedQty, previewBase)
      : 0;

    if (info.isApplied && discountAmount > 0) {
      const actual = round2(Math.min(billRemaining, discountAmount));
      billRemaining = round2(billRemaining - actual);
      billDiscountTotal = round2(billDiscountTotal + actual);
    }

    evaluatedMap.set(info.promo.id, {
      promo: info.promo,
      eligible: info.eligible,
      isApplied: info.isApplied,
      discountAmount,
      matchedQty: info.matchedQty,
      matchedSubtotal: info.matchedSubtotal,
      nearMissHint: info.nearMissHint,
    });
  }

  const allEvaluated = matchInfos
    .map((m) => evaluatedMap.get(m.promo.id)!)
    .filter(Boolean);

  const eligiblePromotions = allEvaluated.filter((e) => e.eligible);
  const appliedPromotions = eligiblePromotions.filter((e) => e.isApplied);
  const nearMissHints = allEvaluated
    .filter((e) => !e.eligible && e.nearMissHint)
    .slice(0, 2)
    .map((e) => ({
      promoId: e.promo.id,
      promoName: e.promo.name,
      message: e.nearMissHint!,
    }));

  const totalDiscount = round2(Math.min(subtotal, itemDiscountTotal + billDiscountTotal));
  const netTotal = round2(Math.max(0, subtotal - totalDiscount));
  const appliedPromoSummary = appliedPromotions.map((a) => a.promo.name).join(', ');

  return {
    subtotal,
    itemDiscountTotal,
    billDiscountTotal,
    totalDiscount,
    netTotal,
    eligiblePromotions,
    appliedPromotions,
    nearMissHints,
    itemDiscountsByCartId,
    appliedPromoSummary,
  };
}

/**
 * ปันส่วนส่วนลดราย Item + ส่วนลดท้ายบิลลงแต่ละหน่วย (PosSaleRow) อย่างแม่นยำถึงระดับสตางค์
 * เพื่อให้ผลรวม amount ของทุกแถวในบิลเท่ากับ netTotal 100% และ P&L ตรงเป๊ะ
 */
export function allocateDiscountsToUnits(
  cart: PromoCartItemInput[],
  evaluation: CartPromotionEvaluation
): AllocatedUnitDiscount[] {
  const units: {
    cartItemId: string;
    gross: number;
    itemDiscount: number;
    promoNames: string[];
  }[] = [];

  for (const item of cart) {
    const lineInfo = evaluation.itemDiscountsByCartId[item.id];
    const lineItemDiscount = lineInfo?.discount || 0;
    const linePromoNames = lineInfo?.promoNames || [];
    let distributedLine = 0;

    for (let q = 0; q < item.qty; q++) {
      const unitItemDiscount =
        q === item.qty - 1
          ? round2(Math.max(0, lineItemDiscount - distributedLine))
          : round2(lineItemDiscount / item.qty);
      distributedLine = round2(distributedLine + unitItemDiscount);
      units.push({
        cartItemId: item.id,
        gross: item.unitPrice,
        itemDiscount: Math.min(item.unitPrice, unitItemDiscount),
        promoNames: [...linePromoNames],
      });
    }
  }

  const billPromoNames = evaluation.appliedPromotions
    .filter((p) => p.promo.scope === 'bill')
    .map((p) => p.promo.name);

  const remainingAfterItem = units.map((u) => round2(Math.max(0, u.gross - u.itemDiscount)));
  const totalRemainingAfterItem = round2(
    remainingAfterItem.reduce((sum, v) => sum + v, 0)
  );

  let distributedBill = 0;
  return units.map((u, idx) => {
    let billShare = 0;
    if (evaluation.billDiscountTotal > 0 && totalRemainingAfterItem > 0) {
      const rem = remainingAfterItem[idx];
      billShare =
        idx === units.length - 1
          ? round2(Math.min(rem, Math.max(0, evaluation.billDiscountTotal - distributedBill)))
          : round2(
              Math.min(rem, (evaluation.billDiscountTotal * rem) / totalRemainingAfterItem)
            );
      distributedBill = round2(distributedBill + billShare);
    }

    const totalUnitDiscount = round2(Math.min(u.gross, u.itemDiscount + billShare));
    const netAmount = round2(Math.max(0, u.gross - totalUnitDiscount));
    const labels = [...u.promoNames];
    if (billShare > 0) {
      for (const bp of billPromoNames) {
        if (!labels.includes(bp)) labels.push(bp);
      }
    }

    return {
      netAmount,
      discountAmount: totalUnitDiscount,
      promotionLabel: labels.join(', '),
    };
  });
}

export function describePromotionRule(
  promo: PromotionRule,
  allGroups: PriceCategoryOption[],
  categories: ProductCategory[],
  recipes: FlavorRecipe[]
): string {
  const scopeText = promo.scope === 'bill' ? 'ท้ายบิล' : 'ราย Item';
  const discText =
    promo.discountType === 'percent'
      ? `ลด ${promo.discountValue}%${promo.maxDiscountAmount ? ` (สูงสุด ฿${promo.maxDiscountAmount})` : ''}`
      : promo.scope === 'item'
        ? promo.amountBasis === 'per_bundle'
          ? `ลด ฿${promo.discountValue}/ชุด`
          : `ลด ฿${promo.discountValue}/ชิ้น`
        : `ลด ฿${promo.discountValue}`;

  let targetText = 'ทุกสินค้า';
  if (promo.targetType === 'price_group') {
    const names = (promo.targetPriceGroupIds || [])
      .map((id) => allGroups.find((g) => g.id === id)?.name)
      .filter(Boolean);
    targetText = names.length > 0 ? `กลุ่ม ${names.join(', ')}` : 'กลุ่มราคาที่เลือก';
  } else if (promo.targetType === 'category') {
    const names = (promo.targetCategoryIds || [])
      .map((id) => categories.find((c) => c.id === id)?.name)
      .filter(Boolean);
    targetText = names.length > 0 ? `หมวด ${names.join(', ')}` : 'หมวดหมู่ที่เลือก';
  } else if (promo.targetType === 'recipes') {
    const names = (promo.targetRecipeIds || [])
      .map((id) => recipes.find((r) => r.id === id)?.name)
      .filter(Boolean);
    targetText =
      names.length > 2
        ? `${names.slice(0, 2).join(', ')} +${names.length - 2}`
        : names.join(', ') || 'สินค้าที่เลือก';
  }

  const condParts: string[] = [];
  if (promo.minQty && promo.minQty > 0) {
    condParts.push(
      `ครบ ${promo.minQty} ชิ้น${promo.repeatPerMinQty && promo.minQty > 1 ? ' (ทุกๆ ชุด)' : ''}`
    );
  }
  if (promo.minAmount && promo.minAmount > 0) {
    condParts.push(`ครบ ฿${promo.minAmount}`);
  }
  const condText = condParts.length > 0 ? `เมื่อซื้อ ${condParts.join(' และ ')}` : 'ไม่มีขั้นต่ำ';

  return `${scopeText} · ${discText} · ${targetText} · ${condText}`;
}
