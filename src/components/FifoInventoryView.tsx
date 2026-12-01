import React, { useState } from 'react';
import {
  AppDatabaseState,
  Ingredient,
  IngredientLot,
  PackagingItem,
  PackagingLot,
} from '../types';
import { SystemSimulationResult } from '../services/fifoEngine';
import { formatBaht } from '../services/storage';
import {
  Package,
  Scale,
  Plus,
  Trash2,
  Store,
  Calendar,
  Layers,
  ArrowRight,
  CheckCircle2,
  Eye,
  Search,
  X,
  Pencil,
  Check,
} from 'lucide-react';

interface Props {
  state: AppDatabaseState;
  sim: SystemSimulationResult;
  onUpdateState: (updater: (prev: AppDatabaseState) => AppDatabaseState) => void;
  onlyPackaging?: boolean;
}

export const FifoInventoryView: React.FC<Props> = ({
  state,
  sim,
  onUpdateState,
  onlyPackaging = false,
}) => {
  const [subTab, setSubTab] = useState<'packaging' | 'ingredients'>('packaging');
  const effectiveSubTab = onlyPackaging ? 'packaging' : subTab;

  // Sum of raw purchase costs for all ingredient lots
  const totalPurchaseCost = state.ingredientLots.reduce((s, lot) => s + (lot.totalPrice ?? 0), 0);

  const today = new Date().toISOString().slice(0, 10);

  // ฟอร์มเพิ่มล็อตซื้อแพ็กเกจจิ้ง (แก้ว/ช้อน)
  const [pkgItemId, setPkgItemId] = useState<string>(state.packagingItems[0]?.id || '');
  const [pkgDate, setPkgDate] = useState(today);
  const [pkgVendor, setPkgVendor] = useState('');
  const [pkgQty, setPkgQty] = useState('');
  const [pkgTotal, setPkgTotal] = useState('');
  const [pkgNote, setPkgNote] = useState('');

  // ฟอร์มเพิ่มชนิดแพ็กเกจจิ้งใหม่ + ค้นหา + Modal Add/View Slot สำหรับ Consumables
  const [showNewPkgItem, setShowNewPkgItem] = useState(false);
  const [newPkgName, setNewPkgName] = useState('');
  const [newPkgUnit, setNewPkgUnit] = useState('ชิ้น');
  const [newPkgUsage, setNewPkgUsage] = useState('1');
  const [pkgSearch, setPkgSearch] = useState('');
  const [addSlotTargetPkg, setAddSlotTargetPkg] = useState<PackagingItem | null>(null);
  const [viewSlotsTargetPkg, setViewSlotsTargetPkg] = useState<PackagingItem | null>(null);
  const [adjustingLotId, setAdjustingLotId] = useState<string | null>(null);
  const [adjustRemainingInput, setAdjustRemainingInput] = useState<string>('');

  // ฟอร์มเพิ่มล็อตซื้อวัตถุดิบ (กรัม / กก. / ชิ้น)
  const [ingId, setIngId] = useState<string>(state.ingredients[0]?.id || '');
  const [ingDate, setIngDate] = useState(today);
  const [ingVendor, setIngVendor] = useState('');
  const [ingWeightInput, setIngWeightInput] = useState('');
  const [ingWeightUnit, setIngWeightUnit] = useState<'g' | 'kg' | 'pcs'>('g');
  const [ingTotalPrice, setIngTotalPrice] = useState('');
  const [ingNote, setIngNote] = useState('');

  // ฟอร์มเพิ่มรายการวัตถุดิบใหม่
  const [showNewIngModal, setShowNewIngModal] = useState(false);
  const [newIngName, setNewIngName] = useState('');
  const [newIngCat, setNewIngCat] = useState<Ingredient['category']>('flavoring');

  // คำนวณราคาต่อชิ้นของแพ็กเกจจิ้งแบบ Real-time
  const parsedPkgQty = parseFloat(pkgQty) || 0;
  const parsedPkgTotal = parseFloat(pkgTotal) || 0;
  const previewPkgUnitCost = parsedPkgQty > 0 ? parsedPkgTotal / parsedPkgQty : 0;

  // คำนวณราคาต่อกรัมของวัตถุดิบแบบ Real-time
  const parsedIngWeightRaw = parseFloat(ingWeightInput) || 0;
  const parsedIngGrams = ingWeightUnit === 'kg' ? parsedIngWeightRaw * 1000 : parsedIngWeightRaw;
  const parsedIngTotal = parseFloat(ingTotalPrice) || 0;
  const previewCostPerGram = parsedIngGrams > 0 ? parsedIngTotal / parsedIngGrams : 0;

  const handleAddPackagingLot = (e: React.FormEvent) => {
    e.preventDefault();
    const targetItemId = addSlotTargetPkg?.id || pkgItemId;
    if (!targetItemId || parsedPkgQty <= 0 || parsedPkgTotal < 0) return;

    const newLot: PackagingLot = {
      id: 'lot-pkg-' + Date.now(),
      itemId: targetItemId,
      purchaseDate: pkgDate,
      vendor: pkgVendor.trim() || 'ไม่ระบุร้านค้า',
      quantity: parsedPkgQty,
      totalPrice: parsedPkgTotal,
      unitCost: previewPkgUnitCost,
      note: pkgNote.trim() || undefined,
    };

    onUpdateState((prev) => ({
      ...prev,
      packagingLots: [...prev.packagingLots, newLot],
    }));

    setPkgVendor('');
    setPkgQty('');
    setPkgTotal('');
    setPkgNote('');
    setAddSlotTargetPkg(null);
  };

  const handleToggleAutoDeduct = (item: PackagingItem) => {
    const current = item.autoDeductOnSale !== false && item.usagePerCup > 0;
    const next = !current;
    onUpdateState((prev) => ({
      ...prev,
      packagingItems: prev.packagingItems.map((p) =>
        p.id === item.id
          ? {
              ...p,
              autoDeductOnSale: next,
              usagePerCup: next && p.usagePerCup <= 0 ? 1 : p.usagePerCup,
            }
          : p
      ),
    }));
  };

  const handleDeletePackagingItem = (item: PackagingItem) => {
    if (!window.confirm(`ต้องการลบ "${item.name}" และประวัติล็อตทั้งหมดของรายการนี้หรือไม่?`)) return;
    onUpdateState((prev) => ({
      ...prev,
      packagingItems: prev.packagingItems.filter((p) => p.id !== item.id),
      packagingLots: prev.packagingLots.filter((l) => l.itemId !== item.id),
    }));
    if (viewSlotsTargetPkg?.id === item.id) setViewSlotsTargetPkg(null);
    if (addSlotTargetPkg?.id === item.id) setAddSlotTargetPkg(null);
  };

  const handleDeletePackagingLot = (lotId: string) => {
    if (!window.confirm('ต้องการลบล็อตการซื้อนี้หรือไม่?')) return;
    onUpdateState((prev) => ({
      ...prev,
      packagingLots: prev.packagingLots.filter((l) => l.id !== lotId),
    }));
  };

  const handleSaveManualRemaining = (
    lotId: string,
    currentRemaining: number,
    existingManualAdj: number
  ) => {
    const targetRemaining = parseFloat(adjustRemainingInput);
    if (Number.isNaN(targetRemaining) || targetRemaining < 0) return;
    // คำนวณส่วนต่างเพื่ออัปเดต manualAdjustment ให้คงเหลือตรงกับเลขจริงที่กรอก
    const delta = currentRemaining - targetRemaining;
    const nextManualAdj = Math.round((existingManualAdj + delta) * 100) / 100;
    onUpdateState((prev) => ({
      ...prev,
      packagingLots: prev.packagingLots.map((l) =>
        l.id === lotId ? { ...l, manualAdjustment: nextManualAdj } : l
      ),
    }));
    setAdjustingLotId(null);
    setAdjustRemainingInput('');
  };

  const handleAddPackagingItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPkgName.trim()) return;
    const newId = 'pkg-' + Date.now();
    const parsedUsage = parseFloat(newPkgUsage);
    const newItem: PackagingItem = {
      id: newId,
      name: newPkgName.trim(),
      unit: newPkgUnit.trim() || 'ชิ้น',
      usagePerCup: isNaN(parsedUsage) ? 1 : Math.max(0, parsedUsage),
      applyToType: 'all',
    };
    onUpdateState((prev) => ({
      ...prev,
      packagingItems: [...prev.packagingItems, newItem],
    }));
    setPkgItemId(newId);
    setNewPkgName('');
    setShowNewPkgItem(false);
  };

  const handleAddIngredientLot = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ingId || parsedIngGrams <= 0 || parsedIngTotal < 0) return;

    const newLot: IngredientLot = {
      id: 'ilot-' + Date.now(),
      ingredientId: ingId,
      purchaseDate: ingDate,
      vendor: ingVendor.trim() || 'ไม่ระบุร้านค้า',
      weightGrams: parsedIngGrams,
      unit: ingWeightUnit === 'pcs' ? 'pcs' : 'g',
      totalPrice: parsedIngTotal,
      costPerGram: previewCostPerGram,
      note: ingNote.trim() || undefined,
    };

    onUpdateState((prev) => ({
      ...prev,
      ingredientLots: [...prev.ingredientLots, newLot],
    }));

    setIngVendor('');
    setIngWeightInput('');
    setIngTotalPrice('');
    setIngNote('');
  };

  const handleDeleteIngredientLot = (lotId: string) => {
    if (!window.confirm('ต้องการลบล็อตการซื้อวัตถุดิบนี้หรือไม่?')) return;
    onUpdateState((prev) => ({
      ...prev,
      ingredientLots: prev.ingredientLots.filter((l) => l.id !== lotId),
    }));
  };

  const handleAddNewIngredient = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newIngName.trim()) return;
    const newId = 'ing-' + Date.now();
    const item: Ingredient = {
      id: newId,
      name: newIngName.trim(),
      category: newIngCat,
    };
    onUpdateState((prev) => ({
      ...prev,
      ingredients: [...prev.ingredients, item],
    }));
    setIngId(newId);
    setNewIngName('');
    setShowNewIngModal(false);
  };

  return (
    <div className="space-y-6">
      {/* สลับหมวดหมู่: แพ็กเกจจิ้ง/ของใช้เก็บข้ามงาน vs วัตถุดิบการผลิต */}
      {!onlyPackaging && (
        <div className="bg-white rounded-2xl p-4 shadow-sm border border-[#eae3cf] flex flex-wrap items-center justify-between gap-4">
          <div className="flex gap-2 bg-[#fef9ec] p-1.5 rounded-xl border border-[#eae3cf]">
            <button
              onClick={() => setSubTab('packaging')}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-lg font-extrabold text-sm transition cursor-pointer ${
                effectiveSubTab === 'packaging'
                  ? 'bg-[#118cd1] text-white shadow-xs'
                  : 'text-[#6b8799] hover:text-[#0d3a57]'
              }`}
            >
              <Package className="w-4 h-4" />
              1. ของใช้ & แพ็กเกจจิ้งเก็บข้ามงาน (แก้ว / ช้อน / ทิชชู่)
            </button>
            <button
              onClick={() => setSubTab('ingredients')}
              className={`flex items-center gap-2 px-4 py-2.5 rounded-lg font-extrabold text-sm transition cursor-pointer ${
                effectiveSubTab === 'ingredients'
                  ? 'bg-[#118cd1] text-white shadow-xs'
                  : 'text-[#6b8799] hover:text-[#0d3a57]'
              }`}
            >
              <Scale className="w-4 h-4" />
              2. วัตถุดิบการผลิต (บันทึกน้ำหนักกรัม & ราคา/กรัม)
            </button>
          </div>

          <div className="flex items-center gap-4">
            <div className="bg-[#fef9ec] px-3.5 py-1.5 rounded-xl border border-[#eae3cf] text-xs">
              <span className="text-[#6b8799] font-medium">ยอดซื้อวัตถุดิบทั้งหมดที่บันทึก: </span>
              <b className="text-[#0d3a57] font-extrabold text-sm">{formatBaht(totalPurchaseCost)}</b>
            </div>
            <div className="text-xs text-[#6b8799] font-medium hidden md:block">
              💡 ระบบตัดต้นทุนตามสูตรที่ผลิตจริง ไม่ได้เหมาต้นทุนซื้อทั้งหมดเข้าบูธ
            </div>
          </div>
        </div>
      )}

      {effectiveSubTab === 'packaging' ? (
        <div className="bg-white rounded-2xl p-5 shadow-sm border border-[#eae3cf] space-y-5">
          {/* Header + Search + ปุ่มเพิ่มสินค้า Consumables ใหม่ */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-extrabold text-[#0d3a57] flex items-center gap-2">
                <Package className="w-5 h-5 text-[#118cd1]" />
                รายการสินค้า Consumables ทั้งหมด ({state.packagingItems.length})
              </h3>
              <p className="text-xs text-[#6b8799] mt-0.5">
                จัดการสต็อกของใช้ / แพ็กเกจจิ้งแบบ FIFO กด Add Slot เพื่อเพิ่มล็อตซื้อเข้า หรือ View Slot เพื่อดูประวัติล็อต
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:w-56">
                <Search className="w-4 h-4 text-[#6b8799] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="ค้นหาสินค้า Consumables..."
                  value={pkgSearch}
                  onChange={(e) => setPkgSearch(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#eae3cf] bg-[#fef9ec]/60 text-xs font-semibold text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
                />
              </div>
              <button
                type="button"
                onClick={() => setShowNewPkgItem(true)}
                className="shrink-0 inline-flex items-center gap-1.5 bg-[#118cd1] hover:bg-[#0e78b5] text-white font-bold px-4 py-2 rounded-xl text-xs shadow-sm transition cursor-pointer"
              >
                <Plus className="w-4 h-4" /> เพิ่มสินค้า Consumable ใหม่
              </button>
            </div>
          </div>

          {/* การ์ดสินค้า Consumables (รูปแบบเดียวกับหน้าวัตถุดิบ) */}
          {(() => {
            const q = pkgSearch.trim().toLowerCase();
            const filteredPkgItems = state.packagingItems.filter(
              (it) => !q || it.name.toLowerCase().includes(q) || it.unit.toLowerCase().includes(q)
            );
            if (filteredPkgItems.length === 0) {
              return (
                <div className="bg-[#fef9ec]/60 rounded-xl p-8 text-center text-xs text-[#6b8799] border border-dashed border-[#eae3cf]">
                  {state.packagingItems.length === 0
                    ? 'ยังไม่มีรายการสินค้า Consumables — กดปุ่ม "+ เพิ่มสินค้า Consumable ใหม่" ด้านบนเพื่อเริ่มต้น'
                    : 'ไม่พบรายการที่ค้นหา'}
                </div>
              );
            }
            return (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredPkgItems.map((item) => {
                  const lotStates = sim.packagingLotStates[item.id] || [];
                  const totalPurchased = lotStates.reduce((s, l) => s + l.initialQty, 0);
                  const totalUsed = lotStates.reduce((s, l) => s + l.usedQty, 0);
                  const totalRemaining = lotStates.reduce((s, l) => s + l.remainingQty, 0);
                  const activeLot = lotStates.find((l) => l.remainingQty > 0) || lotStates[lotStates.length - 1];

                  return (
                    <div
                      key={item.id}
                      className="rounded-2xl p-4 bg-[#fef9ec]/60 border border-[#eae3cf] flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h4 className="font-extrabold text-sm text-[#0d3a57] truncate">
                              {item.name}
                            </h4>
                            <span className="inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#90d4ec]/30 text-[#0d3a57]">
                              {item.autoDeductOnSale !== false && item.usagePerCup > 0
                                ? `ตัดอัตโนมัติ ${item.usagePerCup} ${item.unit} / 1 ชิ้นที่ขาย`
                                : 'ไม่หักอัตโนมัติ (ปรับยอดเอง)'}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeletePackagingItem(item)}
                            className="p-1.5 rounded-lg text-rose-400 hover:text-rose-600 hover:bg-rose-50 transition cursor-pointer shrink-0"
                            title="ลบรายการนี้"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <label className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white/80 border border-[#eae3cf] text-[11px] font-bold text-[#0d3a57] cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={item.autoDeductOnSale !== false && item.usagePerCup > 0}
                            onChange={() => handleToggleAutoDeduct(item)}
                            className="rounded border-[#cbd5e1] text-[#118cd1] focus:ring-[#118cd1] cursor-pointer"
                          />
                          <span>หักลบจำนวนตามสินค้าที่ขายไป</span>
                        </label>

                        {activeLot ? (
                          <div className="bg-white rounded-xl p-2.5 border border-[#eae3cf]/80 text-[11px] space-y-1">
                            <div className="flex justify-between">
                              <span className="text-[#6b8799]">ราคาต่อหน่วย (ล็อตปัจจุบัน):</span>
                              <b className="text-[#118cd1]">
                                {formatBaht(activeLot.unitCost, 2)} / {item.unit}
                              </b>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-[#6b8799]">คงเหลือพร้อมใช้:</span>
                              <b className="text-emerald-700">
                                {totalRemaining.toLocaleString()} {item.unit}
                              </b>
                            </div>
                            <div className="flex justify-between text-[#6b8799]">
                              <span className="truncate pr-2">แหล่งซื้อ: {activeLot.vendor || '-'}</span>
                              <span className="shrink-0">มี {lotStates.length} ล็อต</span>
                            </div>
                          </div>
                        ) : (
                          <div className="bg-amber-50 rounded-xl p-2.5 border border-amber-200 text-[11px] text-amber-800 font-semibold">
                            ยังไม่มีข้อมูลล็อตราคาซื้อ
                          </div>
                        )}

                        <div className="text-[11px] text-[#6b8799] flex items-center justify-between">
                          <span>
                            ซื้อสะสม <b className="text-[#0d3a57]">{totalPurchased.toLocaleString()}</b> {item.unit}
                          </span>
                          <span>
                            ใช้ไป <b className="text-amber-700">{totalUsed.toLocaleString()}</b> {item.unit}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setAddSlotTargetPkg(item);
                            setPkgItemId(item.id);
                            setPkgDate(today);
                            setPkgVendor('');
                            setPkgQty('');
                            setPkgTotal('');
                            setPkgNote('');
                          }}
                          className="inline-flex items-center justify-center gap-1.5 bg-[#118cd1]/10 hover:bg-[#118cd1] text-[#118cd1] hover:text-white font-black py-2 px-3 rounded-xl text-xs transition cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" /> Add Slot
                        </button>
                        <button
                          type="button"
                          onClick={() => setViewSlotsTargetPkg(item)}
                          className="inline-flex items-center justify-center gap-1.5 bg-white hover:bg-[#fef9ec] text-[#0d3a57] border border-[#eae3cf] font-black py-2 px-3 rounded-xl text-xs transition cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5 text-[#6b8799]" /> View Slot ({lotStates.length})
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </div>
      ) : (
        /* แท็บที่ 2: วัตถุดิบการผลิต (Raw Ingredients) */
        <div className="space-y-6">
          <div className="bg-white rounded-2xl p-5 shadow-sm border border-[#eae3cf]">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-base font-extrabold text-[#0d3a57] flex items-center gap-2">
                  <Scale className="w-5 h-5 text-[#118cd1]" />
                  บันทึกการซื้อวัตถุดิบการผลิต (น้ำหนักกรัม → คำนวณราคาต่อกรัมอัตโนมัติ)
                </h3>
                <p className="text-xs text-[#6b8799]">
                  เมื่อบันทึกน้ำหนักและราคารวม ระบบจะคำนวณ <b>ราคาต่อกรัม (บาท/กรัม)</b> และนำไปอัปเดตต้นทุนต่อชิ้นของทุกสินค้าทันที
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewIngModal(true)}
                className="text-xs font-bold text-[#118cd1] bg-[#90d4ec]/25 hover:bg-[#90d4ec]/40 px-3 py-2 rounded-xl cursor-pointer"
              >
                + เพิ่มชื่อวัตถุดิบใหม่
              </button>
            </div>

            <form
              onSubmit={handleAddIngredientLot}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 bg-[#fef9ec] p-4 rounded-xl border border-[#eae3cf]"
            >
              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">วัตถุดิบ *</label>
                <select
                  value={ingId}
                  onChange={(e) => setIngId(e.target.value)}
                  className="w-full bg-white border border-[#eae3cf] rounded-lg px-3 py-2 text-sm font-bold text-[#0d3a57]"
                >
                  {state.ingredients.map((ing) => (
                    <option key={ing.id} value={ing.id}>
                      {ing.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">วันที่ซื้อ *</label>
                <input
                  type="date"
                  value={ingDate}
                  onChange={(e) => setIngDate(e.target.value)}
                  className="w-full bg-white border border-[#eae3cf] rounded-lg px-3 py-2 text-sm font-semibold text-[#0d3a57]"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">
                  ร้านค้า / Vendor *
                </label>
                <input
                  type="text"
                  placeholder="เช่น Makro, ProBake, Importer"
                  value={ingVendor}
                  onChange={(e) => setIngVendor(e.target.value)}
                  className="w-full bg-white border border-[#eae3cf] rounded-lg px-3 py-2 text-sm font-semibold text-[#0d3a57]"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">
                  จำนวนที่ซื้อ *
                </label>
                <div className="flex">
                  <input
                    type="number"
                    step="any"
                    placeholder={
                      ingWeightUnit === 'g'
                        ? 'เช่น 1000'
                        : ingWeightUnit === 'kg'
                          ? 'เช่น 1.5'
                          : 'เช่น 10'
                    }
                    value={ingWeightInput}
                    onChange={(e) => setIngWeightInput(e.target.value)}
                    className="w-full bg-white border border-[#eae3cf] rounded-l-lg px-3 py-2 text-sm font-bold text-[#0d3a57]"
                    required
                  />
                  <select
                    value={ingWeightUnit}
                    onChange={(e) => setIngWeightUnit(e.target.value as 'g' | 'kg' | 'pcs')}
                    className="bg-[#90d4ec]/30 border border-l-0 border-[#eae3cf] rounded-r-lg px-2 text-xs font-extrabold text-[#0d3a57]"
                  >
                    <option value="g">กรัม (g)</option>
                    <option value="kg">กก. (kg)</option>
                    <option value="pcs">ชิ้น</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">
                  ราคารวมที่ซื้อ (บาท) *
                </label>
                <input
                  type="number"
                  step="any"
                  placeholder="เช่น 450"
                  value={ingTotalPrice}
                  onChange={(e) => setIngTotalPrice(e.target.value)}
                  className="w-full bg-white border border-[#eae3cf] rounded-lg px-3 py-2 text-sm font-bold text-[#0d3a57]"
                  required
                />
              </div>

              <div className="flex flex-col justify-between">
                <div className="text-xs text-[#6b8799]">
                  {ingWeightUnit === 'pcs' ? 'ราคาต่อชิ้น:' : 'ราคาต่อกรัม:'}{' '}
                  <b className="text-[#118cd1] text-sm">
                    {formatBaht(previewCostPerGram, 4)}/
                    {ingWeightUnit === 'pcs' ? 'ชิ้น' : 'กรัม'}
                  </b>
                </div>
                <button
                  type="submit"
                  className="w-full bg-[#118cd1] hover:bg-[#0e78b5] text-white font-bold py-2 px-4 rounded-lg text-sm transition cursor-pointer mt-1"
                >
                  + บันทึกล็อตวัตถุดิบ
                </button>
              </div>
            </form>
          </div>

          {/* ตารางแสดงวัตถุดิบและล็อตการซื้อทั้งหมด */}
          <div className="bg-white rounded-2xl p-5 shadow-sm border border-[#eae3cf] space-y-4">
            <h3 className="font-extrabold text-[#0d3a57] flex items-center gap-2">
              <Layers className="w-5 h-5 text-[#118cd1]" />
              รายการวัตถุดิบทั้งหมดและราคาต่อหน่วย (กรัม / ชิ้น)
            </h3>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b-2 border-[#eae3cf] text-xs text-[#6b8799] uppercase">
                    <th className="py-2.5 px-3">วัตถุดิบ</th>
                    <th className="py-2.5 px-3">วันที่ซื้อ (Lot)</th>
                    <th className="py-2.5 px-3">ร้านค้า / Vendor</th>
                    <th className="py-2.5 px-3 text-right">จำนวนที่ซื้อ</th>
                    <th className="py-2.5 px-3 text-right">ราคารวม (บาท)</th>
                    <th className="py-2.5 px-3 text-right">ราคาต่อหน่วย</th>
                    <th className="py-2.5 px-3 text-right">ใช้ไปในบูธ</th>
                    <th className="py-2.5 px-3 text-right">คงเหลือ</th>
                    <th className="py-2.5 px-3 text-center">จัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eae3cf]">
                  {state.ingredients.map((ing) => {
                    const lots = sim.ingredientLotStates[ing.id] || [];
                    if (lots.length === 0) {
                      return (
                        <tr key={ing.id} className="hover:bg-[#fef9ec]/50">
                          <td className="py-2.5 px-3 font-extrabold text-[#0d3a57]">{ing.name}</td>
                          <td colSpan={8} className="py-2.5 px-3 text-xs text-[#6b8799]">
                            ยังไม่มีประวัติการซื้อวัตถุดิบนี้
                          </td>
                        </tr>
                      );
                    }
                    return lots.map((lot, idx) => {
                      const rawLot = state.ingredientLots.find((l) => l.id === lot.lotId);
                      const unitLabel = rawLot?.unit === 'pcs' ? 'ชิ้น' : 'g';
                      return (
                        <tr key={lot.lotId} className="hover:bg-[#fef9ec]/60">
                          <td className="py-2.5 px-3 font-extrabold text-[#0d3a57]">
                            {idx === 0 ? (
                              ing.name
                            ) : (
                              <span className="text-[#6b8799] pl-3">↳ ล็อตถัดไป</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-xs font-semibold">{lot.purchaseDate}</td>
                          <td className="py-2.5 px-3 font-semibold">{lot.vendor}</td>
                          <td className="py-2.5 px-3 text-right font-semibold">
                            {lot.initialQty.toLocaleString(undefined, { maximumFractionDigits: 1 })}{' '}
                            {unitLabel}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold">
                            {formatBaht(lot.totalPrice)}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <span className="px-2.5 py-0.5 rounded-lg bg-[#90d4ec]/30 text-[#0d3a57] font-extrabold">
                              {formatBaht(lot.unitCost, 4)} / {unitLabel}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right text-amber-700 font-semibold">
                            {lot.usedQty.toLocaleString(undefined, { maximumFractionDigits: 1 })}{' '}
                            {unitLabel}
                          </td>
                          <td className="py-2.5 px-3 text-right font-extrabold text-emerald-700">
                            {lot.remainingQty.toLocaleString(undefined, {
                              maximumFractionDigits: 1,
                            })}{' '}
                            {unitLabel}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <button
                              onClick={() => handleDeleteIngredientLot(lot.lotId)}
                              className="text-rose-500 hover:bg-rose-50 p-1 rounded"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    });
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Modal เพิ่มประเภทแพ็กเกจจิ้งใหม่ */}
      {showNewPkgItem && (
        <div className="fixed inset-0 bg-[#0d3a57]/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-[#eae3cf]">
            <h3 className="text-lg font-extrabold text-[#0d3a57]">เพิ่มประเภทของใช้ / แพ็กเกจจิ้ง</h3>
            <form onSubmit={handleAddPackagingItem} className="space-y-3.5 mt-4">
              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">ชื่อของใช้ *</label>
                <input
                  type="text"
                  placeholder="เช่น กล่อง, ถุง, แก้ว, สติกเกอร์"
                  value={newPkgName}
                  onChange={(e) => setNewPkgName(e.target.value)}
                  className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-semibold"
                  required
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#6b8799] mb-1">หน่วยนับ</label>
                  <input
                    type="text"
                    placeholder="เช่น ใบ, ชิ้น, คัน"
                    value={newPkgUnit}
                    onChange={(e) => setNewPkgUnit(e.target.value)}
                    className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#6b8799] mb-1">
                    จำนวนที่ใช้ต่อ 1 ชิ้นที่ขาย
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={newPkgUsage}
                    onChange={(e) => setNewPkgUsage(e.target.value)}
                    className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-semibold"
                  />
                  <p className="text-[11px] text-[#6b8799] mt-1">
                    * ใส่ 0 ได้ หากไม่ได้ตัดตามจำนวนที่ขายอัตโนมัติ (เช่น ของแถม/ถุงหิ้ว ที่กรอกจำนวนใช้จริงตามบูธ)
                  </p>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setShowNewPkgItem(false)}
                  className="px-4 py-2 rounded-xl font-bold text-sm text-[#6b8799]"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl font-bold text-sm bg-[#118cd1] text-white"
                >
                  บันทึก
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Add Slot สำหรับ Consumables */}
      {addSlotTargetPkg && (
        <div className="fixed inset-0 bg-[#0d3a57]/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-[#eae3cf]">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-lg font-extrabold text-[#0d3a57]">
                  Add Slot — {addSlotTargetPkg.name}
                </h3>
                <p className="text-xs text-[#6b8799] mt-0.5">
                  บันทึกล็อตซื้อเข้าใหม่ (คำนวณราคา/{addSlotTargetPkg.unit} อัตโนมัติ)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddSlotTargetPkg(null)}
                className="p-1.5 rounded-lg text-[#6b8799] hover:bg-[#fef9ec] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleAddPackagingLot} className="space-y-3.5 mt-4">
              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">วันที่ซื้อ *</label>
                <input
                  type="date"
                  value={pkgDate}
                  onChange={(e) => setPkgDate(e.target.value)}
                  className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-semibold text-[#0d3a57]"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">
                  ชื่อร้านค้า / Vendor *
                </label>
                <input
                  type="text"
                  placeholder="เช่น ร้าน A, Shopee, Makro"
                  value={pkgVendor}
                  onChange={(e) => setPkgVendor(e.target.value)}
                  className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-semibold text-[#0d3a57]"
                  required
                  autoFocus
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#6b8799] mb-1">
                    จำนวนที่ซื้อ ({addSlotTargetPkg.unit}) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    min={0.01}
                    placeholder="เช่น 100"
                    value={pkgQty}
                    onChange={(e) => setPkgQty(e.target.value)}
                    className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-bold text-[#0d3a57]"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#6b8799] mb-1">
                    ราคารวมที่ซื้อ (บาท) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    min={0}
                    placeholder="เช่น 250"
                    value={pkgTotal}
                    onChange={(e) => setPkgTotal(e.target.value)}
                    className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-bold text-[#0d3a57]"
                    required
                  />
                </div>
              </div>
              <div className="bg-[#fef9ec] rounded-xl px-3 py-2 border border-[#eae3cf] text-xs flex justify-between items-center">
                <span className="text-[#6b8799] font-semibold">ราคาต่อ{addSlotTargetPkg.unit}:</span>
                <b className="text-[#118cd1] text-sm">
                  {formatBaht(previewPkgUnitCost, 2)} / {addSlotTargetPkg.unit}
                </b>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddSlotTargetPkg(null)}
                  className="px-4 py-2 rounded-xl font-bold text-sm text-[#6b8799] cursor-pointer"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl font-bold text-sm bg-[#118cd1] hover:bg-[#0e78b5] text-white cursor-pointer"
                >
                  + บันทึกล็อต
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal View Slot Data Table สำหรับ Consumables */}
      {viewSlotsTargetPkg && (() => {
        const lots = sim.packagingLotStates[viewSlotsTargetPkg.id] || [];
        return (
          <div className="fixed inset-0 bg-[#0d3a57]/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl max-w-3xl w-full p-6 shadow-xl border border-[#eae3cf] space-y-4 max-h-[90vh] flex flex-col">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-lg font-extrabold text-[#0d3a57]">
                    View Slot — {viewSlotsTargetPkg.name}
                  </h3>
                  <p className="text-xs text-[#6b8799] mt-0.5">
                    ประวัติล็อตซื้อเข้าและสถานะคงเหลือ FIFO ทั้งหมด ({lots.length} ล็อต)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setViewSlotsTargetPkg(null)}
                  className="p-1.5 rounded-lg text-[#6b8799] hover:bg-[#fef9ec] cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="overflow-auto flex-1 border border-[#eae3cf] rounded-xl">
                {lots.length === 0 ? (
                  <div className="p-8 text-center text-xs text-[#6b8799]">
                    ยังไม่มีล็อตการซื้อสำหรับ {viewSlotsTargetPkg.name}
                  </div>
                ) : (
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[#fef9ec] text-[#6b8799] font-extrabold border-b border-[#eae3cf] sticky top-0">
                      <tr>
                        <th className="py-2.5 px-3">Lot</th>
                        <th className="py-2.5 px-3">วันที่ซื้อ</th>
                        <th className="py-2.5 px-3">Vendor</th>
                        <th className="py-2.5 px-3 text-right">ซื้อมา</th>
                        <th className="py-2.5 px-3 text-right">ราคารวม</th>
                        <th className="py-2.5 px-3 text-right">ราคา/{viewSlotsTargetPkg.unit}</th>
                        <th className="py-2.5 px-3 text-right">ใช้ไป</th>
                        <th className="py-2.5 px-3 text-right">คงเหลือ</th>
                        <th className="py-2.5 px-3 text-center">จัดการ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#eae3cf]">
                      {lots.map((lot, idx) => {
                        const rawLot = state.packagingLots.find((l) => l.id === lot.lotId);
                        const existingAdj = Number(rawLot?.manualAdjustment) || 0;
                        const isAdjusting = adjustingLotId === lot.lotId;
                        return (
                          <tr key={lot.lotId} className="hover:bg-[#fef9ec]/40">
                            <td className="py-2.5 px-3 font-extrabold text-[#0d3a57]">#{idx + 1}</td>
                            <td className="py-2.5 px-3 text-[#6b8799]">{lot.purchaseDate}</td>
                            <td className="py-2.5 px-3 font-bold text-[#0d3a57]">{lot.vendor}</td>
                            <td className="py-2.5 px-3 text-right font-semibold">
                              {lot.initialQty.toLocaleString()} {viewSlotsTargetPkg.unit}
                            </td>
                            <td className="py-2.5 px-3 text-right font-semibold">
                              {formatBaht(lot.totalPrice)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-extrabold text-[#118cd1]">
                              {formatBaht(lot.unitCost, 2)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-bold text-amber-700">
                              {lot.usedQty.toLocaleString()}
                              {existingAdj !== 0 && (
                                <span
                                  className="block text-[10px] font-semibold text-[#6b8799]"
                                  title="ปรับยอดแบบ Manual"
                                >
                                  (ปรับ {existingAdj > 0 ? `+${existingAdj}` : existingAdj})
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-extrabold text-emerald-700">
                              {isAdjusting ? (
                                <div className="inline-flex items-center gap-1 justify-end">
                                  <input
                                    type="number"
                                    min={0}
                                    step="any"
                                    autoFocus
                                    value={adjustRemainingInput}
                                    onChange={(e) => setAdjustRemainingInput(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        handleSaveManualRemaining(
                                          lot.lotId,
                                          lot.remainingQty,
                                          existingAdj
                                        );
                                      }
                                      if (e.key === 'Escape') {
                                        setAdjustingLotId(null);
                                        setAdjustRemainingInput('');
                                      }
                                    }}
                                    className="w-20 px-2 py-1 rounded-lg border-2 border-[#118cd1] bg-white text-right text-xs font-black text-[#0d3a57] focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleSaveManualRemaining(
                                        lot.lotId,
                                        lot.remainingQty,
                                        existingAdj
                                      )
                                    }
                                    className="p-1 rounded-lg bg-[#118cd1] text-white hover:bg-[#0e78b5] cursor-pointer"
                                    title="บันทึกยอดคงเหลือจริง"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setAdjustingLotId(null);
                                      setAdjustRemainingInput('');
                                    }}
                                    className="p-1 rounded-lg bg-slate-100 text-[#6b8799] hover:bg-slate-200 cursor-pointer"
                                    title="ยกเลิก"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ) : (
                                lot.remainingQty.toLocaleString()
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAdjustingLotId(lot.lotId);
                                    setAdjustRemainingInput(String(lot.remainingQty));
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#118cd1]/10 hover:bg-[#118cd1] text-[#118cd1] hover:text-white text-[11px] font-bold transition cursor-pointer"
                                  title="ปรับยอดคงเหลือแบบ Manual"
                                >
                                  <Pencil className="w-3 h-3" /> ปรับยอด
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeletePackagingLot(lot.lotId)}
                                  className="p-1 rounded-lg text-rose-500 hover:bg-rose-50 cursor-pointer"
                                  title="ลบล็อตนี้"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal เพิ่มชื่อวัตถุดิบใหม่ */}
      {showNewIngModal && (
        <div className="fixed inset-0 bg-[#0d3a57]/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl border border-[#eae3cf]">
            <h3 className="text-lg font-extrabold text-[#0d3a57]">เพิ่มรายการวัตถุดิบใหม่</h3>
            <form onSubmit={handleAddNewIngredient} className="space-y-3.5 mt-4">
              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">ชื่อวัตถุดิบ *</label>
                <input
                  type="text"
                  placeholder="เช่น สตรอว์เบอร์รีเพียวเร่, ครีมชีส"
                  value={newIngName}
                  onChange={(e) => setNewIngName(e.target.value)}
                  className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-semibold"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-[#6b8799] mb-1">หมวดวัตถุดิบ</label>
                <select
                  value={newIngCat}
                  onChange={(e) => setNewIngCat(e.target.value as Ingredient['category'])}
                  className="w-full border-2 border-[#eae3cf] rounded-xl px-3 py-2 text-sm font-semibold"
                >
                  <option value="dairy">วัตถุดิบสด / แช่เย็น</option>
                  <option value="base">เบส / วัตถุดิบแห้ง / ส่วนผสม</option>
                  <option value="flavoring">วัตถุดิบหลัก</option>
                  <option value="topping">ส่วนเสริม / ตกแต่ง (Topping)</option>
                  <option value="beverage">เครื่องดื่ม / อื่นๆ (Beverage)</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setShowNewIngModal(false)}
                  className="px-4 py-2 rounded-xl font-bold text-sm text-[#6b8799]"
                >
                  ยกเลิก
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl font-bold text-sm bg-[#118cd1] text-white"
                >
                  เพิ่มวัตถุดิบ
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

