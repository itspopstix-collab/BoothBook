import {
  AppDatabaseState,
  ReportAggregation,
  ReportChartType,
  ReportDatasetType,
} from '../types';
import { runFifoSimulation } from './fifoEngine';

export interface ReportFieldDef {
  id: string;
  label: string;
  kind: 'dimension' | 'metric';
  format?: 'currency' | 'number' | 'percent' | 'text';
  defaultAgg?: ReportAggregation;
}

export interface ReportDatasetMeta {
  id: ReportDatasetType;
  label: string;
  shortDesc: string;
  fields: ReportFieldDef[];
}

export interface ReportTemplatePreset {
  id: string;
  name: string;
  dataset: ReportDatasetType;
  groupByField: string;
  metricFields: { field: string; agg: ReportAggregation }[];
  chartType: ReportChartType;
}

const EXPENSE_CAT_LABELS: Record<string, string> = {
  venue: 'ค่าเช่าสถานที่/บูธ',
  ice_power: 'ค่าน้ำแข็ง/ค่าไฟ',
  transport: 'ค่าเดินทาง/ขนส่ง',
  labor: 'ค่าแรงพนักงาน',
  marketing: 'ค่าการตลาด/โปรโมต',
  other: 'ค่าใช้จ่ายอื่นๆ',
};

