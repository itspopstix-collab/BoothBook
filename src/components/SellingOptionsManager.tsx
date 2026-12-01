import React, { useMemo, useState } from 'react';
import {
  AppDatabaseState,
  ProductCategory,
  SellingOption,
  SellingOptionPricingMode,
} from '../types';
import { formatBaht } from '../services/storage';
import {
  Layers,
  Plus,
  Trash2,
  Pencil,
  Check,
  X,
  Tag,
  Package,
} from 'lucide-react';

interface Props {
  state: AppDatabaseState;
  onUpdateState: (updater: (prev: AppDatabaseState) => AppDatabaseState) => void;
}

const PRICING_MODE_OPTIONS: {
  value: SellingOptionPricingMode;
  label: string;
  desc: string;
}[] = [
  {
    value: 'half_sum',
    label: 'หารครึ่งราคาแล้วบวกกัน',
    desc: 'ดึงราคาครึ่งหนึ่งจากหมวดหมู่ราคา (Price Group) หรือราคาสินค้าหาร 2 ของแต่ละตัวที่เลือกแล้วบวกกัน',
  },
  {
    value: 'fixed_price',
    label: 'ระบุราคาขายเองเลย',
    desc: 'กำหนดราคาขายตายตัวสำหรับตัวเลือกนี้ ไม่ว่าจะเลือกสินค้าตัวไหน',
  },
  {
    value: 'sum_plus_addon',
    label: 'ราคาสินค้า + บวกเพิ่ม',
    desc: 'นำราคาปกติของสินค้าที่เลือก บวกเพิ่มราคาเสริม (เช่น +฿40 สำหรับ Affogato / โคน)',
  },
  {
    value: 'normal',
    label: 'ใช้ราคาปกติของสินค้า',
    desc: 'คิดตามราคาขายปกติของสินค้าที่เลือก (ถ้าเลือกหลายชิ้นจะรวมราคาปกติทั้งหมด)',
  },
];

export function describePricingMode(opt: SellingOption): string {
  switch (opt.pricingMode) {
    case 'half_sum':
      return 'หารครึ่งแล้วบวกกัน';
    case 'fixed_price':
      return `ราคาตายตัว ${formatBaht(opt.fixedPrice || 0, 0)}`;
    case 'sum_plus_addon':
      return `ราคาสินค้า + ${formatBaht(opt.addonPrice || 0, 0)}`;
    case 'normal':
    default:
      return 'ราคาปกติของสินค้า';
  }
}

