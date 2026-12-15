import React, { useMemo, useState } from 'react';
import {
  AppDatabaseState,
  ProductCategory,
  PromotionAmountBasis,
  PromotionApplyMode,
  PromotionDiscountType,
  PromotionRule,
  PromotionScope,
  PromotionTargetType,
} from '../types';
import { getEffectivePriceCategories, getRecipeSellingPrice } from '../services/fifoEngine';
import { describePromotionRule } from '../services/promotionEngine';
import { formatBaht } from '../services/storage';
import {
  Sparkles,
  Plus,
  Trash2,
  Pencil,
  Check,
  X,
  Percent,
  BadgeDollarSign,
  Tag,
  Receipt,
  Package,
  Search,
} from 'lucide-react';

interface Props {
  state: AppDatabaseState;
  onUpdateState: (updater: (prev: AppDatabaseState) => AppDatabaseState) => void;
}

export const PromotionManager: React.FC<Props> = ({ state, onUpdateState }) => {
  const promotions = useMemo(
    () => [...(state.promotions || [])].sort((a, b) => a.sortOrder - b.sortOrder),
    [state.promotions]
  );

  const allGroups = useMemo(
    () => getEffectivePriceCategories(state.settings.priceCategories),
    [state.settings.priceCategories]
  );

  const categories = useMemo<ProductCategory[]>(
    () => [...(state.categories || [])].sort((a, b) => a.sortOrder - b.sortOrder),
    [state.categories]
  );

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [applyMode, setApplyMode] = useState<PromotionApplyMode>('suggest');
  const [scope, setScope] = useState<PromotionScope>('item');
  const [discountType, setDiscountType] = useState<PromotionDiscountType>('amount');
  const [discountValue, setDiscountValue] = useState('');
  const [maxDiscountAmount, setMaxDiscountAmount] = useState('');
  const [amountBasis, setAmountBasis] = useState<PromotionAmountBasis>('per_bundle');
  const [targetType, setTargetType] = useState<PromotionTargetType>('all');
  const [targetPriceGroupIds, setTargetPriceGroupIds] = useState<string[]>([]);
  const [targetCategoryIds, setTargetCategoryIds] = useState<string[]>([]);
  const [targetRecipeIds, setTargetRecipeIds] = useState<string[]>([]);
  const [minQty, setMinQty] = useState('');
  const [repeatPerMinQty, setRepeatPerMinQty] = useState(true);
  const [minAmount, setMinAmount] = useState('');
  const [recipeSearch, setRecipeSearch] = useState('');
  const [formError, setFormError] = useState('');

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setIsActive(true);
    setApplyMode('suggest');
    setScope('item');
    setDiscountType('amount');
    setDiscountValue('');
    setMaxDiscountAmount('');
    setAmountBasis('per_bundle');
    setTargetType('all');
    setTargetPriceGroupIds([]);
    setTargetCategoryIds([]);
    setTargetRecipeIds([]);
    setMinQty('');
    setRepeatPerMinQty(true);
    setMinAmount('');
    setRecipeSearch('');
    setFormError('');
  };

  const handleOpenNew = () => {
    resetForm();
    setShowForm(true);
  };

  const handleStartEdit = (p: PromotionRule) => {
    setEditingId(p.id);
    setName(p.name);
    setIsActive(p.isActive);
    setApplyMode(p.applyMode || 'suggest');
    setScope(p.scope || 'item');
    setDiscountType(p.discountType || 'amount');
    setDiscountValue(String(p.discountValue ?? ''));
    setMaxDiscountAmount(p.maxDiscountAmount ? String(p.maxDiscountAmount) : '');
    setAmountBasis(p.amountBasis || 'per_bundle');
    setTargetType(p.targetType || 'all');
    setTargetPriceGroupIds(p.targetPriceGroupIds || []);
    setTargetCategoryIds(p.targetCategoryIds || []);
    setTargetRecipeIds(p.targetRecipeIds || []);
    setMinQty(p.minQty ? String(p.minQty) : '');
    setRepeatPerMinQty(p.repeatPerMinQty !== false);
    setMinAmount(p.minAmount ? String(p.minAmount) : '');
    setRecipeSearch('');
    setFormError('');
    setShowForm(true);
  };

  const toggleInList = (
    id: string,
    setter: React.Dispatch<React.SetStateAction<string[]>>
  ) => {
    setter((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const filteredRecipes = useMemo(() => {
    const q = recipeSearch.trim().toLowerCase();
    if (!q) return state.recipes;
    return state.recipes.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        (r.category || '').toLowerCase().includes(q)
    );
  }, [state.recipes, recipeSearch]);

  const parsedMinQty = Math.max(0, Math.floor(Number(minQty) || 0));
  const parsedMinAmount = Math.max(0, Number(minAmount) || 0);
  const parsedDiscountVal = Math.max(0, Number(discountValue) || 0);
  const parsedMaxDiscount = Math.max(0, Number(maxDiscountAmount) || 0);

  const previewRule: PromotionRule = {
    id: editingId || 'preview',
    name: name.trim() || 'ชื่อโปรโมชั่น',
    isActive,
    applyMode,
    scope,
    discountType,
    discountValue: parsedDiscountVal,
    maxDiscountAmount:
      discountType === 'percent' && parsedMaxDiscount > 0 ? parsedMaxDiscount : undefined,
    amountBasis:
      scope === 'item' && discountType === 'amount' ? amountBasis : undefined,
    targetType,
    targetPriceGroupIds: targetType === 'price_group' ? targetPriceGroupIds : undefined,
    targetCategoryIds: targetType === 'category' ? targetCategoryIds : undefined,
    targetRecipeIds: targetType === 'recipes' ? targetRecipeIds : undefined,
    minQty: parsedMinQty > 0 ? parsedMinQty : undefined,
    repeatPerMinQty: parsedMinQty > 1 ? repeatPerMinQty : false,
    minAmount: parsedMinAmount > 0 ? parsedMinAmount : undefined,
    sortOrder: 0,
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError('กรุณาระบุชื่อโปรโมชั่น');
      return;
    }
    if (!Number.isFinite(parsedDiscountVal) || parsedDiscountVal <= 0) {
      setFormError('กรุณาระบุมูลค่าส่วนลดมากกว่า 0');
      return;
    }
    if (discountType === 'percent' && parsedDiscountVal > 100) {
      setFormError('ส่วนลดแบบ % ต้องไม่เกิน 100%');
      return;
    }
    if (targetType === 'price_group' && targetPriceGroupIds.length === 0) {
      setFormError('กรุณาเลือกอย่างน้อย 1 Price Group ที่เข้าร่วมโปรโมชั่น');
      return;
    }
    if (targetType === 'category' && targetCategoryIds.length === 0) {
      setFormError('กรุณาเลือกอย่างน้อย 1 หมวดหมู่สินค้าที่เข้าร่วมโปรโมชั่น');
      return;
    }
    if (targetType === 'recipes' && targetRecipeIds.length === 0) {
      setFormError('กรุณาเลือกอย่างน้อย 1 สินค้าที่เข้าร่วมโปรโมชั่น');
      return;
    }

    onUpdateState((prev) => {
      const existing = prev.promotions || [];
      if (editingId) {
        return {
          ...prev,
          promotions: existing.map((p) =>
            p.id === editingId
              ? {
                  ...previewRule,
                  id: p.id,
                  sortOrder: p.sortOrder,
                  createdAt: p.createdAt,
                }
              : p
          ),
        };
      }
      const nextSort =
        existing.length > 0 ? Math.max(...existing.map((p) => p.sortOrder)) + 1 : 0;
      const newRule: PromotionRule = {
        ...previewRule,
        id: `promo-${Date.now()}`,
        sortOrder: nextSort,
        createdAt: new Date().toISOString(),
      };
      return {
        ...prev,
        promotions: [...existing, newRule],
      };
    });

    resetForm();
    setShowForm(false);
  };

  const handleToggleActive = (promoId: string) => {
    onUpdateState((prev) => ({
      ...prev,
      promotions: (prev.promotions || []).map((p) =>
        p.id === promoId ? { ...p, isActive: !p.isActive } : p
      ),
    }));
  };

  const handleDelete = (promo: PromotionRule) => {
    if (!confirm(`ต้องการลบโปรโมชั่น "${promo.name}" ใช่หรือไม่?`)) return;
    onUpdateState((prev) => ({
      ...prev,
      promotions: (prev.promotions || []).filter((p) => p.id !== promo.id),
    }));
    if (editingId === promo.id) {
      resetForm();
      setShowForm(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl p-5 shadow-sm border border-[#eae3cf] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-extrabold text-[#0d3a57] flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-[#118cd1]" />
            จัดการโปรโมชั่น &amp; ส่วนลด (Promotion)
          </h2>
          <p className="text-xs text-[#6b8799] mt-0.5">
            ตั้งเงื่อนไขส่วนลดแบบ % หรือบาท ทั้งราย Item และท้ายบิล เพื่อแนะนำ (Suggest) หรือลดอัตโนมัติในหน้าแคชเชียร์ POS
          </p>
        </div>
        <button
          type="button"
          onClick={() => (showForm ? (resetForm(), setShowForm(false)) : handleOpenNew())}
          className="shrink-0 inline-flex items-center gap-1.5 bg-[#118cd1] hover:bg-[#0e76b2] text-white font-bold px-4 py-2.5 rounded-xl text-xs shadow-sm transition cursor-pointer"
        >
          {showForm ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
          {showForm ? 'ปิดฟอร์ม' : 'สร้างโปรโมชั่นใหม่'}
        </button>
      </div>

      {/* Create / Edit Promotion Form */}
      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-2xl p-5 shadow-sm border-2 border-[#118cd1]/30 space-y-5"
        >
          <div className="flex items-center justify-between border-b border-[#eae3cf] pb-3">
            <h3 className="text-sm font-extrabold text-[#0d3a57] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#118cd1]" />
              {editingId ? 'แก้ไขโปรโมชั่น' : 'สร้างโปรโมชั่นใหม่'}
            </h3>
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowForm(false);
              }}
              className="text-[#6b8799] hover:text-[#0d3a57] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {formError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">
              {formError}
            </div>
          )}

          {/* Step 1: Name & Trigger */}
          <div className="space-y-3">
            <div className="text-xs font-black text-[#118cd1] uppercase tracking-wide">
              1. ข้อมูลโปรโมชั่น &amp; วิธีใช้งานบนหน้า POS
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">
                  ชื่อโปรโมชั่น *
                </label>
                <input
                  type="text"
                  placeholder="เช่น ซื้อ Original ครบ 3 ชิ้น ลด ฿20, ลดท้ายบิล 10%"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-semibold focus:outline-none focus:border-[#118cd1]"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">
                  รูปแบบการ Apply บนหน้า POS
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setApplyMode('suggest')}
                    className={`px-3 py-2 rounded-xl border-2 text-left transition cursor-pointer ${
                      applyMode === 'suggest'
                        ? 'border-[#118cd1] bg-[#118cd1]/10 text-[#0d3a57]'
                        : 'border-[#eae3cf] bg-[#fef9ec]/50 text-[#6b8799] hover:border-[#118cd1]/40'
                    }`}
                  >
                    <div className="text-xs font-extrabold">แนะนำให้กดเลือก (Suggest)</div>
                    <div className="text-[10px] opacity-80">เด้งชิปแนะนำเมื่อครบเงื่อนไข</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setApplyMode('auto')}
                    className={`px-3 py-2 rounded-xl border-2 text-left transition cursor-pointer ${
                      applyMode === 'auto'
                        ? 'border-[#118cd1] bg-[#118cd1]/10 text-[#0d3a57]'
                        : 'border-[#eae3cf] bg-[#fef9ec]/50 text-[#6b8799] hover:border-[#118cd1]/40'
                    }`}
                  >
                    <div className="text-xs font-extrabold">ลดให้อัตโนมัติ (Auto)</div>
                    <div className="text-[10px] opacity-80">ครบเงื่อนไขปุ๊บ ลดทันที</div>
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Step 2: Scope, Target & Conditions */}
          <div className="space-y-3 pt-2 border-t border-[#eae3cf]/70">
            <div className="text-xs font-black text-[#118cd1] uppercase tracking-wide">
              2. ระดับส่วนลด &amp; เงื่อนไขสินค้าที่เข้าร่วม
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">
                  ระดับส่วนลด
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setScope('item')}
                    className={`px-3 py-2.5 rounded-xl border-2 flex items-center gap-2 text-xs font-extrabold transition cursor-pointer ${
                      scope === 'item'
                        ? 'border-[#118cd1] bg-[#118cd1]/10 text-[#0d3a57]'
                        : 'border-[#eae3cf] bg-[#fef9ec]/50 text-[#6b8799]'
                    }`}
                  >
                    <Package className="w-4 h-4 text-[#118cd1] shrink-0" />
                    <span>ส่วนลดราย Item</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setScope('bill')}
                    className={`px-3 py-2.5 rounded-xl border-2 flex items-center gap-2 text-xs font-extrabold transition cursor-pointer ${
                      scope === 'bill'
                        ? 'border-[#118cd1] bg-[#118cd1]/10 text-[#0d3a57]'
                        : 'border-[#eae3cf] bg-[#fef9ec]/50 text-[#6b8799]'
                    }`}
                  >
                    <Receipt className="w-4 h-4 text-[#118cd1] shrink-0" />
                    <span>ส่วนลดท้ายบิล</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">
                  สินค้าที่เข้าร่วมเงื่อนไข
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {(
                    [
                      { value: 'all', label: 'ทุกสินค้า' },
                      { value: 'price_group', label: 'Price Group' },
                      { value: 'category', label: 'หมวดหมู่' },
                      { value: 'recipes', label: 'เลือกสินค้า' },
                    ] as { value: PromotionTargetType; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setTargetType(opt.value)}
                      className={`px-2.5 py-2 rounded-xl border-2 text-xs font-bold transition cursor-pointer ${
                        targetType === opt.value
                          ? 'border-[#118cd1] bg-[#118cd1] text-white'
                          : 'border-[#eae3cf] bg-[#fef9ec]/50 text-[#0d3a57] hover:border-[#118cd1]/40'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Target selector details */}
            {targetType === 'price_group' && (
              <div className="p-3 rounded-xl bg-[#fef9ec]/70 border border-[#eae3cf] space-y-2">
                <div className="text-xs font-bold text-[#0d3a57]">
                  เลือก Price Group ที่เข้าร่วม ({targetPriceGroupIds.length} กลุ่ม)
                </div>
                <div className="flex flex-wrap gap-2">
                  {allGroups.map((g) => {
                    const checked = targetPriceGroupIds.includes(g.id);
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => toggleInList(g.id, setTargetPriceGroupIds)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                          checked
                            ? 'bg-[#118cd1] text-white border-[#118cd1]'
                            : 'bg-white text-[#0d3a57] border-[#eae3cf] hover:border-[#118cd1]'
                        }`}
                      >
                        {checked && <Check className="w-3.5 h-3.5" />}
                        <span>{g.name}</span>
                        <span className="opacity-75">({formatBaht(g.singlePrice, 0)})</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {targetType === 'category' && (
              <div className="p-3 rounded-xl bg-[#fef9ec]/70 border border-[#eae3cf] space-y-2">
                <div className="text-xs font-bold text-[#0d3a57]">
                  เลือกหมวดหมู่สินค้าที่เข้าร่วม ({targetCategoryIds.length} หมวด)
                </div>
                {categories.length === 0 ? (
                  <div className="text-xs text-[#6b8799]">ยังไม่มีหมวดหมู่สินค้า</div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {categories.map((c) => {
                      const checked = targetCategoryIds.includes(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => toggleInList(c.id, setTargetCategoryIds)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                            checked
                              ? 'bg-[#118cd1] text-white border-[#118cd1]'
                              : 'bg-white text-[#0d3a57] border-[#eae3cf] hover:border-[#118cd1]'
                          }`}
                        >
                          {checked && <Check className="w-3.5 h-3.5" />}
                          <span>{c.name}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {targetType === 'recipes' && (
              <div className="p-3 rounded-xl bg-[#fef9ec]/70 border border-[#eae3cf] space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="text-xs font-bold text-[#0d3a57]">
                    เลือกสินค้าที่เข้าร่วม ({targetRecipeIds.length} รายการ)
                  </div>
                  <div className="relative w-full sm:w-56">
                    <Search className="w-3.5 h-3.5 text-[#6b8799] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="ค้นหาชื่อสินค้า..."
                      value={recipeSearch}
                      onChange={(e) => setRecipeSearch(e.target.value)}
                      className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-[#eae3cf] bg-white text-xs focus:outline-none focus:border-[#118cd1]"
                    />
                  </div>
                </div>
                <div className="max-h-40 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 pr-1">
                  {filteredRecipes.map((r) => {
                    const checked = targetRecipeIds.includes(r.id);
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => toggleInList(r.id, setTargetRecipeIds)}
                        className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-left text-xs transition cursor-pointer ${
                          checked
                            ? 'bg-[#118cd1]/10 border-[#118cd1] text-[#0d3a57] font-bold'
                            : 'bg-white border-[#eae3cf] text-[#0d3a57] hover:border-[#118cd1]/50'
                        }`}
                      >
                        <span className="truncate flex items-center gap-1.5">
                          <span
                            className={`w-3.5 h-3.5 rounded flex items-center justify-center shrink-0 border ${
                              checked
                                ? 'bg-[#118cd1] border-[#118cd1] text-white'
                                : 'border-[#c8bfa6]'
                            }`}
                          >
                            {checked && <Check className="w-2.5 h-2.5" />}
                          </span>
                          <span className="truncate">{r.name}</span>
                        </span>
                        <span className="text-[11px] text-[#6b8799] shrink-0">
                          {formatBaht(getRecipeSellingPrice(r), 0)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Minimum conditions */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">
                  จำนวนชิ้นขั้นต่ำ (เว้นว่าง = ไม่มีขั้นต่ำ)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  placeholder="เช่น 3 (เมื่อเลือกสินค้าครบ 3 ชิ้น)"
                  value={minQty}
                  onChange={(e) => setMinQty(e.target.value)}
                  className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-semibold focus:outline-none focus:border-[#118cd1]"
                />
                {parsedMinQty > 1 && (
                  <label className="mt-1.5 inline-flex items-center gap-2 text-xs text-[#0d3a57] font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={repeatPerMinQty}
                      onChange={(e) => setRepeatPerMinQty(e.target.checked)}
                      className="rounded accent-[#118cd1]"
                    />
                    คิดซ้ำทุกๆ {parsedMinQty} ชิ้น (เช่น ซื้อ {parsedMinQty * 2} ชิ้น ลด 2 รอบ)
                  </label>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">
                  ยอดซื้อขั้นต่ำ (บาท) (เว้นว่าง = ไม่มีขั้นต่ำ)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  placeholder="เช่น 300 (ซื้อครบ ฿300 ขึ้นไป)"
                  value={minAmount}
                  onChange={(e) => setMinAmount(e.target.value)}
                  className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-semibold focus:outline-none focus:border-[#118cd1]"
                />
              </div>
            </div>
          </div>

          {/* Step 3: Discount Value */}
          <div className="space-y-3 pt-2 border-t border-[#eae3cf]/70">
            <div className="text-xs font-black text-[#118cd1] uppercase tracking-wide">
              3. รูปแบบและมูลค่าส่วนลด
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">
                  ประเภทส่วนลด
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setDiscountType('percent')}
                    className={`px-3 py-2 rounded-xl border-2 flex items-center justify-center gap-1.5 text-xs font-extrabold transition cursor-pointer ${
                      discountType === 'percent'
                        ? 'border-[#118cd1] bg-[#118cd1] text-white'
                        : 'border-[#eae3cf] bg-[#fef9ec]/50 text-[#0d3a57]'
                    }`}
                  >
                    <Percent className="w-3.5 h-3.5" /> เป็น %
                  </button>
                  <button
                    type="button"
                    onClick={() => setDiscountType('amount')}
                    className={`px-3 py-2 rounded-xl border-2 flex items-center justify-center gap-1.5 text-xs font-extrabold transition cursor-pointer ${
                      discountType === 'amount'
                        ? 'border-[#118cd1] bg-[#118cd1] text-white'
                        : 'border-[#eae3cf] bg-[#fef9ec]/50 text-[#0d3a57]'
                    }`}
                  >
                    <BadgeDollarSign className="w-3.5 h-3.5" /> เป็นบาท (฿)
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">
                  {discountType === 'percent' ? 'ส่วนลด (%) *' : 'มูลค่าส่วนลด (บาท) *'}
                </label>
                <input
                  type="number"
                  min={0}
                  max={discountType === 'percent' ? 100 : undefined}
                  step="any"
                  placeholder={discountType === 'percent' ? 'เช่น 10' : 'เช่น 20'}
                  value={discountValue}
                  onChange={(e) => setDiscountValue(e.target.value)}
                  className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-semibold focus:outline-none focus:border-[#118cd1]"
                  required
                />
              </div>

              {discountType === 'percent' ? (
                <div>
                  <label className="block text-xs font-bold text-[#6b8799] mb-1">
                    ลดสูงสุดไม่เกิน (บาท) (ไม่บังคับ)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    placeholder="เช่น 50 (เว้นว่าง = ไม่จำกัด)"
                    value={maxDiscountAmount}
                    onChange={(e) => setMaxDiscountAmount(e.target.value)}
                    className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-semibold focus:outline-none focus:border-[#118cd1]"
                  />
                </div>
              ) : scope === 'item' ? (
                <div>
                  <label className="block text-xs font-bold text-[#6b8799] mb-1">
                    วิธีหักส่วนลดราย Item
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setAmountBasis('per_bundle')}
                      className={`px-2 py-2 rounded-xl border-2 text-[11px] font-bold transition cursor-pointer ${
                        amountBasis === 'per_bundle'
                          ? 'border-[#118cd1] bg-[#118cd1]/10 text-[#0d3a57]'
                          : 'border-[#eae3cf] bg-white text-[#6b8799]'
                      }`}
                    >
                      ลดต่อชุดที่ครบ
                    </button>
                    <button
                      type="button"
                      onClick={() => setAmountBasis('per_unit')}
                      className={`px-2 py-2 rounded-xl border-2 text-[11px] font-bold transition cursor-pointer ${
                        amountBasis === 'per_unit'
                          ? 'border-[#118cd1] bg-[#118cd1]/10 text-[#0d3a57]'
                          : 'border-[#eae3cf] bg-white text-[#6b8799]'
                      }`}
                    >
                      ลดต่อชิ้น
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-end">
                  <div className="text-xs text-[#6b8799] bg-[#fef9ec] border border-[#eae3cf] rounded-xl px-3 py-2 w-full">
                    หักออกจากยอดรวมท้ายบิลโดยตรง
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Live Summary Preview */}
          <div className="p-3 rounded-xl bg-[#fef9ec] border border-[#eae3cf] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="text-xs text-[#0d3a57]">
              <span className="font-black text-[#118cd1] mr-1.5">สรุปกติกา:</span>
              <span className="font-semibold">
                {describePromotionRule(previewRule, allGroups, categories, state.recipes)}
              </span>
            </div>
            <span className="text-[11px] font-extrabold px-2.5 py-1 rounded-full bg-white border border-[#eae3cf] text-[#0d3a57] shrink-0 self-start sm:self-auto">
              {applyMode === 'auto' ? '⚡ ลดอัตโนมัติใน POS' : '✨ แนะนำใน POS'}
            </span>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowForm(false);
              }}
              className="px-4 py-2 rounded-xl border border-[#eae3cf] text-xs font-bold text-[#6b8799] hover:text-[#0d3a57] cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 bg-[#118cd1] hover:bg-[#0e76b2] text-white font-bold px-5 py-2 rounded-xl text-xs shadow-sm transition cursor-pointer"
            >
              <Check className="w-4 h-4" />
              {editingId ? 'บันทึกการแก้ไข' : 'บันทึกโปรโมชั่น'}
            </button>
          </div>
        </form>
      )}

      {/* Promotions List */}
      <div className="bg-white rounded-2xl p-5 shadow-sm border border-[#eae3cf] space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-extrabold text-[#0d3a57] flex items-center gap-2">
            <Tag className="w-4 h-4 text-[#118cd1]" />
            รายการโปรโมชั่นทั้งหมด ({promotions.length})
          </h3>
          <span className="text-[11px] text-[#6b8799]">
            เปิดใช้งาน {promotions.filter((p) => p.isActive).length} รายการ
          </span>
        </div>

        {promotions.length === 0 ? (
          <div className="text-center py-10 px-4 rounded-2xl bg-[#fef9ec]/50 border border-dashed border-[#eae3cf] space-y-2">
            <Sparkles className="w-8 h-8 text-[#118cd1]/50 mx-auto" />
            <div className="text-sm font-bold text-[#0d3a57]">ยังไม่มีโปรโมชั่น</div>
            <p className="text-xs text-[#6b8799] max-w-md mx-auto">
              กดปุ่ม &ldquo;สร้างโปรโมชั่นใหม่&rdquo; ด้านบน เพื่อตั้งส่วนลดแบบ % หรือบาท ทั้งราย Item และท้ายบิล ให้ระบบช่วยแนะนำตอนคิดเงินในหน้า POS
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {promotions.map((promo) => (
              <div
                key={promo.id}
                className={`p-4 rounded-2xl border-2 transition flex flex-col justify-between gap-3 ${
                  promo.isActive
                    ? 'bg-white border-[#eae3cf] hover:border-[#118cd1]/50'
                    : 'bg-[#fef9ec]/40 border-[#eae3cf]/60 opacity-65'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-extrabold text-sm text-[#0d3a57] truncate">
                        {promo.name}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <span
                          className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                            promo.applyMode === 'auto'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-sky-100 text-sky-800'
                          }`}
                        >
                          {promo.applyMode === 'auto' ? '⚡ ลดอัตโนมัติ' : '✨ แนะนำใน POS'}
                        </span>
                        <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-[#fef9ec] border border-[#eae3cf] text-[#0d3a57]">
                          {promo.scope === 'bill' ? 'ท้ายบิล' : 'ราย Item'}
                        </span>
                        <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                          {promo.discountType === 'percent'
                            ? `-${promo.discountValue}%`
                            : `-${formatBaht(promo.discountValue, 0)}`}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleToggleActive(promo.id)}
                      title={promo.isActive ? 'ปิดใช้งานชั่วคราว' : 'เปิดใช้งาน'}
                      className={`shrink-0 w-10 h-6 rounded-full transition relative cursor-pointer ${
                        promo.isActive ? 'bg-[#118cd1]' : 'bg-[#d5ccb6]'
                      }`}
                    >
                      <span
                        className={`block w-4 h-4 rounded-full bg-white shadow transition-transform absolute top-1 ${
                          promo.isActive ? 'translate-x-5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>

                  <p className="text-xs text-[#6b8799] leading-relaxed">
                    {describePromotionRule(promo, allGroups, categories, state.recipes)}
                  </p>
                </div>

                <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-[#eae3cf]/60">
                  <button
                    type="button"
                    onClick={() => handleStartEdit(promo)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-[#0d3a57] bg-[#fef9ec] hover:bg-[#f4ebd3] cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" /> แก้ไข
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(promo)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-rose-600 bg-rose-50 hover:bg-rose-100 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> ลบ
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