export const REPORT_DATASETS: ReportDatasetMeta[] = [
  {
    id: 'pos_sales',
    label: 'รายการขาย POS',
    shortDesc: 'ยอดขาย ส่วนลด สินค้า ช่วงเวลา ช่องทางจ่าย โปรโมชั่น',
    fields: [
      { id: 'eventName', label: 'บูธ / Event', kind: 'dimension', format: 'text' },
      { id: 'date', label: 'วันที่ขาย', kind: 'dimension', format: 'text' },
      { id: 'hour', label: 'ชั่วโมงที่ขาย', kind: 'dimension', format: 'text' },
      { id: 'item', label: 'ชื่อสินค้า', kind: 'dimension', format: 'text' },
      { id: 'category', label: 'หมวดหมู่สินค้า', kind: 'dimension', format: 'text' },
      { id: 'payment', label: 'ช่องทางชำระเงิน', kind: 'dimension', format: 'text' },
      { id: 'promotion', label: 'โปรโมชั่น', kind: 'dimension', format: 'text' },
      { id: 'saleType', label: 'รูปแบบการขาย', kind: 'dimension', format: 'text' },
      { id: 'amount', label: 'ยอดขายสุทธิ (฿)', kind: 'metric', format: 'currency', defaultAgg: 'sum' },
      { id: 'grossAmount', label: 'ยอดขายก่อนลด (฿)', kind: 'metric', format: 'currency', defaultAgg: 'sum' },
      { id: 'discountAmount', label: 'ส่วนลด (฿)', kind: 'metric', format: 'currency', defaultAgg: 'sum' },
      { id: 'qty', label: 'จำนวนชิ้น', kind: 'metric', format: 'number', defaultAgg: 'sum' },
      { id: 'orders', label: 'จำนวนบิล (Order)', kind: 'metric', format: 'number', defaultAgg: 'count' },
    ],
  },
  {
    id: 'events_pnl',
    label: 'กำไร-ขาดทุนรายบูธ (P&L)',
    shortDesc: 'เปรียบเทียบยอดขาย ต้นทุน กำไร และ Margin แต่ละบูธ',
    fields: [
      { id: 'eventName', label: 'ชื่อบูธ / Event', kind: 'dimension', format: 'text' },
      { id: 'location', label: 'สถานที่', kind: 'dimension', format: 'text' },
      { id: 'startDate', label: 'วันที่เริ่มงาน', kind: 'dimension', format: 'text' },
      { id: 'status', label: 'สถานะบูธ', kind: 'dimension', format: 'text' },
      { id: 'netRevenue', label: 'ยอดขายสุทธิ (฿)', kind: 'metric', format: 'currency', defaultAgg: 'sum' },
      { id: 'totalDiscount', label: 'ส่วนลดรวม (฿)', kind: 'metric', format: 'currency', defaultAgg: 'sum' },
      { id: 'ingredientCost', label: 'ต้นทุนวัตถุดิบ (฿)', kind: 'metric', format: 'currency', defaultAgg: 'sum' },
      { id: 'packagingCost', label: 'ต้นทุนแพ็กเกจ (฿)', kind: 'metric', format: 'currency', defaultAgg: 'sum' },
      { id: 'expensesCost', label: 'ค่าใช้จ่ายบูธ (฿)', kind: 'metric', format: 'currency', defaultAgg: 'sum' },
      { id: 'totalCost', label: 'ต้นทุนรวมทั้งหมด (฿)', kind: 'metric', format: 'currency', defaultAgg: 'sum' },
      { id: 'netProfit', label: 'กำไรสุทธิ (฿)', kind: 'metric', format: 'currency', defaultAgg: 'sum' },
      { id: 'marginPercent', label: 'อัตรากำไร Margin (%)', kind: 'metric', format: 'percent', defaultAgg: 'avg' },
      { id: 'cupsSold', label: 'จำนวนชิ้นที่ขาย', kind: 'metric', format: 'number', defaultAgg: 'sum' },
    ],
  },
  {
    id: 'expenses',
    label: 'ค่าใช้จ่ายบูธ',
    shortDesc: 'ค่าเช่า น้ำแข็ง เดินทาง ค่าแรง แยกตามบูธ/หมวด',
    fields: [
      { id: 'eventName', label: 'บูธ / Event', kind: 'dimension', format: 'text' },
      { id: 'expenseCategory', label: 'หมวดค่าใช้จ่าย', kind: 'dimension', format: 'text' },
      { id: 'title', label: 'รายการค่าใช้จ่าย', kind: 'dimension', format: 'text' },
      { id: 'vendor', label: 'ผู้ขาย / เจ้าหนี้', kind: 'dimension', format: 'text' },
      { id: 'date', label: 'วันที่จ่าย', kind: 'dimension', format: 'text' },
      { id: 'amount', label: 'ยอดจ่าย (฿)', kind: 'metric', format: 'currency', defaultAgg: 'sum' },
      { id: 'count', label: 'จำนวนรายการ', kind: 'metric', format: 'number', defaultAgg: 'sum' },
    ],
  },
  {
    id: 'inventory',
    label: 'คลังวัตถุดิบ & แพ็กเกจ',
    shortDesc: 'จำนวนคงเหลือ ใช้ไป และมูลค่าสต็อก',
    fields: [
      { id: 'itemName', label: 'ชื่อรายการ', kind: 'dimension', format: 'text' },
      { id: 'stockType', label: 'ประเภทคลัง', kind: 'dimension', format: 'text' },
      { id: 'category', label: 'หมวดหมู่', kind: 'dimension', format: 'text' },
      { id: 'remainingQty', label: 'คงเหลือ (กรัม/ชิ้น)', kind: 'metric', format: 'number', defaultAgg: 'sum' },
      { id: 'usedQty', label: 'ใช้ไปแล้ว (กรัม/ชิ้น)', kind: 'metric', format: 'number', defaultAgg: 'sum' },
      { id: 'purchasedQty', label: 'ซื้อสะสม (กรัม/ชิ้น)', kind: 'metric', format: 'number', defaultAgg: 'sum' },
      { id: 'remainingValue', label: 'มูลค่าคงเหลือ (฿)', kind: 'metric', format: 'currency', defaultAgg: 'sum' },
    ],
  },
];

