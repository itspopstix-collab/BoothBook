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
import { formatBaht } from '../services/storage';
import {
  Sparkles,
  Plus,
  Trash2,
  Pencil,
  Check,
  X,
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

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError('กรุณาใส่ชื่อโปรโมชั่น');
      return;
    }
    if (!Number.isFinite(parsedDiscountVal) || parsedDiscountVal <= 0) {
      setFormError('กรุณาใส่ส่วนลดมากกว่า 0');
      return;
    }
    if (discountType === 'percent' && parsedDiscountVal > 100) {
      setFormError('ส่วนลด % ต้องไม่เกิน 100');
      return;
    }
    if (targetType === 'price_group' && targetPriceGroupIds.length === 0) {
      setFormError('กรุณาเลือก Price Group');
      return;
    }
    if (targetType === 'category' && targetCategoryIds.length === 0) {
      setFormError('กรุณาเลือกหมวดหมู่');
      return;
    }
    if (targetType === 'recipes' && targetRecipeIds.length === 0) {
      setFormError('กรุณาเลือกสินค้า');
      return;
    }

    const payload: Omit<PromotionRule, 'id' | 'sortOrder' | 'createdAt'> = {
      name: trimmedName,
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
    };

    onUpdateState((prev) => {
      const existing = prev.promotions || [];
      if (editingId) {
        return {
          ...prev,
          promotions: existing.map((p) =>
            p.id === editingId
              ? { ...p, ...payload }
              : p
          ),
        };
      }
      const nextSort =
        existing.length > 0 ? Math.max(...existing.map((p) => p.sortOrder)) + 1 : 0;
      const newRule: PromotionRule = {
        ...payload,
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
    if (!confirm(`ลบโปรโมชั่น "${promo.name}"?`)) return;
    onUpdateState((prev) => ({
      ...prev,
      promotions: (prev.promotions || []).filter((p) => p.id !== promo.id),
    }));
    if (editingId === promo.id) {
      resetForm();
      setShowForm(false);
    }
  };

  const getShortMeta = (promo: PromotionRule): string => {
    const parts: string[] = [];

    if (promo.targetType === 'all') {
      parts.push('ทุกสินค้า');
    } else if (promo.targetType === 'price_group') {
      const names = (promo.targetPriceGroupIds || [])
        .map((id) => allGroups.find((g) => g.id === id)?.name)
        .filter(Boolean);
      parts.push(names.join(', ') || 'Price Group');
    } else if (promo.targetType === 'category') {
      const names = (promo.targetCategoryIds || [])
        .map((id) => categories.find((c) => c.id === id)?.name)
        .filter(Boolean);
      parts.push(names.join(', ') || 'หมวดหมู่');
    } else {
      const count = (promo.targetRecipeIds || []).length;
      parts.push(`${count} สินค้า`);
    }

    if (promo.minQty && promo.minQty > 0) {
      parts.push(`≥ ${promo.minQty} ชิ้น`);
    }
    if (promo.minAmount && promo.minAmount > 0) {
      parts.push(`≥ ฿${promo.minAmount}`);
    }
    if (promo.discountType === 'percent' && promo.maxDiscountAmount) {
      parts.push(`สูงสุด ฿${promo.maxDiscountAmount}`);
    }

    return parts.join(' · ');
  };

  return (
    <div className="space-y-4">
      {/* Compact Header */}
      <div className="bg-white rounded-2xl px-5 py-4 shadow-sm border border-[#eae3cf] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Sparkles className="w-5 h-5 text-[#118cd1] shrink-0" />
          <h2 className="text-base font-extrabold text-[#0d3a57]">โปรโมชั่น</h2>
          <span className="text-xs font-bold text-[#6b8799]">
            ({promotions.filter((p) => p.isActive).length}/{promotions.length})
          </span>
        </div>
        <button
          type="button"
          onClick={() => (showForm ? (resetForm(), setShowForm(false)) : handleOpenNew())}
          className="shrink-0 inline-flex items-center gap-1.5 bg-[#118cd1] hover:bg-[#0e76b2] text-white font-bold px-3.5 py-2 rounded-xl text-xs shadow-sm transition cursor-pointer"
        >
          {showForm ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
          {showForm ? 'ปิด' : 'สร้างโปรโมชั่น'}
        </button>
      </div>

      {/* Compact Form */}
      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-2xl p-5 shadow-sm border-2 border-[#118cd1]/25 space-y-4"
        >
          {formError && (
            <div className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">
              {formError}
            </div>
          )}

          {/* Block 1: Name + POS Mode */}
          <div className="p-3.5 rounded-2xl bg-[#fef9ec]/35 border border-[#eae3cf] grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-extrabold text-[#0d3a57] mb-1.5">
                ชื่อโปรโมชั่น *
              </label>
              <input
                type="text"
                placeholder="เช่น ซื้อ 3 ลด 20"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full bg-white border border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-semibold focus:outline-none focus:border-[#118cd1]"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-extrabold text-[#0d3a57] mb-1.5">
                การใช้งานใน POS
              </label>
              <div className="grid grid-cols-2 p-1 rounded-xl bg-white border border-[#eae3cf] gap-1">
                <button
                  type="button"
                  onClick={() => setApplyMode('suggest')}
                  className={`py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    applyMode === 'suggest'
                      ? 'bg-[#118cd1] text-white shadow-2xs'
                      : 'text-[#6b8799] hover:text-[#0d3a57]'
                  }`}
                >
                  แนะนำ
                </button>
                <button
                  type="button"
                  onClick={() => setApplyMode('auto')}
                  className={`py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                    applyMode === 'auto'
                      ? 'bg-[#118cd1] text-white shadow-2xs'
                      : 'text-[#6b8799] hover:text-[#0d3a57]'
                  }`}
                >
                  อัตโนมัติ
                </button>
              </div>
            </div>
          </div>

          {/* Block 2: Discount Settings */}
          <div className="p-3.5 rounded-2xl bg-[#fef9ec]/35 border border-[#eae3cf] space-y-3">
            <div className="text-xs font-black text-[#118cd1]">ส่วนลด</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-extrabold text-[#0d3a57] mb-1.5">
                  ระดับส่วนลด
                </label>
                <div className="grid grid-cols-2 p-1 rounded-xl bg-white border border-[#eae3cf] gap-1">
                  <button
                    type="button"
                    onClick={() => setScope('item')}
                    className={`py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                      scope === 'item'
                        ? 'bg-[#118cd1] text-white shadow-2xs'
                        : 'text-[#6b8799] hover:text-[#0d3a57]'
                    }`}
                  >
                    ราย Item
                  </button>
                  <button
                    type="button"
                    onClick={() => setScope('bill')}
                    className={`py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                      scope === 'bill'
                        ? 'bg-[#118cd1] text-white shadow-2xs'
                        : 'text-[#6b8799] hover:text-[#0d3a57]'
                    }`}
                  >
                    ท้ายบิล
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-extrabold text-[#0d3a57] mb-1.5">
                  ประเภทส่วนลด
                </label>
                <div className="grid grid-cols-2 p-1 rounded-xl bg-white border border-[#eae3cf] gap-1">
                  <button
                    type="button"
                    onClick={() => setDiscountType('amount')}
                    className={`py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                      discountType === 'amount'
                        ? 'bg-[#118cd1] text-white shadow-2xs'
                        : 'text-[#6b8799] hover:text-[#0d3a57]'
                    }`}
                  >
                    บาท (฿)
                  </button>
                  <button
                    type="button"
                    onClick={() => setDiscountType('percent')}
                    className={`py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                      discountType === 'percent'
                        ? 'bg-[#118cd1] text-white shadow-2xs'
                        : 'text-[#6b8799] hover:text-[#0d3a57]'
                    }`}
                  >
                    %
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-extrabold text-[#0d3a57] mb-1.5">
                  {discountType === 'percent' ? 'ส่วนลด (%) *' : 'ส่วนลด (฿) *'}
                </label>
                <input
                  type="number"
                  min={0}
                  max={discountType === 'percent' ? 100 : undefined}
                  step="any"
                  placeholder={discountType === 'percent' ? '10' : '20'}
                  value={discountValue}
                  onChange={(e) => setDiscountValue(e.target.value)}
                  className="w-full bg-white border border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-semibold focus:outline-none focus:border-[#118cd1]"
                  required
                />
              </div>

              {discountType === 'percent' ? (
                <div>
                  <label className="block text-xs font-extrabold text-[#0d3a57] mb-1.5">
                    ลดสูงสุด (฿)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    placeholder="ไม่จำกัด"
                    value={maxDiscountAmount}
                    onChange={(e) => setMaxDiscountAmount(e.target.value)}
                    className="w-full bg-white border border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-semibold focus:outline-none focus:border-[#118cd1]"
                  />
                </div>
              ) : scope === 'item' ? (
                <div>
                  <label className="block text-xs font-extrabold text-[#0d3a57] mb-1.5">
                    วิธีคิดส่วนลด
                  </label>
                  <div className="grid grid-cols-2 p-1 rounded-xl bg-white border border-[#eae3cf] gap-1">
                    <button
                      type="button"
                      onClick={() => setAmountBasis('per_bundle')}
                      className={`py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                        amountBasis === 'per_bundle'
                          ? 'bg-[#118cd1] text-white shadow-2xs'
                          : 'text-[#6b8799] hover:text-[#0d3a57]'
                      }`}
                    >
                      ต่อชุด
                    </button>
                    <button
                      type="button"
                      onClick={() => setAmountBasis('per_unit')}
                      className={`py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                        amountBasis === 'per_unit'
                          ? 'bg-[#118cd1] text-white shadow-2xs'
                          : 'text-[#6b8799] hover:text-[#0d3a57]'
                      }`}
                    >
                      ต่อชิ้น
                    </button>
                  </div>
                </div>
              ) : (
                <div />
              )}
            </div>
          </div>

          {/* Block 3: Target & Conditions */}
          <div className="p-3.5 rounded-2xl bg-[#fef9ec]/35 border border-[#eae3cf] space-y-3">
            <div className="text-xs font-black text-[#118cd1]">เงื่อนไขสินค้า</div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-extrabold text-[#0d3a57] mb-1.5">
                  สินค้าที่ร่วมรายการ
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 p-1 rounded-xl bg-white border border-[#eae3cf] gap-1">
                  {(
                    [
                      { value: 'all', label: 'ทั้งหมด' },
                      { value: 'price_group', label: 'Price Group' },
                      { value: 'category', label: 'หมวดหมู่' },
                      { value: 'recipes', label: 'เลือกเอง' },
                    ] as { value: PromotionTargetType; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setTargetType(opt.value)}
                      className={`py-1.5 px-1.5 rounded-lg text-xs font-bold transition cursor-pointer truncate ${
                        targetType === opt.value
                          ? 'bg-[#118cd1] text-white shadow-2xs'
                          : 'text-[#6b8799] hover:text-[#0d3a57]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-extrabold text-[#0d3a57] mb-1.5">
                    ขั้นต่ำ (ชิ้น)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    placeholder="ไม่จำกัด"
                    value={minQty}
                    onChange={(e) => setMinQty(e.target.value)}
                    className="w-full bg-white border border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-semibold focus:outline-none focus:border-[#118cd1]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-extrabold text-[#0d3a57] mb-1.5">
                    ขั้นต่ำ (฿)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    placeholder="ไม่จำกัด"
                    value={minAmount}
                    onChange={(e) => setMinAmount(e.target.value)}
                    className="w-full bg-white border border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-semibold focus:outline-none focus:border-[#118cd1]"
                  />
                </div>
              </div>
            </div>

            {parsedMinQty > 1 && (
              <label className="inline-flex items-center gap-2 text-xs text-[#0d3a57] font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={repeatPerMinQty}
                  onChange={(e) => setRepeatPerMinQty(e.target.checked)}
                  className="rounded accent-[#118cd1]"
                />
                คิดซ้ำทุกๆ {parsedMinQty} ชิ้น
              </label>
            )}

            {/* Target pickers (only shown when needed) */}
            {targetType === 'price_group' && (
              <div className="flex flex-wrap gap-1.5 p-3 rounded-xl bg-white border border-[#eae3cf]">
                {allGroups.map((g) => {
                  const checked = targetPriceGroupIds.includes(g.id);
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => toggleInList(g.id, setTargetPriceGroupIds)}
                      className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                        checked
                          ? 'bg-[#118cd1] text-white border-[#118cd1]'
                          : 'bg-[#fef9ec]/50 text-[#0d3a57] border-[#eae3cf]'
                      }`}
                    >
                      {checked && <Check className="w-3 h-3" />}
                      <span>{g.name}</span>
                      <span className="opacity-70">{formatBaht(g.singlePrice, 0)}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {targetType === 'category' && (
              <div className="flex flex-wrap gap-1.5 p-3 rounded-xl bg-white border border-[#eae3cf]">
                {categories.length === 0 ? (
                  <span className="text-xs text-[#6b8799]">ยังไม่มีหมวดหมู่</span>
                ) : (
                  categories.map((c) => {
                    const checked = targetCategoryIds.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => toggleInList(c.id, setTargetCategoryIds)}
                        className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                          checked
                            ? 'bg-[#118cd1] text-white border-[#118cd1]'
                            : 'bg-[#fef9ec]/50 text-[#0d3a57] border-[#eae3cf]'
                        }`}
                      >
                        {checked && <Check className="w-3 h-3" />}
                        <span>{c.name}</span>
                      </button>
                    );
                  })
                )}
              </div>
            )}

            {targetType === 'recipes' && (
              <div className="p-3 rounded-xl bg-white border border-[#eae3cf] space-y-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#6b8799] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="ค้นหาสินค้า..."
                    value={recipeSearch}
                    onChange={(e) => setRecipeSearch(e.target.value)}
                    className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-[#eae3cf] bg-[#fef9ec]/40 text-xs focus:outline-none focus:border-[#118cd1]"
                  />
                </div>
                <div className="max-h-36 overflow-y-auto grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  {filteredRecipes.map((r) => {
                    const checked = targetRecipeIds.includes(r.id);
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => toggleInList(r.id, setTargetRecipeIds)}
                        className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border text-left text-xs transition cursor-pointer ${
                          checked
                            ? 'bg-[#118cd1]/10 border-[#118cd1] text-[#0d3a57] font-bold'
                            : 'bg-[#fef9ec]/30 border-[#eae3cf] text-[#0d3a57]'
                        }`}
                      >
                        <span className="truncate">{r.name}</span>
                        <span className="text-[10px] text-[#6b8799] shrink-0">
                          {formatBaht(getRecipeSellingPrice(r), 0)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                resetForm();
                setShowForm(false);
              }}
              className="px-3.5 py-2 rounded-xl border border-[#eae3cf] text-xs font-bold text-[#6b8799] hover:text-[#0d3a57] cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 bg-[#118cd1] hover:bg-[#0e76b2] text-white font-bold px-4 py-2 rounded-xl text-xs shadow-sm transition cursor-pointer"
            >
              <Check className="w-4 h-4" />
              บันทึก
            </button>
          </div>
        </form>
      )}

      {/* Clean Promotions List */}
      {promotions.length === 0 ? (
        <div className="bg-white rounded-2xl py-10 px-4 text-center border border-[#eae3cf] space-y-1.5">
          <Sparkles className="w-7 h-7 text-[#118cd1]/40 mx-auto" />
          <div className="text-sm font-bold text-[#0d3a57]">ยังไม่มีโปรโมชั่น</div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {promotions.map((promo) => (
            <div
              key={promo.id}
              className={`bg-white p-4 rounded-2xl border transition flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 ${
                promo.isActive
                  ? 'border-[#eae3cf] shadow-xs'
                  : 'border-[#eae3cf]/60 opacity-55'
              }`}
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-extrabold text-sm text-[#0d3a57] truncate">
                    {promo.name}
                  </span>
                  <span className="shrink-0 text-xs font-black px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-800">
                    {promo.discountType === 'percent'
                      ? `-${promo.discountValue}%`
                      : `-${formatBaht(promo.discountValue, 0)}`}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#6b8799] font-semibold">
                  <span className="px-1.5 py-0.5 rounded-md bg-[#fef9ec] text-[#0d3a57]">
                    {promo.scope === 'bill' ? 'ท้ายบิล' : 'ราย Item'}
                  </span>
                  <span className="px-1.5 py-0.5 rounded-md bg-sky-50 text-sky-700">
                    {promo.applyMode === 'auto' ? 'อัตโนมัติ' : 'แนะนำ'}
                  </span>
                  <span className="break-words">{getShortMeta(promo)}</span>
                </div>
              </div>

              <div className="flex items-center justify-end gap-1.5 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-[#eae3cf]/50">
                <button
                  type="button"
                  onClick={() => handleToggleActive(promo.id)}
                  title={promo.isActive ? 'ปิด' : 'เปิด'}
                  className={`w-9 h-5 rounded-full transition relative cursor-pointer ${
                    promo.isActive ? 'bg-[#118cd1]' : 'bg-[#d5ccb6]'
                  }`}
                >
                  <span
                    className={`block w-3.5 h-3.5 rounded-full bg-white shadow transition-transform absolute top-[3px] ${
                      promo.isActive ? 'translate-x-[18px]' : 'translate-x-[3px]'
                    }`}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => handleStartEdit(promo)}
                  title="แก้ไข"
                  className="p-1.5 rounded-lg text-[#6b8799] hover:text-[#0d3a57] hover:bg-[#fef9ec] cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(promo)}
                  title="ลบ"
                  className="p-1.5 rounded-lg text-[#6b8799] hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