export const SellingOptionsManager: React.FC<Props> = ({ state, onUpdateState }) => {
  const options = useMemo(
    () => [...(state.sellingOptions || [])].sort((a, b) => a.sortOrder - b.sortOrder),
    [state.sellingOptions]
  );

  const categories = useMemo<ProductCategory[]>(
    () => [...(state.categories || [])].sort((a, b) => a.sortOrder - b.sortOrder),
    [state.categories]
  );

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [itemsPerUnit, setItemsPerUnit] = useState<number>(2);
  const [pricingMode, setPricingMode] = useState<SellingOptionPricingMode>('half_sum');
  const [fixedPrice, setFixedPrice] = useState<string>('');
  const [addonPrice, setAddonPrice] = useState<string>('');
  const [scopeMode, setScopeMode] = useState<'all' | 'custom'>('all');
  const [allowedCategoryIds, setAllowedCategoryIds] = useState<string[]>([]);
  const [allowedRecipeIds, setAllowedRecipeIds] = useState<string[]>([]);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setItemsPerUnit(2);
    setPricingMode('half_sum');
    setFixedPrice('');
    setAddonPrice('');
    setScopeMode('all');
    setAllowedCategoryIds([]);
    setAllowedRecipeIds([]);
  };

  const handleStartEdit = (opt: SellingOption) => {
    setEditingId(opt.id);
    setName(opt.name);
    setItemsPerUnit(opt.itemsPerUnit || 1);
    setPricingMode(opt.pricingMode || 'normal');
    setFixedPrice(opt.fixedPrice != null ? String(opt.fixedPrice) : '');
    setAddonPrice(opt.addonPrice != null ? String(opt.addonPrice) : '');
    const hasCustomScope =
      (opt.allowedCategoryIds && opt.allowedCategoryIds.length > 0) ||
      (opt.allowedRecipeIds && opt.allowedRecipeIds.length > 0);
    setScopeMode(hasCustomScope ? 'custom' : 'all');
    setAllowedCategoryIds(opt.allowedCategoryIds || []);
    setAllowedRecipeIds(opt.allowedRecipeIds || []);
  };

  const toggleCategoryId = (catId: string) => {
    setAllowedCategoryIds((prev) =>
      prev.includes(catId) ? prev.filter((id) => id !== catId) : [...prev, catId]
    );
  };

  const toggleRecipeId = (recipeId: string) => {
    setAllowedRecipeIds((prev) =>
      prev.includes(recipeId) ? prev.filter((id) => id !== recipeId) : [...prev, recipeId]
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;

    const cleanItems = Math.max(1, Math.min(10, Math.round(Number(itemsPerUnit) || 1)));
    const parsedFixed = Math.max(0, parseFloat(fixedPrice) || 0);
    const parsedAddon = Math.max(0, parseFloat(addonPrice) || 0);

    const payload: Omit<SellingOption, 'id' | 'sortOrder' | 'createdAt'> = {
      name: trimmed,
      itemsPerUnit: cleanItems,
      pricingMode,
      fixedPrice: pricingMode === 'fixed_price' ? parsedFixed : undefined,
      addonPrice: pricingMode === 'sum_plus_addon' ? parsedAddon : undefined,
      allowedCategoryIds: scopeMode === 'custom' ? allowedCategoryIds : [],
      allowedRecipeIds: scopeMode === 'custom' ? allowedRecipeIds : [],
    };

    if (editingId) {
      onUpdateState((prev) => ({
        ...prev,
        sellingOptions: (prev.sellingOptions || []).map((o) =>
          o.id === editingId ? { ...o, ...payload } : o
        ),
      }));
    } else {
      const newOpt: SellingOption = {
        id: `sopt-${Date.now()}`,
        ...payload,
        sortOrder: options.length,
        createdAt: new Date().toISOString().slice(0, 10),
      };
      onUpdateState((prev) => ({
        ...prev,
        sellingOptions: [...(prev.sellingOptions || []), newOpt],
      }));
    }

    resetForm();
  };

  const handleDelete = (opt: SellingOption) => {
    if (!window.confirm(`ต้องการลบตัวเลือกการขาย "${opt.name}" ใช่หรือไม่?`)) return;
    onUpdateState((prev) => ({
      ...prev,
      sellingOptions: (prev.sellingOptions || [])
        .filter((o) => o.id !== opt.id)
        .map((o, idx) => ({ ...o, sortOrder: idx })),
    }));
    if (editingId === opt.id) resetForm();
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* ซ้าย: ฟอร์มสร้าง / แก้ไข Master ตัวเลือกการขาย */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-6 bg-white rounded-2xl p-5 shadow-sm border border-[#eae3cf] space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-extrabold text-[#0d3a57] flex items-center gap-2">
              <Layers className="w-5 h-5 text-[#118cd1]" />
              {editingId ? 'แก้ไขตัวเลือกการขาย' : 'สร้าง Master ตัวเลือกการขายใหม่'}
            </h3>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="text-xs font-bold text-[#6b8799] hover:text-[#0d3a57] inline-flex items-center gap-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" /> ยกเลิกแก้ไข
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-[#6b8799] mb-1">
                ชื่อตัวเลือกการขาย *
              </label>
              <input
                type="text"
                required
                placeholder="เช่น 1 Scoop (2 รส), 1 Scoop (1 รส), Affogato"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-bold text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-[#6b8799] mb-1">
                จำนวนที่ต้องจิ้ม (รส/ชิ้น) *
              </label>
              <div className="flex items-center gap-1.5">
                {[1, 2, 3].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setItemsPerUnit(n)}
                    className={`flex-1 py-2 rounded-xl text-xs font-black border-2 transition cursor-pointer ${
                      itemsPerUnit === n
                        ? 'bg-[#118cd1] border-[#118cd1] text-white'
                        : 'bg-[#fef9ec]/60 border-[#eae3cf] text-[#0d3a57] hover:border-[#90d4ec]'
                    }`}
                  >
                    {n}
                  </button>
                ))}
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={itemsPerUnit}
                  onChange={(e) => setItemsPerUnit(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  className="w-12 border-2 border-[#eae3cf] rounded-xl px-1.5 py-2 text-xs font-black text-center text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
                />
              </div>
            </div>
          </div>

          {/* วิธีคิดราคา */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-[#6b8799]">
              วิธีคิดราคาสำหรับตัวเลือกนี้ *
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {PRICING_MODE_OPTIONS.map((opt) => {
                const active = pricingMode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setPricingMode(opt.value)}
                    className={`text-left p-3 rounded-xl border-2 transition cursor-pointer ${
                      active
                        ? 'border-[#118cd1] bg-[#118cd1]/5'
                        : 'border-[#eae3cf] bg-[#fef9ec]/40 hover:border-[#90d4ec]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-[#0d3a57]">{opt.label}</span>
                      <span
                        className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                          active
                            ? 'bg-[#118cd1] border-[#118cd1] text-white'
                            : 'border-[#cbd5e1] bg-white'
                        }`}
                      >
                        {active && <Check className="w-2.5 h-2.5" />}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#6b8799] mt-1 leading-snug">{opt.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {pricingMode === 'fixed_price' && (
            <div>
              <label className="block text-xs font-bold text-[#6b8799] mb-1">
                ระบุราคาขายตายตัว (฿) *
              </label>
              <input
                type="number"
                min={0}
                step="any"
                required
                placeholder="เช่น 95"
                value={fixedPrice}
                onChange={(e) => setFixedPrice(e.target.value)}
                className="w-full sm:w-52 border-2 border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-black text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
              />
            </div>
          )}

          {pricingMode === 'sum_plus_addon' && (
            <div>
              <label className="block text-xs font-bold text-[#6b8799] mb-1">
                ราคาที่บวกเพิ่มจากราคาสินค้า (+฿) *
              </label>
              <input
                type="number"
                min={0}
                step="any"
                required
                placeholder="เช่น 40"
                value={addonPrice}
                onChange={(e) => setAddonPrice(e.target.value)}
                className="w-full sm:w-52 border-2 border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-black text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
              />
            </div>
          )}

          {/* สินค้าที่เข้าร่วม */}
          <div className="space-y-2.5 pt-1 border-t border-[#eae3cf]">
            <label className="block text-xs font-bold text-[#6b8799]">
              สินค้าที่เข้าร่วมตัวเลือกการขายนี้
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setScopeMode('all')}
                className={`flex-1 py-2 px-3 rounded-xl text-xs font-extrabold border-2 transition cursor-pointer ${
                  scopeMode === 'all'
                    ? 'border-[#118cd1] bg-[#118cd1]/10 text-[#118cd1]'
                    : 'border-[#eae3cf] bg-[#fef9ec]/40 text-[#6b8799]'
                }`}
              >
                ใช้ได้กับสินค้าทั้งหมด
              </button>
              <button
                type="button"
                onClick={() => setScopeMode('custom')}
                className={`flex-1 py-2 px-3 rounded-xl text-xs font-extrabold border-2 transition cursor-pointer ${
                  scopeMode === 'custom'
                    ? 'border-[#118cd1] bg-[#118cd1]/10 text-[#118cd1]'
                    : 'border-[#eae3cf] bg-[#fef9ec]/40 text-[#6b8799]'
                }`}
              >
                เลือกเฉพาะหมวดหมู่ / รายการสินค้า
              </button>
            </div>

            {scopeMode === 'custom' && (
              <div className="space-y-3 p-3 rounded-xl bg-[#fef9ec]/50 border border-[#eae3cf]">
                {categories.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-extrabold text-[#0d3a57] flex items-center gap-1">
                      <Tag className="w-3.5 h-3.5 text-[#118cd1]" /> เลือกตามหมวดหมู่สินค้า
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {categories.map((cat) => {
                        const checked = allowedCategoryIds.includes(cat.id);
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => toggleCategoryId(cat.id)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-bold border transition cursor-pointer ${
                              checked
                                ? 'bg-[#118cd1] border-[#118cd1] text-white'
                                : 'bg-white border-[#eae3cf] text-[#0d3a57] hover:border-[#90d4ec]'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" />}
                            <span>{cat.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {state.recipes.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-extrabold text-[#0d3a57] flex items-center gap-1">
                      <Package className="w-3.5 h-3.5 text-[#118cd1]" /> หรือเลือกเฉพาะสินค้าเพิ่มเติม
                    </div>
                    <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto pr-1">
                      {state.recipes.map((r) => {
                        const checked = allowedRecipeIds.includes(r.id);
                        return (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => toggleRecipeId(r.id)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                              checked
                                ? 'bg-[#118cd1] border-[#118cd1] text-white'
                                : 'bg-white border-[#eae3cf] text-[#0d3a57] hover:border-[#90d4ec]'
                            }`}
                          >
                            {checked && <Check className="w-3 h-3" />}
                            <span>{r.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-2 bg-[#118cd1] hover:bg-[#0e76b2] text-white font-extrabold py-2.5 px-4 rounded-xl text-xs shadow-sm transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            {editingId ? 'บันทึกการแก้ไขตัวเลือกการขาย' : 'เพิ่ม Master ตัวเลือกการขาย'}
          </button>
        </form>

        {/* ขวา: รายการ Master ตัวเลือกการขายที่สร้างไว้ */}
        <div className="lg:col-span-6 bg-white rounded-2xl p-5 shadow-sm border border-[#eae3cf] space-y-4">
          <div>
            <h3 className="text-base font-extrabold text-[#0d3a57]">
              Master ตัวเลือกการขายทั้งหมด ({options.length})
            </h3>
            <p className="text-xs text-[#6b8799] mt-0.5">
              ถ้าสร้างไว้อย่างน้อย 1 ตัวเลือก หน้า POS จะให้พนักงานจิ้มเลือกตัวเลือกการขายก่อนเลือกสินค้า (ถ้ายังไม่สร้างจะขายเป็นรายชิ้นปกติ)
            </p>
          </div>

          {options.length === 0 ? (
            <div className="rounded-2xl border-2 border-dashed border-[#eae3cf] bg-[#fef9ec]/40 p-8 text-center space-y-1.5">
              <Layers className="w-8 h-8 text-[#6b8799]/50 mx-auto" />
              <div className="text-sm font-extrabold text-[#0d3a57]">
                ยังไม่มี Master ตัวเลือกการขาย
              </div>
              <p className="text-xs text-[#6b8799]">
                ตอนนี้หน้า POS จะขายเป็นรายชิ้นปกติ — สร้างตัวเลือกด้านซ้าย เช่น &ldquo;1 Scoop (2 รส)&rdquo; เพื่อเปิดใช้งานได้เลย
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {options.map((opt) => {
                const hasCustomScope =
                  (opt.allowedCategoryIds && opt.allowedCategoryIds.length > 0) ||
                  (opt.allowedRecipeIds && opt.allowedRecipeIds.length > 0);
                const catNames = (opt.allowedCategoryIds || [])
                  .map((id) => categories.find((c) => c.id === id)?.name)
                  .filter(Boolean);
                const recCount = (opt.allowedRecipeIds || []).length;

                return (
                  <div
                    key={opt.id}
                    className={`p-4 rounded-2xl border-2 transition flex items-start justify-between gap-3 ${
                      editingId === opt.id
                        ? 'border-[#118cd1] bg-[#118cd1]/5'
                        : 'border-[#eae3cf] bg-[#fef9ec]/40'
                    }`}
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="font-extrabold text-sm text-[#0d3a57] flex flex-wrap items-center gap-2">
                        <span>{opt.name}</span>
                        <span className="text-[11px] font-black px-2 py-0.5 rounded-full bg-[#118cd1]/10 text-[#118cd1]">
                          จิ้ม {opt.itemsPerUnit} รายการ/หน่วย
                        </span>
                      </div>
                      <div className="text-xs font-bold text-[#0d3a57]/80">
                        วิธีคิดราคา: <span className="text-[#118cd1]">{describePricingMode(opt)}</span>
                      </div>
                      <div className="text-[11px] text-[#6b8799]">
                        {!hasCustomScope
                          ? 'สินค้าที่เข้าร่วม: สินค้าทั้งหมด'
                          : `สินค้าที่เข้าร่วม: ${[
                              catNames.length > 0 ? `หมวด ${catNames.join(', ')}` : '',
                              recCount > 0 ? `+${recCount} รายการเฉพาะ` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')}`}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleStartEdit(opt)}
                        className="p-2 rounded-xl text-[#118cd1] hover:bg-white transition cursor-pointer"
                        title="แก้ไข"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(opt)}
                        className="p-2 rounded-xl text-rose-500 hover:bg-rose-50 transition cursor-pointer"
                        title="ลบ"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