export const REPORT_TEMPLATES: ReportTemplatePreset[] = [
  {
    id: 'tpl-top-items',
    name: 'ยอดขายแยกตามสินค้า',
    dataset: 'pos_sales',
    groupByField: 'item',
    metricFields: [
      { field: 'amount', agg: 'sum' },
      { field: 'qty', agg: 'sum' },
    ],
    chartType: 'bar',
  },
  {
    id: 'tpl-booth-pnl',
    name: 'เทียบยอดขาย & กำไรรายบูธ',
    dataset: 'events_pnl',
    groupByField: 'eventName',
    metricFields: [
      { field: 'netRevenue', agg: 'sum' },
      { field: 'totalCost', agg: 'sum' },
      { field: 'netProfit', agg: 'sum' },
    ],
    chartType: 'bar',
  },
  {
    id: 'tpl-payment-mix',
    name: 'ยอดขายแยกช่องทางชำระเงิน',
    dataset: 'pos_sales',
    groupByField: 'payment',
    metricFields: [
      { field: 'amount', agg: 'sum' },
      { field: 'qty', agg: 'sum' },
    ],
    chartType: 'bar',
  },
  {
    id: 'tpl-hourly-peak',
    name: 'ช่วงเวลาขายดีรายชั่วโมง',
    dataset: 'pos_sales',
    groupByField: 'hour',
    metricFields: [
      { field: 'amount', agg: 'sum' },
      { field: 'qty', agg: 'sum' },
    ],
    chartType: 'line',
  },
  {
    id: 'tpl-promo-impact',
    name: 'สรุปการใช้โปรโมชั่นและส่วนลด',
    dataset: 'pos_sales',
    groupByField: 'promotion',
    metricFields: [
      { field: 'discountAmount', agg: 'sum' },
      { field: 'amount', agg: 'sum' },
      { field: 'qty', agg: 'sum' },
    ],
    chartType: 'bar',
  },
  {
    id: 'tpl-expenses-cat',
    name: 'ค่าใช้จ่ายแยกตามหมวดหมู่',
    dataset: 'expenses',
    groupByField: 'expenseCategory',
    metricFields: [
      { field: 'amount', agg: 'sum' },
      { field: 'count', agg: 'sum' },
    ],
    chartType: 'bar',
  },
];

export function getDatasetMeta(dataset: ReportDatasetType): ReportDatasetMeta {
  return REPORT_DATASETS.find((d) => d.id === dataset) || REPORT_DATASETS[0];
}

export interface ReportFilterOptions {
  eventId?: string;
  dateFrom?: string;
  dateTo?: string;
  payment?: string;
}

export interface ReportResultRow {
  groupKey: string;
  rowCount: number;
  values: Record<string, number>;
}

export interface ReportRunResult {
  rows: ReportResultRow[];
  totals: Record<string, number>;
  rawRecordCount: number;
}

type RawRecord = Record<string, string | number>;

