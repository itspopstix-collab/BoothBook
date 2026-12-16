import React, { useState, useEffect, useMemo, useRef } from 'react';
import { AppDatabaseState, PosSaleRow, PosShiftRecord, SellingOption } from '../types';
import { getEffectivePriceCategories, getRecipeSellingPrice } from '../services/fifoEngine';
import { generatePromptPayPayload, generateQrDataUrl } from '../services/promptpay';
import {
  GATEWAY_BRAND_LABELS,
  createEdcPaymentViaWorker,
  getConfiguredGateways,
  pollEdcPaymentStatusViaWorker,
} from '../services/paymentVault';
import { getActiveBackend, queuePosSaleAndSync } from '../services/offlineSync';
import { formatBaht } from '../services/storage';
import {
  allocateDiscountsToUnits,
  evaluateCartPromotions,
} from '../services/promotionEngine';
import { describePricingMode } from './SellingOptionsManager';
import {
  ShoppingBag,
  Trash2,
  CheckCircle,
  QrCode,
  Banknote,
  CreditCard,
  AlertCircle,
  Loader2,
  Plus,
  Minus,
  RefreshCw,
  Tag,
  Package,
  Layers,
  X,
  MapPin,
  Sparkles,
  Clock,
} from 'lucide-react';

interface PosCashierViewProps {
  state: AppDatabaseState;
  onUpdateState?: (updater: (prev: AppDatabaseState) => AppDatabaseState) => void;
  onRecordSale: (sale: PosSaleRow, targetEventId?: string) => void;
  onSelectActiveEvent?: (eventId: string) => void;
  promptPayNumber?: string;
  onPendingChange?: (pendingCount: number) => void;
}

interface CartItem {
  id: string;
  productId: string;
  name: string;
  category: string;
  unitPrice: number;
  qty: number;
  optionLabel?: string;
  flavorsPerCup?: number;
  flavor1?: string;
  flavor2?: string;
  category1?: string;
  category2?: string;
}