function buildRawRecords(
  state: AppDatabaseState,
  dataset: ReportDatasetType,
  filters: ReportFilterOptions
): RawRecord[] {
  const { eventId, dateFrom, dateTo, payment } = filters;

  if (dataset === 'pos_sales') {
    const out: RawRecord[] = [];
    for (const ev of state.events || []) {
      if (eventId && ev.id !== eventId) continue;
      for (const s of ev.posSales || []) {
        const date = s.date || '';
        if (dateFrom && date && date < dateFrom) continue;
        if (dateTo && date && date > dateTo) continue;
        const pay = (s.payment || 'QR').trim();
        if (payment && pay.toLowerCase() !== payment.toLowerCase()) continue;

        const hourNum = (s.time || '00:00').slice(0, 2);
        const itemLabel =
          s.flavorsPerCup === 2 && s.flavor2
            ? `${s.flavor1} + ${s.flavor2}`
            : s.flavor1 || 'ไม่ระบุสินค้า';
        const amount = Number(s.amount) || 0;
        const discount = Number(s.discountAmount) || 0;

        out.push({
          eventName: ev.name || 'ไม่ระบุบูธ',
          date: date || '-',
          hour: `${hourNum}:00`,
          item: itemLabel,
          category: (s.category1 || '').trim() || 'ไม่มีหมวดหมู่',
          payment: pay,
          promotion: (s.promotion || '').trim() || 'ไม่ใช้โปรโมชั่น',
          saleType: (s.type || 'ปกติ').trim(),
          orderId: s.orderId || s.id || '',
          amount,
          grossAmount: amount + discount,
          discountAmount: discount,
          qty: 1,
          orders: 1,
        });
      }
    }
    return out;
  }

  if (dataset === 'events_pnl') {
    const sim = runFifoSimulation(state);
    const out: RawRecord[] = [];
    for (const ev of state.events || []) {
      if (eventId && ev.id !== eventId) continue;
      if (dateFrom && ev.startDate && ev.startDate < dateFrom) continue;
      if (dateTo && ev.startDate && ev.startDate > dateTo) continue;

      const pnl = sim.eventResults[ev.id];
      if (!pnl) continue;

      out.push({
        eventName: ev.name || 'ไม่ระบุบูธ',
        location: ev.location || '-',
        startDate: ev.startDate || '-',
        status: ev.isLocked ? 'ปิดจ๊อบ (ล็อกแล้ว)' : 'เปิดอยู่',
        netRevenue: pnl.netRevenue,
        totalDiscount: pnl.totalDiscount,
        ingredientCost: pnl.totalIngredientCost,
        packagingCost: pnl.totalPackagingCost,
        expensesCost: pnl.totalFixedExpenses,
        totalCost: pnl.totalAllCosts,
        netProfit: pnl.netProfit,
        marginPercent: Math.round((pnl.profitMarginPct || 0) * 10) / 10,
        cupsSold: pnl.totalCupsSold,
      });
    }
    return out;
  }

  if (dataset === 'expenses') {
    const out: RawRecord[] = [];
    for (const ev of state.events || []) {
      if (eventId && ev.id !== eventId) continue;
      for (const exp of ev.expenses || []) {
        const date = exp.date || ev.startDate || '';
        if (dateFrom && date && date < dateFrom) continue;
        if (dateTo && date && date > dateTo) continue;

        out.push({
          eventName: ev.name || 'ไม่ระบุบูธ',
          expenseCategory: EXPENSE_CAT_LABELS[exp.category] || exp.category || 'อื่นๆ',
          title: exp.title || '-',
          vendor: (exp.vendor || '').trim() || 'ไม่ระบุผู้ขาย',
          date: date || '-',
          amount: Number(exp.amount) || 0,
          count: 1,
        });
      }
    }
    return out;
  }

  // inventory
  const sim = runFifoSimulation(state);
  const out: RawRecord[] = [];
  for (const ing of state.ingredients || []) {
    const lots = sim.ingredientLotStates[ing.id] || [];
    const remainingQty = lots.reduce((s, l) => s + l.remainingQty, 0);
    const usedQty = lots.reduce((s, l) => s + l.usedQty, 0);
    const purchasedQty = lots.reduce((s, l) => s + l.initialQty, 0);
    const remainingValue = lots.reduce((s, l) => s + l.remainingQty * l.unitCost, 0);
    out.push({
      itemName: ing.name,
      stockType: 'วัตถุดิบ',
      category: ing.category || 'ทั่วไป',
      remainingQty: Math.round(remainingQty * 100) / 100,
      usedQty: Math.round(usedQty * 100) / 100,
      purchasedQty: Math.round(purchasedQty * 100) / 100,
      remainingValue: Math.round(remainingValue * 100) / 100,
    });
  }
  for (const pkg of state.packagingItems || []) {
    const lots = sim.packagingLotStates[pkg.id] || [];
    const remainingQty = lots.reduce((s, l) => s + l.remainingQty, 0);
    const usedQty = lots.reduce((s, l) => s + l.usedQty, 0);
    const purchasedQty = lots.reduce((s, l) => s + l.initialQty, 0);
    const remainingValue = lots.reduce((s, l) => s + l.remainingQty * l.unitCost, 0);
    out.push({
      itemName: pkg.name,
      stockType: 'Consumables / แพ็กเกจ',
      category: pkg.unit || 'ชิ้น',
      remainingQty: Math.round(remainingQty * 100) / 100,
      usedQty: Math.round(usedQty * 100) / 100,
      purchasedQty: Math.round(purchasedQty * 100) / 100,
      remainingValue: Math.round(remainingValue * 100) / 100,
    });
  }
  return out;
}

function aggregateValues(
  records: RawRecord[],
  field: string,
  agg: ReportAggregation
): number {
  if (records.length === 0) return 0;
  if (field === 'orders') {
    const uniqueOrders = new Set(records.map((r) => String(r.orderId || '')).filter(Boolean));
    return uniqueOrders.size || records.length;
  }
  const nums = records.map((r) => Number(r[field]) || 0);
  if (agg === 'count') return records.length;
  if (agg === 'max') return Math.max(...nums);
  const sum = nums.reduce((a, b) => a + b, 0);
  if (agg === 'avg') return Math.round((sum / nums.length) * 100) / 100;
  return Math.round(sum * 100) / 100;
}

export function runCustomReport(params: {
  state: AppDatabaseState;
  dataset: ReportDatasetType;
  groupByField: string;
  metricFields: { field: string; agg: ReportAggregation }[];
  filters: ReportFilterOptions;
}): ReportRunResult {
  const { state, dataset, groupByField, metricFields, filters } = params;
  const raw = buildRawRecords(state, dataset, filters);

  const grouped = new Map<string, RawRecord[]>();
  for (const rec of raw) {
    const key = String(rec[groupByField] ?? 'ไม่ระบุ').trim() || 'ไม่ระบุ';
    const arr = grouped.get(key);
    if (arr) arr.push(rec);
    else grouped.set(key, [rec]);
  }

  const rows: ReportResultRow[] = [];
  for (const [groupKey, list] of grouped.entries()) {
    const values: Record<string, number> = {};
    for (const m of metricFields) {
      values[`${m.field}:${m.agg}`] = aggregateValues(list, m.field, m.agg);
    }
    rows.push({
      groupKey,
      rowCount: list.length,
      values,
    });
  }

  // เรียงตามเวลา (ถ้าจัดกลุ่มด้วยวันที่หรือชั่วโมง) มิฉะนั้นเรียงตามตัวเลขแรกจากมากไปน้อย
  if (groupByField === 'date' || groupByField === 'startDate' || groupByField === 'hour') {
    rows.sort((a, b) => a.groupKey.localeCompare(b.groupKey));
  } else if (metricFields.length > 0) {
    const primaryKey = `${metricFields[0].field}:${metricFields[0].agg}`;
    rows.sort((a, b) => (b.values[primaryKey] || 0) - (a.values[primaryKey] || 0));
  }

  const totals: Record<string, number> = {};
  for (const m of metricFields) {
    totals[`${m.field}:${m.agg}`] = aggregateValues(raw, m.field, m.agg);
  }

  return {
    rows,
    totals,
    rawRecordCount: raw.length,
  };
}

export function exportReportToCsv(params: {
  reportName: string;
  groupLabel: string;
  metrics: { key: string; label: string }[];
  result: ReportRunResult;
}): void {
  const { reportName, groupLabel, metrics, result } = params;
  const escapeCsv = (v: string | number) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = [groupLabel, ...metrics.map((m) => m.label)].map(escapeCsv).join(',');
  const bodyLines = result.rows.map((row) =>
    [row.groupKey, ...metrics.map((m) => row.values[m.key] ?? 0)].map(escapeCsv).join(',')
  );
  const totalLine = ['รวมทั้งหมด', ...metrics.map((m) => result.totals[m.key] ?? 0)]
    .map(escapeCsv)
    .join(',');

  const csv = '\uFEFF' + [header, ...bodyLines, totalLine].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${reportName.replace(/[^a-zA-Z0-9ก-๙_-]+/g, '_') || 'BoothBook_Report'}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