export const PosCashierView: React.FC<PosCashierViewProps> = ({
  state,
  onUpdateState,
  onRecordSale,
  onSelectActiveEvent,
  promptPayNumber = '',
  onPendingChange,
}) => {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedPromotionIds, setSelectedPromotionIds] = useState<string[]>([]);
  const [dismissedAutoPromotionIds, setDismissedAutoPromotionIds] = useState<string[]>([]);
  const [shiftModalMode, setShiftModalMode] = useState<'open' | 'close' | 'history' | null>(null);
  const [shiftDateTimeInput, setShiftDateTimeInput] = useState<string>('');
  const [shiftNoteInput, setShiftNoteInput] = useState<string>('');
  const [shiftTargetEventId, setShiftTargetEventId] = useState<string>('');
  const [payMethod, setPayMethod] = useState<'cash' | 'qr' | 'edc'>('qr');
  const [cashReceived, setCashReceived] = useState<number>(0);
  const [qrImageUrl, setQrImageUrl] = useState<string>('');
  const [activeCatJump, setActiveCatJump] = useState<string>('');
  const categorySectionRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // EDC Auto-Close Payment Modal state
  const [edcSession, setEdcSession] = useState<{
    status: 'creating' | 'waiting' | 'succeeded' | 'error';
    orderBatchId: string;
    amount: number;
    chargeId?: string;
    mode?: 'qr' | 'terminal';
    qrImageUrl?: string;
    message?: string;
    error?: string;
  } | null>(null);
  const edcPollTimerRef = useRef<number | null>(null);
  const edcClosingRef = useRef(false);

  const paymentConfig = state.settings.paymentConfig;
  const configuredGateways = useMemo(
    () => getConfiguredGateways(paymentConfig),
    [paymentConfig]
  );
  const [selectedEdcGatewayId, setSelectedEdcGatewayId] = useState<string>(
    paymentConfig?.defaultGatewayId || configuredGateways[0]?.id || ''
  );
  const selectedEdcAccount = useMemo(
    () =>
      configuredGateways.find((g) => g.id === selectedEdcGatewayId) ||
      configuredGateways.find((g) => g.id === paymentConfig?.defaultGatewayId) ||
      configuredGateways[0] ||
      null,
    [configuredGateways, selectedEdcGatewayId, paymentConfig?.defaultGatewayId]
  );
  const edcBrandLabel = selectedEdcAccount
    ? selectedEdcAccount.label || GATEWAY_BRAND_LABELS[selectedEdcAccount.brand]
    : 'Payment Gateway';
  const isEdcConfigured = Boolean(selectedEdcAccount?.encryptedCredentials);

  const handleJumpToCategory = (cat: string) => {
    setActiveCatJump(cat);
    const el = categorySectionRefs.current[cat];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successToast, setSuccessToast] = useState<string | null>(null);

  // Master ตัวเลือกการขาย (Selling Options)
  const sellingOptions = useMemo<SellingOption[]>(
    () => [...(state.sellingOptions || [])].sort((a, b) => a.sortOrder - b.sortOrder),
    [state.sellingOptions]
  );
  const hasSellingOptions = sellingOptions.length > 0;
  // '__normal__' = ขายปกติรายชิ้น (Default เสมอ), '<optionId>' = ใช้ Master ตัวเลือกนั้น
  const [selectedOptionKey, setSelectedOptionKey] = useState<string>('__normal__');
  const [draftPicks, setDraftPicks] = useState<
    { id: string; name: string; category: string; price: number; priceCategoryId?: string }[]
  >([]);
  // โหมดระบุราคาขายเอง (fixed_price): เลือกได้ 1 รายการตอน Preview + กรอกราคาที่จะขายก่อนเพิ่มเข้าบิล
  const [customPricePreviewProd, setCustomPricePreviewProd] = useState<{
    id: string;
    name: string;
    category: string;
    price: number;
    image?: string;
  } | null>(null);
  const [customPriceInput, setCustomPriceInput] = useState<string>('');

  const activeSellingOption = useMemo(
    () =>
      selectedOptionKey !== '__normal__'
        ? sellingOptions.find((o) => o.id === selectedOptionKey) || null
        : null,
    [sellingOptions, selectedOptionKey]
  );

  // ถ้าตัวเลือกที่เคยเลือกถูกลบออก ให้กลับเป็นขายปกติ
  useEffect(() => {
    if (
      selectedOptionKey !== '__normal__' &&
      !sellingOptions.some((o) => o.id === selectedOptionKey)
    ) {
      setSelectedOptionKey('__normal__');
      setDraftPicks([]);
    }
  }, [sellingOptions, selectedOptionKey]);

  const priceGroups = useMemo(
    () => getEffectivePriceCategories(state.settings.priceCategories),
    [state.settings.priceCategories]
  );

  const getHalfPriceForProduct = (prod: { price: number; priceCategoryId?: string }): number => {
    if (prod.priceCategoryId && prod.priceCategoryId !== 'custom') {
      const grp = priceGroups.find((g) => g.id === prod.priceCategoryId);
      if (grp && typeof grp.halfPrice === 'number' && grp.halfPrice > 0) {
        return grp.halfPrice;
      }
    }
    return Math.round((prod.price / 2) * 100) / 100;
  };

  const computeOptionPrice = (
    opt: SellingOption,
    picks: { price: number; priceCategoryId?: string }[]
  ): number => {
    switch (opt.pricingMode) {
      case 'fixed_price':
        return opt.fixedPrice || 0;
      case 'half_sum':
        return picks.reduce((sum, p) => sum + getHalfPriceForProduct(p), 0);
      case 'sum_plus_addon':
        return picks.reduce((sum, p) => sum + p.price, 0) + (opt.addonPrice || 0);
      case 'normal':
      default:
        return picks.reduce((sum, p) => sum + p.price, 0);
    }
  };

  const isProductAllowedForOption = (
    prod: { id: string; categoryId: string | null },
    opt: SellingOption | null
  ): boolean => {
    if (!opt) return true;
    const catIds = opt.allowedCategoryIds || [];
    const recIds = opt.allowedRecipeIds || [];
    if (catIds.length === 0 && recIds.length === 0) return true;
    if (recIds.includes(prod.id)) return true;
    if (prod.categoryId && catIds.includes(prod.categoryId)) return true;
    return false;
  };

  const unlockedEvents = useMemo(
    () => (state.events || []).filter((e) => !e.isLocked),
    [state.events]
  );

  const addDaysToYmd = (ymd: string, days: number): string => {
    const parts = ymd.split('-').map(Number);
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return ymd;
    const dt = new Date(parts[0], parts[1] - 1, parts[2] + days);
    const yyyy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const dd = String(dt.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  };

  const isEventInShiftWindow = (
    ev: { startDate?: string; endDate?: string },
    dateStr: string
  ): boolean => {
    const start = (ev.startDate || '').trim();
    if (!start || !dateStr) return false;
    const end = (ev.endDate || start).trim();
    const endPlusOne = addDaysToYmd(end, 1);
    return dateStr >= start && dateStr <= endPlusOne;
  };

  const resolveEventForDateTime = (now: Date) => {
    // 1. ถ้ามีบูธที่กำลังเปิดกะอยู่ ให้ใช้บูธนั้นเป็นหลัก
    const openShiftEvent = unlockedEvents.find((ev) =>
      (ev.shifts || []).some((s) => s.status === 'open')
    );
    if (openShiftEvent) return openShiftEvent;

    // 2. ถ้าไม่ได้เปิดกะ อ่านวันที่ ณ ตอนนั้น แล้วหาบูธที่ช่วงวันที่ครอบคลุมวันนี้ (+1 วันหลังจบงาน)
    const todayStr = getLocalDateString(now);
    const matchingToday = unlockedEvents.filter((ev) => isEventInShiftWindow(ev, todayStr));
    if (matchingToday.length > 0) {
      return matchingToday.find((e) => e.status === 'active') || matchingToday[0];
    }

    // 3. Fallback: บูธที่เปิดอยู่ล่าสุด
    return (
      unlockedEvents.find((e) => e.status === 'active') ||
      unlockedEvents[0] || { id: '', name: 'ไม่มีบูธที่เปิดขายอยู่', location: '', posSales: [] }
    );
  };

  const activeEvent = useMemo(() => {
    return resolveEventForDateTime(new Date());
  }, [unlockedEvents]);

  const categoriesTable = useMemo(
    () => [...(state.categories || [])].sort((a, b) => a.sortOrder - b.sortOrder),
    [state.categories]
  );

  const products = useMemo(() => {
    const catNameById = new Map(categoriesTable.map((c) => [c.id, c.name]));
    return state.recipes.map((r) => ({
      id: r.id,
      name: r.name,
      categoryId: r.categoryId || null,
      category:
        (r.categoryId && catNameById.get(r.categoryId)) ||
        (r.category || '').trim() ||
        'ไม่มีหมวดหมู่',
      price: getRecipeSellingPrice(r),
      priceCategoryId: r.priceCategoryId,
      unitLabel: r.unitLabel || 'ชิ้น',
      image: r.image,
    }));
  }, [state.recipes, categoriesTable]);

  const categories = useMemo(() => {
    const orderedNames = categoriesTable
      .map((c) => c.name)
      .filter((name) => products.some((p) => p.category === name));
    const extras = new Set<string>();
    products.forEach((p) => {
      if (!orderedNames.includes(p.category)) extras.add(p.category);
    });
    return [...orderedNames, ...Array.from(extras)];
  }, [products, categoriesTable]);

  const promoEval = useMemo(
    () =>
      evaluateCartPromotions({
        cart,
        promotions: state.promotions || [],
        recipes: state.recipes || [],
        categories: state.categories || [],
        priceCategories: state.settings.priceCategories,
        selectedPromotionIds,
        dismissedAutoPromotionIds,
      }),
    [
      cart,
      state.promotions,
      state.recipes,
      state.categories,
      state.settings.priceCategories,
      selectedPromotionIds,
      dismissedAutoPromotionIds,
    ]
  );

  const cartSubtotal = promoEval.subtotal;
  const cartTotal = promoEval.netTotal;

  const handleTogglePromotion = (promoId: string, applyMode: 'suggest' | 'auto') => {
    if (applyMode === 'auto') {
      setDismissedAutoPromotionIds((prev) =>
        prev.includes(promoId) ? prev.filter((id) => id !== promoId) : [...prev, promoId]
      );
    } else {
      setSelectedPromotionIds((prev) =>
        prev.includes(promoId) ? prev.filter((id) => id !== promoId) : [...prev, promoId]
      );
    }
  };

  useEffect(() => {
    if (cart.length === 0) {
      if (selectedPromotionIds.length > 0) setSelectedPromotionIds([]);
      if (dismissedAutoPromotionIds.length > 0) setDismissedAutoPromotionIds([]);
    }
  }, [cart.length]);

  const totalItems = useMemo(() => {
    return cart.reduce((sum, item) => sum + item.qty, 0);
  }, [cart]);

  useEffect(() => {
    if (payMethod === 'qr' && cartTotal > 0 && promptPayNumber) {
      const payload = generatePromptPayPayload(promptPayNumber, cartTotal);
      generateQrDataUrl(payload).then(setQrImageUrl).catch(console.error);
    } else {
      setQrImageUrl('');
    }
  }, [payMethod, cartTotal, promptPayNumber]);

  const handleAddProduct = (prod: (typeof products)[number]) => {
    // 1. โหมด "ขายปกติ": เก็บลง Preview ก่อนเสมอ (แตะซ้ำเพื่อเอาออกจาก Preview ได้) แล้วค่อยกด Add เข้าบิล
    if (!hasSellingOptions || selectedOptionKey === '__normal__' || !activeSellingOption) {
      const existingIdx = draftPicks.findIndex((p) => p.id === prod.id);
      if (existingIdx !== -1) {
        setDraftPicks((prev) => prev.filter((_, i) => i !== existingIdx));
        return;
      }
      setDraftPicks((prev) => [
        ...prev,
        {
          id: prod.id,
          name: prod.name,
          category: prod.category,
          price: prod.price,
          priceCategoryId: prod.priceCategoryId,
        },
      ]);
      return;
    }

    // 2. โหมด Master ตัวเลือกการขาย
    if (!isProductAllowedForOption(prod, activeSellingOption)) return;

    // โหมดระบุราคาขายเองหน้า POS: เลือกได้แค่ 1 รายการตอน Preview แล้วกรอกราคาที่จะขายก่อนกด Add
    if (activeSellingOption.pricingMode === 'fixed_price') {
      if (customPricePreviewProd?.id === prod.id) {
        setCustomPricePreviewProd(null);
        setCustomPriceInput('');
      } else {
        setCustomPricePreviewProd({
          id: prod.id,
          name: prod.name,
          category: prod.category,
          price: prod.price,
          image: prod.image,
        });
        setCustomPriceInput(prod.price > 0 ? String(prod.price) : '');
      }
      return;
    }

    const requiredCount = Math.max(1, activeSellingOption.itemsPerUnit || 1);
    const existingIdx = draftPicks.findIndex((p) => p.id === prod.id);
    if (existingIdx !== -1) {
      // แตะซ้ำที่รายการที่เลือกอยู่ -> เอาออกจาก Preview
      setDraftPicks((prev) => prev.filter((_, i) => i !== existingIdx));
      return;
    }

    const pickedObj = {
      id: prod.id,
      name: prod.name,
      category: prod.category,
      price: prod.price,
      priceCategoryId: prod.priceCategoryId,
    };

    if (draftPicks.length < requiredCount) {
      setDraftPicks((prev) => [...prev, pickedObj]);
    } else {
      setDraftPicks((prev) => [...prev.slice(0, requiredCount - 1), pickedObj]);
    }
  };

  const handleConfirmNormalPreview = () => {
    if (draftPicks.length === 0) return;
    setCart((prev) => {
      let next = [...prev];
      for (const p of draftPicks) {
        const existing = next.find((c) => !c.optionLabel && c.productId === p.id);
        if (existing) {
          next = next.map((c) => (c.id === existing.id ? { ...c, qty: c.qty + 1 } : c));
        } else {
          next.push({
            id: `cart-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            productId: p.id,
            name: p.name,
            category: p.category,
            unitPrice: p.price,
            qty: 1,
            flavorsPerCup: 1,
            flavor1: p.name,
            flavor2: '',
            category1: p.category,
            category2: '',
          });
        }
      }
      return next;
    });
    setDraftPicks([]);
  };

  const handleRemoveFromDraft = (indexToRemove: number) => {
    setDraftPicks((prev) => prev.filter((_, i) => i !== indexToRemove));
  };

  const handleConfirmDraftPicks = () => {
    if (!activeSellingOption || draftPicks.length === 0) return;
    const requiredCount = Math.max(1, activeSellingOption.itemsPerUnit || 1);
    if (draftPicks.length < requiredCount) return;

    const unitPrice = computeOptionPrice(activeSellingOption, draftPicks);
    const combinedName = draftPicks.map((p) => p.name).join(' + ');
    const combinedKey = `${activeSellingOption.id}::${draftPicks.map((p) => p.id).join('+')}`;

    setCart((prev) => {
      const existing = prev.find((c) => c.productId === combinedKey);
      if (existing) {
        return prev.map((c) => (c.id === existing.id ? { ...c, qty: c.qty + 1 } : c));
      }
      return [
        ...prev,
        {
          id: `cart-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          productId: combinedKey,
          name: combinedName,
          category: draftPicks[0]?.category || '',
          unitPrice,
          qty: 1,
          optionLabel: activeSellingOption.name,
          flavorsPerCup: draftPicks.length,
          flavor1: draftPicks[0]?.name || combinedName,
          flavor2: draftPicks[1]?.name || '',
          category1: draftPicks[0]?.category || '',
          category2: draftPicks[1]?.category || '',
        },
      ];
    });
    setDraftPicks([]);
  };

  const handleConfirmCustomPricePreview = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!customPricePreviewProd || !activeSellingOption) return;
    const parsedPrice = parseFloat(customPriceInput);
    if (Number.isNaN(parsedPrice) || parsedPrice < 0) return;

    const key = `${activeSellingOption.id}::${customPricePreviewProd.id}::${parsedPrice}`;
    setCart((prev) => {
      const existing = prev.find((c) => c.productId === key);
      if (existing) {
        return prev.map((c) => (c.id === existing.id ? { ...c, qty: c.qty + 1 } : c));
      }
      return [
        ...prev,
        {
          id: `cart-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          productId: key,
          name: customPricePreviewProd.name,
          category: customPricePreviewProd.category,
          unitPrice: parsedPrice,
          qty: 1,
          optionLabel: activeSellingOption.name,
          flavorsPerCup: 1,
          flavor1: customPricePreviewProd.name,
          flavor2: '',
          category1: customPricePreviewProd.category,
          category2: '',
        },
      ];
    });
    setCustomPricePreviewProd(null);
    setCustomPriceInput('');
  };

  const handleChangeQty = (cartItemId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => (c.id === cartItemId ? { ...c, qty: c.qty + delta } : c))
        .filter((c) => c.qty > 0)
    );
  };

  const getLocalDateString = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const getOrCreateDeviceTag = () => {
    try {
      const key = 'boothbook_device_tag_v1';
      let tag = localStorage.getItem(key);
      if (!tag || !/^[A-Z0-9]{2}$/.test(tag)) {
        const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
        tag =
          chars[Math.floor(Math.random() * chars.length)] +
          chars[Math.floor(Math.random() * chars.length)];
        localStorage.setItem(key, tag);
      }
      return tag;
    } catch {
      return 'D1';
    }
  };

  const generateOrderBatchId = () => {
    const now = new Date();
    const dateStr = getLocalDateString(now);
    const deviceTag = getOrCreateDeviceTag();
    const randSeq = String((activeEvent.posSales?.length || 0) + 1).padStart(3, '0');
    const secStamp = String(now.getMinutes()).padStart(2, '0') + String(now.getSeconds()).padStart(2, '0');
    return `${dateStr.replace(/-/g, '').slice(2)}-${deviceTag}-${randSeq}-${secStamp}`;
  };

  const finalizeOrder = async (
    paymentLabel: 'QR' | 'Cash' | 'EDC',
    presetOrderBatchId?: string
  ) => {
    if (cart.length === 0 || isSubmitting) return;
    const now = new Date();
    const targetEvent = resolveEventForDateTime(now);
    if (!targetEvent.id) {
      alert('ยังไม่มีบูธที่เปิดขายอยู่ (หรือบูธทั้งหมดถูกล็อคแล้ว) กรุณาสร้างหรือปลดล็อคบูธในแท็บ "ออกบูธ & P&L" ก่อนครับ');
      return;
    }

    setIsSubmitting(true);
    try {
      const dateStr = getLocalDateString(now);
      const timeStr = now.toLocaleTimeString('en-GB');
      const orderBatchId = presetOrderBatchId || generateOrderBatchId();

      let seq = 0;
      let allSynced = true;
      let latestPending = 0;
      // บันทึก Snapshot ของ Consumables ที่ติ๊กเปิดหักสต็อกอัตโนมัติ ณ วินาทีที่ขายบิลนี้
      const activeDeductedPkgIds = (state.packagingItems || [])
        .filter((p) => p.autoDeductOnSale !== false && p.usagePerCup > 0)
        .map((p) => p.id);
      const deviceTag = getOrCreateDeviceTag();
      const unitDiscounts = allocateDiscountsToUnits(cart, promoEval);
      let unitIdx = 0;
      for (const item of cart) {
        for (let q = 0; q < item.qty; q++) {
          const alloc = unitDiscounts[unitIdx++];
          const saleRow: PosSaleRow = {
            id: `pos-${targetEvent.id}-${deviceTag}-${Date.now()}-${seq++}`,
            orderId: orderBatchId,
            date: dateStr,
            time: timeStr,
            type: item.optionLabel || 'item',
            flavorsPerCup: item.flavorsPerCup || 1,
            flavor1: item.flavor1 || item.name,
            flavor2: item.flavor2 || '',
            category1: item.category1 || item.category,
            category2: item.category2 || '',
            payment: paymentLabel,
            promotion: alloc?.promotionLabel || undefined,
            amount: alloc ? alloc.netAmount : item.unitPrice,
            discountAmount: alloc ? alloc.discountAmount : 0,
            eventName: targetEvent.name || undefined,
            deductedPackagingIds: activeDeductedPkgIds,
          };

          onRecordSale(saleRow, targetEvent.id);
          const res = await queuePosSaleAndSync(saleRow, targetEvent.id, state.settings);
          if (!res.syncedNow) allSynced = false;
          latestPending = res.pendingCount;
        }
      }

      onPendingChange?.(latestPending);
      const backendName =
        getActiveBackend(state.settings) === 'google_sheets' ? 'Google Sheets' : 'Supabase';
      setSuccessToast(
        allSynced
          ? `ปิดบิล #${orderBatchId} (${paymentLabel}) เรียบร้อย (${formatBaht(cartTotal)}) · ซิงค์ ${backendName} แล้ว`
          : `บันทึก #${orderBatchId} (${paymentLabel}) ลงเครื่องแล้ว (${formatBaht(cartTotal)}) · รอซิงค์เมื่อต่อเน็ต (${latestPending} รายการ)`
      );
      setCart([]);
      setSelectedPromotionIds([]);
      setDismissedAutoPromotionIds([]);
      setCashReceived(0);
      setTimeout(() => setSuccessToast(null), 3500);
    } catch (err: any) {
      alert(`เกิดข้อผิดพลาดในการบันทึกคำสั่งซื้อ: ${err?.message || err}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const stopEdcPolling = () => {
    if (edcPollTimerRef.current !== null) {
      window.clearInterval(edcPollTimerRef.current);
      edcPollTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => stopEdcPolling();
  }, []);

  const startEdcCheckout = async () => {
    if (cart.length === 0 || isSubmitting) return;
    if (!activeEvent.id) {
      alert('ยังไม่มีบูธที่เปิดขายอยู่ (หรือบูธทั้งหมดถูกล็อคแล้ว) กรุณาสร้างหรือปลดล็อคบูธในแท็บ "ออกบูธ & P&L" ก่อนครับ');
      return;
    }

    stopEdcPolling();
    edcClosingRef.current = false;
    const orderBatchId = generateOrderBatchId();

    if (!selectedEdcAccount?.encryptedCredentials) {
      setEdcSession({
        status: 'error',
        orderBatchId,
        amount: cartTotal,
        error: 'ยังไม่ได้เพิ่มช่องทาง Payment Gateway (กรุณาไปที่ ตั้งค่า → Payment แล้วกด "+ เพิ่มช่องทาง" ก่อนใช้งาน)',
      });
      return;
    }

    const activeAccount = selectedEdcAccount;
    const activeLabel = activeAccount.label || GATEWAY_BRAND_LABELS[activeAccount.brand];

    setEdcSession({
      status: 'creating',
      orderBatchId,
      amount: cartTotal,
      message: `กำลังส่งคำสั่งไปยัง ${activeLabel}...`,
    });

    try {
      const created = await createEdcPaymentViaWorker({
        account: activeAccount,
        amount: cartTotal,
        orderId: orderBatchId,
      });

      let displayQrUrl = created.qrImageUrl;
      if (!displayQrUrl && created.qrPayload) {
        try {
          displayQrUrl = await generateQrDataUrl(created.qrPayload);
        } catch {
          displayQrUrl = undefined;
        }
      }

      if (created.status === 'succeeded') {
        edcClosingRef.current = true;
        setEdcSession({
          status: 'succeeded',
          orderBatchId,
          amount: cartTotal,
          chargeId: created.chargeId,
          mode: created.mode,
          qrImageUrl: displayQrUrl,
          message: 'ได้รับเงินเรียบร้อย! กำลังปิดบิลอัตโนมัติ...',
        });
        await finalizeOrder('EDC', orderBatchId);
        setTimeout(() => setEdcSession(null), 900);
        return;
      }

      setEdcSession({
        status: 'waiting',
        orderBatchId,
        amount: cartTotal,
        chargeId: created.chargeId,
        mode: created.mode,
        qrImageUrl: displayQrUrl,
        message:
          created.message ||
          (created.mode === 'terminal'
            ? `ส่งยอดไปที่เครื่อง ${activeLabel} แล้ว กรุณารอลูกค้าชำระเงิน`
            : `สแกน QR เพื่อชำระเงินผ่าน ${activeLabel}`),
      });

      // Poll every 2.5 seconds until gateway confirms payment
      edcPollTimerRef.current = window.setInterval(async () => {
        if (edcClosingRef.current) return;
        try {
          const poll = await pollEdcPaymentStatusViaWorker({
            account: activeAccount,
            chargeId: created.chargeId,
          });
          if (poll.status === 'succeeded' && !edcClosingRef.current) {
            edcClosingRef.current = true;
            stopEdcPolling();
            setEdcSession((prev) =>
              prev
                ? {
                    ...prev,
                    status: 'succeeded',
                    message: 'ได้รับเงินเรียบร้อย! กำลังปิดบิลอัตโนมัติ...',
                  }
                : null
            );
            await finalizeOrder('EDC', orderBatchId);
            setTimeout(() => setEdcSession(null), 900);
          } else if (poll.status === 'failed' && !edcClosingRef.current) {
            stopEdcPolling();
            setEdcSession((prev) =>
              prev
                ? {
                    ...prev,
                    status: 'error',
                    error: `รายการชำระเงินไม่สำเร็จหรือหมดอายุ (${poll.rawStatus})`,
                  }
                : null
            );
          }
        } catch {
          // Transient polling hiccup: keep waiting until next tick or user cancels
        }
      }, 2500);
    } catch (err: any) {
      stopEdcPolling();
      setEdcSession({
        status: 'error',
        orderBatchId,
        amount: cartTotal,
        error: err?.message || `ไม่สามารถเชื่อมต่อ ${edcBrandLabel} ได้ กรุณาลองใหม่อีกครั้งหรือสลับไปวิธีอื่น`,
      });
    }
  };

  const handleConfirmOrder = async () => {
    if (payMethod === 'edc') {
      await startEdcCheckout();
      return;
    }
    await finalizeOrder(payMethod === 'qr' ? 'QR' : 'Cash');
  };

  const getNowLocalDateTimeInput = () => {
    const d = new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}T${hh}:${mi}`;
  };

  const formatShiftStamp = (dt?: string) => {
    if (!dt) return '-';
    const [datePart, timePart] = dt.split('T');
    if (!datePart) return dt;
    const [, m, d] = datePart.split('-');
    const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
    const mIdx = Math.max(0, Math.min(11, (Number(m) || 1) - 1));
    return `${Number(d) || d} ${months[mIdx]} ${timePart || ''}`.trim();
  };

  const eventShifts: PosShiftRecord[] = activeEvent.shifts || [];
  const activeShift = useMemo(
    () => [...eventShifts].reverse().find((s) => s.status === 'open') || null,
    [eventShifts]
  );

  const shiftSummaryStats = useMemo(() => {
    if (!activeShift) return { count: 0, total: 0, qr: 0, cash: 0, edc: 0 };
    const startKey = activeShift.openedAt.replace('T', ' ');
    const endKey = (shiftDateTimeInput || getNowLocalDateTimeInput()).replace('T', ' ');
    let count = 0;
    let total = 0;
    let qr = 0;
    let cash = 0;
    let edc = 0;
    for (const s of activeEvent.posSales || []) {
      const rowKey = `${s.date} ${(s.time || '00:00').slice(0, 5)}`;
      if (rowKey >= startKey && rowKey <= endKey) {
        const amt = Number(s.amount) || 0;
        count += 1;
        total += amt;
        const pay = String(s.payment || '').toUpperCase();
        if (pay === 'QR') qr += amt;
        else if (pay === 'EDC') edc += amt;
        else cash += amt;
      }
    }
    return { count, total, qr, cash, edc };
  }, [activeShift, activeEvent.posSales, shiftDateTimeInput]);

  const eligibleShiftEvents = useMemo(() => {
    const dateStr = (shiftDateTimeInput || getNowLocalDateTimeInput()).slice(0, 10);
    return unlockedEvents.filter((ev) => isEventInShiftWindow(ev, dateStr));
  }, [unlockedEvents, shiftDateTimeInput]);

  useEffect(() => {
    if (shiftModalMode !== 'open') return;
    if (!eligibleShiftEvents.some((ev) => ev.id === shiftTargetEventId)) {
      setShiftTargetEventId(eligibleShiftEvents[0]?.id || '');
    }
  }, [shiftModalMode, eligibleShiftEvents, shiftTargetEventId]);

  const handleOpenShiftModal = (mode: 'open' | 'close' | 'history') => {
    const nowInput = getNowLocalDateTimeInput();
    const todayStr = nowInput.slice(0, 10);
    const eligibleNow = unlockedEvents.filter((ev) => isEventInShiftWindow(ev, todayStr));
    setShiftDateTimeInput(nowInput);
    setShiftNoteInput('');
    setShiftTargetEventId(
      eligibleNow.some((ev) => ev.id === activeEvent.id)
        ? activeEvent.id
        : eligibleNow[0]?.id || ''
    );
    setShiftModalMode(mode);
  };

  const handleConfirmOpenShift = () => {
    const chosenEventId = shiftTargetEventId;
    if (!chosenEventId || !onUpdateState) return;
    const openedAt = shiftDateTimeInput || getNowLocalDateTimeInput();
    const newShift: PosShiftRecord = {
      id: `shift-${Date.now()}`,
      openedAt,
      status: 'open',
      note: shiftNoteInput.trim() || undefined,
    };
    onUpdateState((prev) => ({
      ...prev,
      events: prev.events.map((ev) => {
        // ปิดกะที่อาจค้างอยู่ของบูธอื่นโดยอัตโนมัติ เพื่อให้เปิดกะทีละ 1 บูธชัดเจน
        const closedOthers = (ev.shifts || []).map((s) =>
          s.status === 'open' ? { ...s, status: 'closed' as const, closedAt: openedAt } : s
        );
        if (ev.id === chosenEventId) {
          return {
            ...ev,
            status: 'active' as const,
            shifts: [...closedOthers, newShift],
          };
        }
        return closedOthers.length > 0 ? { ...ev, shifts: closedOthers } : ev;
      }),
    }));
    onSelectActiveEvent?.(chosenEventId);
    setShiftModalMode(null);
  };

  const handleConfirmCloseShift = () => {
    if (!activeEvent.id || !activeShift || !onUpdateState) return;
    const closedAt = shiftDateTimeInput || getNowLocalDateTimeInput();
    onUpdateState((prev) => ({
      ...prev,
      events: prev.events.map((ev) =>
        ev.id === activeEvent.id
          ? {
              ...ev,
              shifts: (ev.shifts || []).map((s) =>
                s.id === activeShift.id
                  ? {
                      ...s,
                      closedAt,
                      status: 'closed',
                      note: shiftNoteInput.trim() || s.note,
                    }
                  : s
              ),
            }
          : ev
      ),
    }));
    setShiftModalMode(null);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-4 space-y-4">
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-[#eae3cf] shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#118cd1]/10 flex items-center justify-center text-[#118cd1]">
            <ShoppingBag className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-black text-[#0d3a57]">แคชเชียร์ขายหน้าร้าน (POS)</h1>
            <div className="flex flex-wrap items-center gap-2 mt-0.5 text-xs text-[#6b8799]">
              <span className="inline-flex items-center gap-1 font-bold text-[#0d3a57]">
                <MapPin className="w-3.5 h-3.5 text-[#118cd1]" />
                ออกบูธที่:
              </span>
              {unlockedEvents.length > 0 && activeEvent.id ? (
                <span className="max-w-full min-w-0 inline-flex items-center bg-[#fef9ec] border border-[#eae3cf] rounded-lg px-2.5 py-1 text-xs font-extrabold text-[#118cd1] truncate">
                  {activeEvent.name}
                  {activeEvent.location ? ` (${activeEvent.location})` : ''}
                </span>
              ) : (
                <span className="font-bold text-amber-600">
                  ไม่มีบูธที่เปิดขาย (ทุกบูธถูกล็อคหรือยังไม่ได้สร้าง)
                </span>
              )}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {activeEvent.id && onUpdateState && (
            <>
              {activeShift ? (
                <>
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-extrabold">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                    <span>เปิดกะ {formatShiftStamp(activeShift.openedAt)}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleOpenShiftModal('close')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold shadow-xs transition cursor-pointer"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>ปิดกะ</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => handleOpenShiftModal('open')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#1a9a5b] hover:bg-[#14824c] text-white text-xs font-extrabold shadow-xs transition cursor-pointer"
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>เปิดกะ</span>
                </button>
              )}
              {eventShifts.length > 0 && (
                <button
                  type="button"
                  onClick={() => handleOpenShiftModal('history')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#fef9ec] hover:bg-[#f4ebd3] border border-[#eae3cf] text-[#0d3a57] text-xs font-bold transition cursor-pointer"
                >
                  ประวัติกะ ({eventShifts.length})
                </button>
              )}
            </>
          )}
          {successToast && (
            <div className="bg-[#1a9a5b] text-white text-xs font-bold px-4 py-2 rounded-2xl sm:rounded-full shadow-md flex items-center gap-2 max-w-full">
              <CheckCircle className="w-4 h-4 shrink-0" />
              <span className="break-words">{successToast}</span>
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* ซ้ายสุด: Sub-Tab แสดง Category สำหรับกดเลื่อนไปหมวดนั้นทันที */}
        {categories.length > 0 && (
          <div className="lg:col-span-2 bg-white rounded-2xl p-3 border border-[#eae3cf] shadow-sm lg:sticky lg:top-4">
            <div className="text-[11px] font-extrabold text-[#6b8799] px-1.5 mb-2">
              หมวดหมู่ ({categories.length})
            </div>
            <div className="flex lg:flex-col gap-1.5 overflow-x-auto lg:overflow-x-visible pb-1 lg:pb-0">
              {categories.map((cat) => {
                const count = products.filter((p) => p.category === cat).length;
                if (count === 0) return null;
                const isSelected = (activeCatJump || categories[0]) === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => handleJumpToCategory(cat)}
                    className={`shrink-0 flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-extrabold transition cursor-pointer text-left ${
                      isSelected
                        ? 'bg-[#118cd1] text-white shadow-xs'
                        : 'bg-[#fef9ec]/70 text-[#0d3a57] hover:bg-[#e8f5fd]'
                    }`}
                  >
                    <span className="truncate">{cat}</span>
                    <span
                      className={`text-[10px] font-black px-1.5 py-0.5 rounded-full ${
                        isSelected ? 'bg-white/20 text-white' : 'bg-white text-[#6b8799]'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* กลาง: รายการสินค้า */}
        <div className={`${categories.length > 0 ? 'lg:col-span-6' : 'lg:col-span-8'} space-y-4`}>
          {/* Bar เลือกตัวเลือกการขาย (Default = ขายปกติ) */}
          {hasSellingOptions && (
            <div className="bg-white rounded-2xl px-3.5 py-2.5 border border-[#eae3cf] shadow-xs">
              <div className="flex items-center gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <Layers className="w-4 h-4 text-[#118cd1] shrink-0 mr-0.5" />
                <button
                  type="button"
                  onClick={() => {
                    setSelectedOptionKey('__normal__');
                    setDraftPicks([]);
                    setCustomPricePreviewProd(null);
                    setCustomPriceInput('');
                  }}
                  className={`shrink-0 px-4 py-2 rounded-xl text-sm font-extrabold transition cursor-pointer ${
                    selectedOptionKey === '__normal__'
                      ? 'bg-[#118cd1] text-white shadow-xs'
                      : 'bg-[#fef9ec]/70 text-[#0d3a57] hover:bg-[#e8f5fd]'
                  }`}
                >
                  ขายปกติ
                </button>
                {sellingOptions.map((opt) => {
                  const isActive = selectedOptionKey === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setSelectedOptionKey(opt.id);
                        setDraftPicks([]);
                        setCustomPricePreviewProd(null);
                        setCustomPriceInput('');
                      }}
                      title={
                        opt.pricingMode === 'fixed_price'
                          ? 'เลือก 1 รายการแล้วกรอกราคาขาย'
                          : `จิ้ม ${opt.itemsPerUnit} · ${describePricingMode(opt)}`
                      }
                      className={`shrink-0 px-4 py-2 rounded-xl text-sm font-extrabold transition cursor-pointer inline-flex items-center gap-2 ${
                        isActive
                          ? 'bg-[#118cd1] text-white shadow-xs'
                          : 'bg-[#fef9ec]/70 text-[#0d3a57] hover:bg-[#e8f5fd]'
                      }`}
                    >
                      <span>{opt.name}</span>
                      {opt.pricingMode !== 'fixed_price' && (
                        <span
                          className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                            isActive ? 'bg-white/20 text-white' : 'bg-white text-[#6b8799]'
                          }`}
                        >
                          {opt.itemsPerUnit}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {products.length === 0 ? (
            <div className="bg-white rounded-2xl border border-dashed border-[#eae3cf] p-12 text-center space-y-2">
              <Package className="w-10 h-10 text-[#6b8799]/50 mx-auto" />
              <div className="text-sm font-black text-[#0d3a57]">ยังไม่มีรายการสินค้า</div>
              <p className="text-xs text-[#6b8799]">
                ไปเพิ่มสินค้า ราคาขาย และสูตรต้นทุนได้ที่แท็บ <b>"สูตร & สินค้า"</b> เพื่อเริ่มขายหน้าร้าน
              </p>
            </div>
          ) : (
            categories.map((cat) => {
              const catProducts = products.filter((p) => p.category === cat);
              if (catProducts.length === 0) return null;

              return (
                <div
                  key={cat}
                  ref={(el) => {
                    categorySectionRefs.current[cat] = el;
                  }}
                  className="space-y-2.5 scroll-mt-4"
                >
                  <div className="flex items-center justify-between px-1">
                    <span className="font-extrabold text-[#0d3a57] text-sm flex items-center gap-1.5">
                      <Tag className="w-4 h-4 text-[#118cd1]" />
                      {cat}
                    </span>
                    <span className="text-xs font-bold text-[#6b8799]">
                      {catProducts.length} รายการ
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                    {catProducts.map((prod) => {
                      const draftOrderNum = draftPicks.findIndex((d) => d.id === prod.id) + 1;
                      const isPreviewSelected = customPricePreviewProd?.id === prod.id;
                      const isHalfMode = activeSellingOption?.pricingMode === 'half_sum';
                      const displayPrice = isHalfMode ? getHalfPriceForProduct(prod) : prod.price;
                      const allowed =
                        !hasSellingOptions ||
                        selectedOptionKey === '__normal__' ||
                        isProductAllowedForOption(prod, activeSellingOption);

                      return (
                        <button
                          key={prod.id}
                          type="button"
                          disabled={!allowed}
                          onClick={() => handleAddProduct(prod)}
                          className={`relative text-left p-3 rounded-2xl border-2 transition-all duration-150 flex flex-col justify-between ${
                            !allowed
                              ? 'border-[#eae3cf] bg-white opacity-35 cursor-not-allowed'
                              : isPreviewSelected || draftOrderNum > 0
                                ? 'border-[#118cd1] bg-white shadow-sm cursor-pointer active:scale-95'
                                : 'border-[#eae3cf] bg-white hover:border-[#118cd1]/50 shadow-sm cursor-pointer active:scale-95'
                          }`}
                        >
                          {isPreviewSelected ? (
                            <span className="absolute top-3 left-3 z-10 w-7 h-7 rounded-full bg-[#118cd1] text-white text-xs font-black flex items-center justify-center shadow">
                              1
                            </span>
                          ) : (
                            draftOrderNum > 0 && (
                              <span className="absolute top-3 left-3 z-10 w-7 h-7 rounded-full bg-[#118cd1] text-white text-xs font-black flex items-center justify-center shadow">
                                {draftOrderNum}
                              </span>
                            )
                          )}

                          {prod.image && (
                            <div className="w-full aspect-square rounded-xl bg-[#fef9ec] mb-2 overflow-hidden flex items-center justify-center">
                              <img
                                src={prod.image}
                                alt={prod.name}
                                className="w-full h-full object-cover"
                                onError={(e) => {
                                  (e.target as HTMLElement).style.display = 'none';
                                }}
                              />
                            </div>
                          )}

                          <div className="space-y-1.5">
                            <div className="font-bold text-sm text-[#0d3a57] line-clamp-2 leading-tight">
                              {prod.name}
                            </div>
                            <div className="flex items-center justify-between pt-0.5">
                              {isHalfMode ? (
                                <span className="inline-block px-2.5 py-0.5 rounded-full bg-[#90d4ec]/70 text-xs font-black text-[#0d3a57]">
                                  {formatBaht(displayPrice, 0)}
                                </span>
                              ) : (
                                <>
                                  <span className="text-sm font-black text-[#118cd1]">
                                    {formatBaht(displayPrice, 0)}
                                  </span>
                                  <span className="text-[10px] font-bold text-[#6b8799]">
                                    / {prod.unitLabel}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}

          {/* แถบ Preview ลอยด้านล่าง (Floating Add Bar) สำหรับโหมด "ขายปกติ" */}
          {(!hasSellingOptions || selectedOptionKey === '__normal__' || !activeSellingOption) &&
            draftPicks.length > 0 && (() => {
              const previewTotal = draftPicks.reduce((sum, p) => sum + p.price, 0);
              return (
                <div className="sticky bottom-3 z-20 bg-white/95 backdrop-blur-md rounded-2xl px-4 py-3 shadow-lg border border-[#eae3cf] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex-1 min-w-0 flex flex-wrap items-center gap-1.5">
                    {draftPicks.map((p, idx) => (
                      <span
                        key={`${p.id}-${idx}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#fef9ec] border border-[#eae3cf] text-xs font-extrabold text-[#0d3a57]"
                      >
                        <span className="truncate max-w-[140px]">{p.name}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveFromDraft(idx)}
                          className="text-[#6b8799] hover:text-rose-500 cursor-pointer"
                          title="เอาออกจาก Preview"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    ))}
                    <span className="text-xs font-bold text-[#6b8799] pl-0.5">
                      · {draftPicks.length} รายการ
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setDraftPicks([])}
                      className="p-2 rounded-xl text-[#6b8799] hover:text-rose-500 hover:bg-rose-50 transition cursor-pointer"
                      title="ล้างทั้งหมด"
                    >
                      <X className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmNormalPreview}
                      className="px-5 py-2.5 rounded-xl bg-[#118cd1] hover:bg-[#0e76b2] text-white text-sm font-black shadow-sm transition cursor-pointer active:scale-95"
                    >
                      Add {formatBaht(previewTotal, 0)}
                    </button>
                  </div>
                </div>
              );
            })()}

          {/* แถบ Preview ลอยด้านล่าง (Floating Add Bar) สำหรับตัวเลือกการขาย */}
          {activeSellingOption &&
            activeSellingOption.pricingMode !== 'fixed_price' &&
            draftPicks.length > 0 && (() => {
              const requiredCount = Math.max(1, activeSellingOption.itemsPerUnit || 1);
              const isComplete = draftPicks.length >= requiredCount;
              const previewPrice = computeOptionPrice(activeSellingOption, draftPicks);
              return (
                <div className="sticky bottom-3 z-20 bg-white/95 backdrop-blur-md rounded-2xl px-4 py-3 shadow-lg border border-[#eae3cf] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex-1 min-w-0 flex flex-wrap items-center gap-1.5">
                    {draftPicks.map((p, idx) => (
                      <span
                        key={`${p.id}-${idx}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#fef9ec] border border-[#eae3cf] text-xs font-extrabold text-[#0d3a57]"
                      >
                        <span className="truncate max-w-[140px]">{p.name}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveFromDraft(idx)}
                          className="text-[#6b8799] hover:text-rose-500 cursor-pointer"
                          title="เอาออกจาก Preview"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    ))}
                    <span className="shrink-0 text-xs font-bold text-[#6b8799]">
                      · {draftPicks.length}/{requiredCount}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setDraftPicks([])}
                      className="p-2 rounded-xl text-[#6b8799] hover:text-rose-500 hover:bg-rose-50 transition cursor-pointer"
                      title="ล้างที่เลือก"
                    >
                      <X className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={!isComplete}
                      onClick={handleConfirmDraftPicks}
                      className="px-5 py-2.5 rounded-xl bg-[#118cd1] hover:bg-[#0e76b2] disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-black shadow-sm transition cursor-pointer active:scale-95"
                    >
                      Add {formatBaht(previewPrice, 0)}
                    </button>
                  </div>
                </div>
              );
            })()}

          {/* แถบ Preview ลอยด้านล่างพร้อมช่องกรอกราคา (สำหรับตัวเลือก "ระบุราคาขายเองเลย") */}
          {activeSellingOption &&
            activeSellingOption.pricingMode === 'fixed_price' &&
            customPricePreviewProd && (
              <form
                onSubmit={handleConfirmCustomPricePreview}
                className="sticky bottom-3 z-20 bg-white/95 backdrop-blur-md rounded-2xl px-4 py-3 shadow-lg border border-[#eae3cf] flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 flex items-center gap-2 text-xs sm:text-sm">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#fef9ec] border border-[#eae3cf] text-xs font-extrabold text-[#0d3a57]">
                    <span className="truncate max-w-[160px]">{customPricePreviewProd.name}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setCustomPricePreviewProd(null);
                        setCustomPriceInput('');
                      }}
                      className="text-[#6b8799] hover:text-rose-500 cursor-pointer"
                      title="เอาออกจาก Preview"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </span>
                  <span className="shrink-0 text-xs font-bold text-[#6b8799]">· 1/1</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-black text-[#6b8799]">
                      ฿
                    </span>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      required
                      autoFocus
                      placeholder="ราคาขาย"
                      value={customPriceInput}
                      onChange={(e) => setCustomPriceInput(e.target.value)}
                      className="w-28 pl-7 pr-2.5 py-2 rounded-xl border-2 border-[#118cd1] bg-white text-sm font-black text-[#0d3a57] focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-5 py-2.5 rounded-xl bg-[#118cd1] hover:bg-[#0e76b2] text-white text-sm font-black shadow-sm transition cursor-pointer active:scale-95"
                  >
                    Add {formatBaht(parseFloat(customPriceInput) || 0, 0)}
                  </button>
                </div>
              </form>
            )}
        </div>

        {/* ขวา: ตะกร้าและคิดเงิน (4 คอลัมน์) */}
        <div className="lg:col-span-4 bg-white p-5 rounded-2xl border border-[#eae3cf] shadow-sm space-y-5 sticky top-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#eae3cf]">
            <div className="flex items-center gap-2">
              <ShoppingBag className="w-5 h-5 text-[#118cd1]" />
              <h2 className="font-black text-[#0d3a57]">
                บิลคำสั่งซื้อ {totalItems > 0 && `(${totalItems})`}
              </h2>
            </div>
            {cart.length > 0 && (
              <button
                type="button"
                onClick={() => setCart([])}
                className="text-xs text-rose-500 hover:text-rose-700 font-bold flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" /> ล้างบิล
              </button>
            )}
          </div>

          {/* Cart items list */}
          <div className="space-y-2.5 max-h-[190px] overflow-y-auto pr-1">
            {cart.length === 0 ? (
              <div className="text-center py-8 text-xs text-[#6b8799]">
                ยังไม่มีรายการในตะกร้า
                <br />
                แตะที่สินค้าด้านซ้ายเพื่อเพิ่มเข้าบิล
              </div>
            ) : (
              cart.map((item) => {
                const lineGross = item.unitPrice * item.qty;
                const linePromo = promoEval.itemDiscountsByCartId[item.id];
                const lineDiscount = linePromo?.discount || 0;
                const lineNet = Math.max(0, lineGross - lineDiscount);
                return (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[#fef9ec]/60 border border-[#eae3cf]/60"
                >
                  <div className="min-w-0 flex-1 text-xs space-y-0.5">
                    <div className="font-bold text-[#0d3a57] truncate">{item.name}</div>
                    {item.optionLabel && (
                      <div className="text-[10px] font-extrabold text-[#118cd1] truncate">
                        {item.optionLabel}
                      </div>
                    )}
                    <div className="text-[11px] text-[#6b8799] flex items-center gap-1.5 flex-wrap">
                      <span>{formatBaht(item.unitPrice, 0)} × {item.qty}</span>
                      {lineDiscount > 0 && (
                        <span className="text-[10px] font-extrabold text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded-md">
                          -{formatBaht(lineDiscount, 0)}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleChangeQty(item.id, -1)}
                      className="w-6 h-6 rounded-lg bg-white border border-[#eae3cf] flex items-center justify-center text-[#0d3a57] hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="w-5 text-center text-xs font-black">{item.qty}</span>
                    <button
                      type="button"
                      onClick={() => handleChangeQty(item.id, 1)}
                      className="w-6 h-6 rounded-lg bg-white border border-[#eae3cf] flex items-center justify-center text-[#0d3a57] hover:bg-[#118cd1]/10 hover:text-[#118cd1] cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                    <div className="w-14 text-right">
                      {lineDiscount > 0 && (
                        <div className="text-[10px] text-[#9bb0be] line-through leading-none">
                          {formatBaht(lineGross, 0)}
                        </div>
                      )}
                      <span className="font-black text-xs text-[#0d3a57]">
                        {formatBaht(lineNet, 0)}
                      </span>
                    </div>
                  </div>
                </div>
                );
              })
            )}
          </div>

          {/* Promotion Smart Suggest & Active Promos */}
          {cart.length > 0 &&
            (promoEval.eligiblePromotions.length > 0 || promoEval.nearMissHints.length > 0) && (
              <div className="p-2.5 rounded-xl bg-[#fef9ec]/80 border border-[#eae3cf] space-y-2">
                {promoEval.eligiblePromotions.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-extrabold text-[#0d3a57]">
                      <span className="inline-flex items-center gap-1 text-[#118cd1]">
                        <Sparkles className="w-3.5 h-3.5" />
                        โปรโมชั่นที่ใช้ได้ ({promoEval.eligiblePromotions.length})
                      </span>
                      <span className="text-[10px] text-[#6b8799] font-semibold">
                        แตะเพื่อใช้ / ยกเลิก
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {promoEval.eligiblePromotions.map((ev) => (
                        <button
                          key={ev.promo.id}
                          type="button"
                          onClick={() =>
                            handleTogglePromotion(ev.promo.id, ev.promo.applyMode)
                          }
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition cursor-pointer ${
                            ev.isApplied
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                              : 'bg-white text-[#0d3a57] border-[#118cd1]/40 hover:border-[#118cd1] hover:bg-[#118cd1]/5'
                          }`}
                        >
                          <Tag className="w-3 h-3 shrink-0" />
                          <span className="truncate max-w-[140px]">{ev.promo.name}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded-md text-[10px] font-black ${
                              ev.isApplied
                                ? 'bg-white/20 text-white'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            -{formatBaht(ev.discountAmount, 0)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {promoEval.nearMissHints.length > 0 && (
                  <div className="space-y-1 pt-1 border-t border-[#eae3cf]/60 first:border-t-0 first:pt-0">
                    {promoEval.nearMissHints.map((hint) => (
                      <div
                        key={hint.promoId}
                        className="text-[11px] text-[#6b8799] font-semibold flex items-center gap-1.5"
                      >
                        <Sparkles className="w-3 h-3 text-amber-500 shrink-0" />
                        <span className="truncate">{hint.message}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

          {/* Total */}
          <div className="pt-3 border-t border-[#eae3cf] space-y-1">
            {promoEval.totalDiscount > 0 && (
              <>
                <div className="flex items-center justify-between text-xs text-[#6b8799]">
                  <span>ยอดก่อนส่วนลด</span>
                  <span className="font-bold">{formatBaht(cartSubtotal)}</span>
                </div>
                <div className="flex items-center justify-between text-xs text-emerald-700">
                  <span className="font-bold truncate pr-2">
                    ส่วนลด ({promoEval.appliedPromoSummary})
                  </span>
                  <span className="font-black shrink-0">
                    -{formatBaht(promoEval.totalDiscount)}
                  </span>
                </div>
              </>
            )}
            <div className="flex items-baseline justify-between">
              <span className="text-sm font-bold text-[#6b8799]">ยอดรวมสุทธิ</span>
              <span className="text-2xl font-black text-[#0d3a57]">{formatBaht(cartTotal)}</span>
            </div>
          </div>

          {/* Payment Method Selector */}
          <div className="space-y-3">
            <span className="text-xs font-bold text-[#6b8799]">เลือกช่องทางชำระเงิน</span>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setPayMethod('qr')}
                className={`py-2.5 px-2 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  payMethod === 'qr'
                    ? 'bg-[#118cd1] text-white shadow-sm'
                    : 'bg-[#fef9ec] text-[#0d3a57] hover:bg-[#f6eed5]'
                }`}
              >
                <QrCode className="w-4 h-4 shrink-0" /> QR
              </button>
              <button
                type="button"
                onClick={() => {
                  setPayMethod('cash');
                  setCashReceived(cartTotal);
                }}
                className={`py-2.5 px-2 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  payMethod === 'cash'
                    ? 'bg-[#118cd1] text-white shadow-sm'
                    : 'bg-[#fef9ec] text-[#0d3a57] hover:bg-[#f6eed5]'
                }`}
              >
                <Banknote className="w-4 h-4 shrink-0" /> เงินสด
              </button>
              <button
                type="button"
                onClick={() => setPayMethod('edc')}
                className={`py-2.5 px-2 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  payMethod === 'edc'
                    ? 'bg-[#118cd1] text-white shadow-sm'
                    : 'bg-[#fef9ec] text-[#0d3a57] hover:bg-[#f6eed5]'
                }`}
              >
                <CreditCard className="w-4 h-4 shrink-0" /> EDC
              </button>
            </div>
          </div>

          {/* Cash Payment Box */}
          {payMethod === 'cash' && cartTotal > 0 && (
            <div className="p-3 bg-[#fef9ec] rounded-xl border border-[#eae3cf] space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-[#6b8799]">รับเงินสดมา</span>
                <input
                  type="number"
                  value={cashReceived || ''}
                  onChange={(e) => setCashReceived(Number(e.target.value) || 0)}
                  className="w-24 px-2 py-1 bg-white border border-[#eae3cf] rounded-lg text-right font-black text-sm"
                  placeholder="0"
                />
              </div>

              <div className="flex gap-1.5">
                {[cartTotal, 100, 500, 1000].map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setCashReceived(amt)}
                    className="flex-1 py-1 text-[11px] font-bold bg-white border border-[#eae3cf] rounded-lg text-[#0d3a57] hover:bg-gray-50 cursor-pointer"
                  >
                    {amt === cartTotal ? 'พอดี' : `${amt}฿`}
                  </button>
                ))}
              </div>

              <div className="flex justify-between items-baseline pt-1 text-xs">
                <span className="font-bold text-[#6b8799]">เงินทอน</span>
                <span
                  className={`font-black text-sm ${
                    cashReceived >= cartTotal ? 'text-[#1a9a5b]' : 'text-rose-500'
                  }`}
                >
                  {cashReceived >= cartTotal
                    ? formatBaht(cashReceived - cartTotal)
                    : `ขาด ${formatBaht(cartTotal - cashReceived)}`}
                </span>
              </div>
            </div>
          )}

          {/* QR Payment Box */}
          {payMethod === 'qr' && cartTotal > 0 && (
            <div className="p-4 bg-white rounded-xl border-2 border-[#118cd1]/20 flex flex-col items-center justify-center space-y-2 text-center">
              {qrImageUrl ? (
                <>
                  <img src={qrImageUrl} alt="PromptPay QR" className="w-44 h-44 rounded-lg shadow-sm" />
                  <p className="text-xs font-bold text-[#0d3a57]">
                    สแกนจ่าย PromptPay: <span className="text-[#118cd1]">{formatBaht(cartTotal)}</span>
                  </p>
                  <p className="text-[10px] text-[#6b8799]">พร้อมเพย์: {promptPayNumber}</p>
                </>
              ) : (
                <p className="text-xs text-[#6b8799]">
                  ยังไม่ได้ตั้งค่าเบอร์พร้อมเพย์ (ไปตั้งค่าได้ที่แท็บ "ตั้งค่า")
                </p>
              )}
            </div>
          )}

          {/* EDC Payment Info Box */}
          {payMethod === 'edc' && cartTotal > 0 && (
            <div className="p-3.5 bg-[#fef9ec] rounded-xl border border-[#eae3cf] space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-extrabold text-[#0d3a57] flex items-center gap-1.5">
                  <CreditCard className="w-4 h-4 text-[#118cd1]" />
                  {edcBrandLabel}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                    isEdcConfigured
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {isEdcConfigured ? 'พร้อมปิดบิลอัตโนมัติ' : 'ยังไม่เพิ่มช่องทาง'}
                </span>
              </div>

              {configuredGateways.length > 1 && (
                <div className="space-y-1">
                  <div className="text-[11px] font-bold text-[#6b8799]">เลือกช่องทาง / เครื่องที่จะยิงยอด:</div>
                  <div className="flex flex-wrap gap-1.5">
                    {configuredGateways.map((gw) => {
                      const active = selectedEdcAccount?.id === gw.id;
                      return (
                        <button
                          key={gw.id}
                          type="button"
                          onClick={() => setSelectedEdcGatewayId(gw.id)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-extrabold border transition cursor-pointer ${
                            active
                              ? 'bg-[#118cd1] text-white border-[#118cd1]'
                              : 'bg-white text-[#0d3a57] border-[#eae3cf] hover:border-[#118cd1]'
                          }`}
                        >
                          {gw.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <p className="text-[11px] text-[#6b8799] leading-relaxed">
                {isEdcConfigured
                  ? 'กดปุ่มคิดเงินด้านล่าง ระบบจะยิง API สร้าง QR / ส่งยอดเข้าเครื่อง แล้วรอสัญญาณรับเงินเพื่อปิดบิลให้อัตโนมัติ'
                  : 'ไปที่แท็บ ตั้งค่า → Payment แล้วกด "+ เพิ่มช่องทาง" สำหรับ Beam / Opn (Omise) / Stripe / 2C2P'}
              </p>
            </div>
          )}

          {/* Confirm Button */}
          <button
            type="button"
            disabled={
              cart.length === 0 ||
              isSubmitting ||
              (payMethod === 'cash' && cashReceived < cartTotal)
            }
            onClick={handleConfirmOrder}
            className={`w-full py-3.5 rounded-xl font-black text-sm flex items-center justify-center gap-2 transition-all cursor-pointer ${
              cart.length > 0 &&
              !isSubmitting &&
              (payMethod === 'qr' || payMethod === 'edc' || cashReceived >= cartTotal)
                ? payMethod === 'edc'
                  ? 'bg-[#118cd1] hover:bg-[#0e76b2] text-white shadow-lg active:scale-98'
                  : 'bg-[#1a9a5b] hover:bg-[#15824c] text-white shadow-lg active:scale-98'
                : 'bg-gray-200 text-gray-400 cursor-not-allowed'
            }`}
          >
            {isSubmitting ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" /> กำลังบันทึกออเดอร์...
              </>
            ) : payMethod === 'edc' ? (
              <>
                <CreditCard className="w-4 h-4" /> คิดเงินผ่าน EDC ({formatBaht(cartTotal)})
              </>
            ) : (
              <>
                <CheckCircle className="w-4 h-4" /> ยืนยันการรับเงิน ({formatBaht(cartTotal)})
              </>
            )}
          </button>
        </div>
      </div>

      {/* EDC Auto-Close Payment Modal */}
      {edcSession && (
        <div className="fixed inset-0 z-50 bg-[#0d3a57]/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-[#eae3cf] space-y-5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs font-extrabold text-[#118cd1] uppercase tracking-wide">
                  EDC · {edcBrandLabel}
                </div>
                <h3 className="text-lg font-black text-[#0d3a57]">
                  บิล #{edcSession.orderBatchId} · {formatBaht(edcSession.amount)}
                </h3>
              </div>
              {edcSession.status !== 'succeeded' && (
                <button
                  type="button"
                  onClick={() => {
                    stopEdcPolling();
                    setEdcSession(null);
                  }}
                  className="p-1.5 rounded-lg text-[#6b8799] hover:bg-[#fef9ec] cursor-pointer"
                  title="ปิดหน้าต่าง"
                >
                  <X className="w-5 h-5" />
                </button>
              )}
            </div>

            {edcSession.status === 'creating' && (
              <div className="py-10 flex flex-col items-center justify-center text-center space-y-3">
                <Loader2 className="w-10 h-10 text-[#118cd1] animate-spin" />
                <div className="text-sm font-extrabold text-[#0d3a57]">
                  {edcSession.message || 'กำลังส่งคำสั่งไปยัง Payment Gateway...'}
                </div>
                <p className="text-xs text-[#6b8799]">กรุณารอสักครู่</p>
              </div>
            )}

            {edcSession.status === 'waiting' && (
              <div className="space-y-4">
                <div className="p-5 rounded-2xl bg-[#fef9ec] border-2 border-[#118cd1]/25 flex flex-col items-center justify-center text-center space-y-3">
                  {edcSession.qrImageUrl ? (
                    <img
                      src={edcSession.qrImageUrl}
                      alt="Dynamic Payment QR"
                      className="w-52 h-52 rounded-xl bg-white p-2 shadow-sm object-contain"
                    />
                  ) : (
                    <div className="w-20 h-20 rounded-2xl bg-[#118cd1]/10 flex items-center justify-center text-[#118cd1]">
                      <CreditCard className="w-10 h-10" />
                    </div>
                  )}

                  <div className="text-sm font-extrabold text-[#0d3a57]">
                    {edcSession.message}
                  </div>

                  <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white border border-[#eae3cf] text-xs font-bold text-[#118cd1]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    กำลังรอสัญญาณรับเงิน... (ปิดบิลอัตโนมัติ)
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      stopEdcPolling();
                      setEdcSession(null);
                      setPayMethod('qr');
                    }}
                    className="py-2.5 px-3 rounded-xl bg-[#fef9ec] hover:bg-[#f6eed5] text-[#0d3a57] border border-[#eae3cf] text-xs font-extrabold cursor-pointer"
                  >
                    สลับไป QR ปกติ
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      stopEdcPolling();
                      setEdcSession(null);
                      setPayMethod('cash');
                      setCashReceived(cartTotal);
                    }}
                    className="py-2.5 px-3 rounded-xl bg-[#fef9ec] hover:bg-[#f6eed5] text-[#0d3a57] border border-[#eae3cf] text-xs font-extrabold cursor-pointer"
                  >
                    สลับไปเงินสด
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    stopEdcPolling();
                    setEdcSession(null);
                  }}
                  className="w-full py-2 text-xs font-bold text-[#6b8799] hover:text-rose-600 cursor-pointer"
                >
                  ยกเลิกและกลับไปหน้าบิล
                </button>
              </div>
            )}

            {edcSession.status === 'succeeded' && (
              <div className="py-10 flex flex-col items-center justify-center text-center space-y-3">
                <div className="w-14 h-14 rounded-full bg-emerald-100 flex items-center justify-center text-emerald-600">
                  <CheckCircle className="w-9 h-9" />
                </div>
                <div className="text-base font-black text-emerald-700">
                  รับเงินเรียบร้อยแล้ว!
                </div>
                <p className="text-xs text-[#6b8799]">
                  {edcSession.message || 'กำลังปิดบิลและบันทึกข้อมูลอัตโนมัติ...'}
                </p>
              </div>
            )}

            {edcSession.status === 'error' && (
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 flex items-start gap-2.5 text-xs text-rose-800">
                  <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-black text-sm text-rose-900">
                      ไม่สามารถสร้างรายการผ่าน EDC ได้
                    </div>
                    <p className="font-semibold leading-relaxed">{edcSession.error}</p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={startEdcCheckout}
                  className="w-full py-3 rounded-xl bg-[#118cd1] hover:bg-[#0e76b2] text-white font-black text-xs flex items-center justify-center gap-2 shadow-sm cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" /> ลองยิง EDC อีกครั้ง
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      stopEdcPolling();
                      setEdcSession(null);
                      setPayMethod('qr');
                    }}
                    className="py-2.5 px-3 rounded-xl bg-[#fef9ec] hover:bg-[#f6eed5] text-[#0d3a57] border border-[#eae3cf] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <QrCode className="w-3.5 h-3.5 text-[#118cd1]" /> สลับไป QR ปกติ
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      stopEdcPolling();
                      setEdcSession(null);
                      setPayMethod('cash');
                      setCashReceived(cartTotal);
                    }}
                    className="py-2.5 px-3 rounded-xl bg-[#fef9ec] hover:bg-[#f6eed5] text-[#0d3a57] border border-[#eae3cf] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Banknote className="w-3.5 h-3.5 text-[#1a9a5b]" /> สลับไปเงินสด
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {/* Shift Open / Close / History Modal */}
      {shiftModalMode && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
          onClick={() => setShiftModalMode(null)}
        >
          <div
            className="bg-white rounded-2xl p-5 max-w-sm w-full shadow-2xl border border-[#eae3cf] space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-[#0d3a57] flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#118cd1]" />
                {shiftModalMode === 'open'
                  ? 'เปิดกะขายหน้าร้าน'
                  : shiftModalMode === 'close'
                    ? 'ปิดกะขายหน้าร้าน'
                    : `ประวัติกะ (${eventShifts.length})`}
              </h3>
              <button
                type="button"
                onClick={() => setShiftModalMode(null)}
                className="text-[#6b8799] hover:text-[#0d3a57] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {shiftModalMode === 'history' ? (
              <div className="max-h-72 overflow-y-auto space-y-2">
                {[...eventShifts].reverse().map((s, idx) => (
                  <div
                    key={s.id}
                    className="p-3 rounded-xl bg-[#fef9ec]/60 border border-[#eae3cf] text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-extrabold text-[#0d3a57]">
                        กะที่ {eventShifts.length - idx}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                          s.status === 'open'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {s.status === 'open' ? 'เปิดอยู่' : 'ปิดแล้ว'}
                      </span>
                    </div>
                    <div className="text-[#6b8799]">
                      เปิด: <b className="text-[#0d3a57]">{formatShiftStamp(s.openedAt)}</b>
                    </div>
                    {s.closedAt && (
                      <div className="text-[#6b8799]">
                        ปิด: <b className="text-[#0d3a57]">{formatShiftStamp(s.closedAt)}</b>
                      </div>
                    )}
                    {s.note && <div className="text-[#6b8799] italic">{s.note}</div>}
                  </div>
                ))}
              </div>
            ) : (
              <>
                {shiftModalMode === 'close' && activeShift && (
                  <div className="p-3 rounded-xl bg-[#fef9ec] border border-[#eae3cf] text-xs space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-[#6b8799]">เวลาเปิดกะ:</span>
                      <span className="font-extrabold text-[#0d3a57]">
                        {formatShiftStamp(activeShift.openedAt)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#6b8799]">ยอดขายในกะนี้ ({shiftSummaryStats.count} ชิ้น):</span>
                      <span className="font-black text-[#118cd1]">
                        {formatBaht(shiftSummaryStats.total)}
                      </span>
                    </div>
                    <div className="flex justify-between text-[11px] text-[#6b8799]">
                      <span>QR: {formatBaht(shiftSummaryStats.qr, 0)}</span>
                      <span>เงินสด: {formatBaht(shiftSummaryStats.cash, 0)}</span>
                      <span>EDC: {formatBaht(shiftSummaryStats.edc, 0)}</span>
                    </div>
                  </div>
                )}

                <div className="space-y-3">
                  {shiftModalMode === 'open' && (
                    <div>
                      <label className="block text-xs font-bold text-[#6b8799] mb-1">
                        บูธ / Event ที่เปิดขาย *
                      </label>
                      {eligibleShiftEvents.length > 0 ? (
                        <select
                          value={shiftTargetEventId}
                          onChange={(e) => setShiftTargetEventId(e.target.value)}
                          className="w-full bg-white border border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-bold text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
                        >
                          {eligibleShiftEvents.map((ev) => (
                            <option key={ev.id} value={ev.id}>
                              {ev.name}
                              {ev.location ? ` (${ev.location})` : ''} · {ev.startDate}
                              {ev.endDate && ev.endDate !== ev.startDate ? ` - ${ev.endDate}` : ''}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs font-bold text-amber-800">
                          ไม่พบบูธที่เปิดขายในช่วงวันที่นี้ (แสดงเฉพาะบูธที่ตรงวันถึง +1 วันหลังจบงาน)
                        </div>
                      )}
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-bold text-[#6b8799] mb-1">
                      {shiftModalMode === 'open' ? 'วัน-เวลาเปิดกะ' : 'วัน-เวลาปิดกะ'}
                    </label>
                    <input
                      type="datetime-local"
                      value={shiftDateTimeInput}
                      onChange={(e) => setShiftDateTimeInput(e.target.value)}
                      className="w-full border border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-bold text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-[#6b8799] mb-1">
                      หมายเหตุ (ไม่บังคับ)
                    </label>
                    <input
                      type="text"
                      placeholder={shiftModalMode === 'open' ? 'เช่น เงินทอนเริ่มต้น ฿1,000' : 'เช่น สรุปยอดครบตรงตามเครื่อง'}
                      value={shiftNoteInput}
                      onChange={(e) => setShiftNoteInput(e.target.value)}
                      className="w-full border border-[#eae3cf] rounded-xl px-3 py-2 text-xs font-semibold text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShiftModalMode(null)}
                    className="px-4 py-2 rounded-xl text-xs font-bold text-[#6b8799] hover:bg-slate-100 cursor-pointer"
                  >
                    ยกเลิก
                  </button>
                  <button
                    type="button"
                    disabled={shiftModalMode === 'open' && eligibleShiftEvents.length === 0}
                    onClick={
                      shiftModalMode === 'open'
                        ? handleConfirmOpenShift
                        : handleConfirmCloseShift
                    }
                    className={`px-4 py-2 rounded-xl text-xs font-extrabold text-white cursor-pointer transition disabled:opacity-40 disabled:cursor-not-allowed ${
                      shiftModalMode === 'open'
                        ? 'bg-[#1a9a5b] hover:bg-[#14824c]'
                        : 'bg-rose-600 hover:bg-rose-700'
                    }`}
                  >
                    {shiftModalMode === 'open' ? 'ยืนยันเปิดกะ' : 'ยืนยันปิดกะ'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
