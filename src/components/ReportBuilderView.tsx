import React, { useMemo, useState } from 'react';
import {
  AppDatabaseState,
  ReportAggregation,
  ReportChartType,
  ReportDatasetType,
  SavedReportConfig,
} from '../types';
import {
  exportReportToCsv,
  getDatasetMeta,
  REPORT_DATASETS,
  REPORT_TEMPLATES,
  ReportFieldDef,
  ReportTemplatePreset,
  runCustomReport,
} from '../services/reportEngine';
import { formatBaht } from '../services/storage';
import {
  BarChart3,
  LineChart,
  Table2,
  GripVertical,
  Download,
  Save,
  Trash2,
  X,
  Plus,
  Filter,
  Sparkles,
  FileSpreadsheet,
  ArrowUpDown,
} from 'lucide-react';

interface Props {
  state: AppDatabaseState;
  onUpdateState: (updater: (prev: AppDatabaseState) => AppDatabaseState) => void;
}

const SERIES_COLORS = ['#118cd1', '#1a9a5b', '#f59e0b', '#e11d48', '#7c3aed'];

const AGG_LABELS: Record<ReportAggregation, string> = {
  sum: 'รวม',
  avg: 'เฉลี่ย',
  count: 'นับ',
  max: 'สูงสุด',
};

function formatMetricValue(val: number, format?: ReportFieldDef['format']): string {
  if (!Number.isFinite(val)) return '0';
  if (format === 'currency') return formatBaht(val);
  if (format === 'percent') return `${val.toFixed(1)}%`;
  return val.toLocaleString('th-TH', { maximumFractionDigits: 2 });
}

export const ReportBuilderView: React.FC<Props> = ({ state, onUpdateState }) => {
  const [reportName, setReportName] = useState<string>('ยอดขายแยกตามสินค้า');
  const [dataset, setDataset] = useState<ReportDatasetType>('pos_sales');
  const [groupByField, setGroupByField] = useState<string>('item');
  const [metricFields, setMetricFields] = useState<{ field: string; agg: ReportAggregation }[]>([
    { field: 'amount', agg: 'sum' },
    { field: 'qty', agg: 'sum' },
  ]);
  const [chartType, setChartType] = useState<ReportChartType>('bar');

  // Filters
  const [filterEventId, setFilterEventId] = useState<string>('');
  const [filterDateFrom, setFilterDateFrom] = useState<string>('');
  const [filterDateTo, setFilterDateTo] = useState<string>('');
  const [filterPayment, setFilterPayment] = useState<string>('');

  // Drag & Drop hover states
  const [dragOverZone, setDragOverZone] = useState<'x' | 'y' | null>(null);

  // Table sort state
  const [sortCol, setSortCol] = useState<string>('');
  const [sortAsc, setSortAsc] = useState<boolean>(false);

  // Save report UI
  const [saveToast, setSaveToast] = useState<string | null>(null);

  const savedReports = state.savedReports || [];
  const datasetMeta = useMemo(() => getDatasetMeta(dataset), [dataset]);
  const dimensionFields = useMemo(
    () => datasetMeta.fields.filter((f) => f.kind === 'dimension'),
    [datasetMeta]
  );
  const metricDefs = useMemo(
    () => datasetMeta.fields.filter((f) => f.kind === 'metric'),
    [datasetMeta]
  );

  const fieldById = useMemo(() => {
    const m = new Map<string, ReportFieldDef>();
    for (const f of datasetMeta.fields) m.set(f.id, f);
    return m;
  }, [datasetMeta]);

  const handleChangeDataset = (next: ReportDatasetType) => {
    const meta = getDatasetMeta(next);
    const firstDim = meta.fields.find((f) => f.kind === 'dimension');
    const firstMetric = meta.fields.find((f) => f.kind === 'metric');
    setDataset(next);
    setGroupByField(firstDim?.id || '');
    setMetricFields(
      firstMetric ? [{ field: firstMetric.id, agg: firstMetric.defaultAgg || 'sum' }] : []
    );
    setSortCol('');
    setReportName(`รายงาน${meta.label}`);
  };

  const handleApplyTemplate = (tpl: ReportTemplatePreset) => {
    setDataset(tpl.dataset);
    setGroupByField(tpl.groupByField);
    setMetricFields(tpl.metricFields.map((m) => ({ ...m })));
    setChartType(tpl.chartType);
    setReportName(tpl.name);
    setSortCol('');
  };

  const handleLoadSaved = (saved: SavedReportConfig) => {
    setDataset(saved.dataset);
    setGroupByField(saved.groupByField);
    setMetricFields(saved.metricFields.map((m) => ({ ...m })));
    setChartType(saved.chartType);
    setReportName(saved.name);
    setFilterEventId(saved.filterEventId || '');
    setFilterDateFrom(saved.filterDateFrom || '');
    setFilterDateTo(saved.filterDateTo || '');
    setFilterPayment(saved.filterPayment || '');
    setSortCol('');
  };

  const handleSaveReport = () => {
    const trimmed = reportName.trim() || `รายงาน ${datasetMeta.label}`;
    const newConfig: SavedReportConfig = {
      id: `rpt-${Date.now()}`,
      name: trimmed,
      dataset,
      groupByField,
      metricFields: metricFields.map((m) => ({ ...m })),
      chartType,
      filterEventId: filterEventId || undefined,
      filterDateFrom: filterDateFrom || undefined,
      filterDateTo: filterDateTo || undefined,
      filterPayment: filterPayment || undefined,
      createdAt: new Date().toISOString(),
    };
    onUpdateState((prev) => ({
      ...prev,
      savedReports: [newConfig, ...(prev.savedReports || [])],
    }));
    setSaveToast(`บันทึกรายงาน "${trimmed}" แล้ว`);
    setTimeout(() => setSaveToast(null), 2500);
  };

  const handleDeleteSaved = (id: string) => {
    onUpdateState((prev) => ({
      ...prev,
      savedReports: (prev.savedReports || []).filter((r) => r.id !== id),
    }));
  };

  const handleAddMetric = (fieldId: string) => {
    const def = fieldById.get(fieldId);
    if (!def || def.kind !== 'metric') return;
    if (metricFields.some((m) => m.field === fieldId)) return;
    setMetricFields((prev) => [...prev, { field: fieldId, agg: def.defaultAgg || 'sum' }]);
  };

  const handleRemoveMetric = (fieldId: string) => {
    setMetricFields((prev) => prev.filter((m) => m.field !== fieldId));
  };

  const handleCycleAgg = (fieldId: string) => {
    const order: ReportAggregation[] = ['sum', 'avg', 'count', 'max'];
    setMetricFields((prev) =>
      prev.map((m) => {
        if (m.field !== fieldId) return m;
        const nextAgg = order[(order.indexOf(m.agg) + 1) % order.length];
        return { ...m, agg: nextAgg };
      })
    );
  };

  // Drag & Drop handlers
  const handleDragStart = (e: React.DragEvent, field: ReportFieldDef) => {
    e.dataTransfer.setData('application/json', JSON.stringify({ id: field.id, kind: field.kind }));
    e.dataTransfer.effectAllowed = 'copy';
  };

  const handleDropX = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOverZone(null);
    try {
      const data = JSON.parse(e.dataTransfer.getData('application/json')) as {
        id: string;
        kind: string;
      };
      if (data.kind === 'dimension' && fieldById.has(data.id)) {
        setGroupByField(data.id);
        setSortCol('');
      }
    } catch {
      // ignore
    }
  };

  const handleDropY = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOverZone(null);
    try {
      const data = JSON.parse(e.dataTransfer.getData('application/json')) as {
        id: string;
        kind: string;
      };
      if (data.kind === 'metric' && fieldById.has(data.id)) {
        handleAddMetric(data.id);
      }
    } catch {
      // ignore
    }
  };

  const result = useMemo(
    () =>
      runCustomReport({
        state,
        dataset,
        groupByField,
        metricFields,
        filters: {
          eventId: filterEventId || undefined,
          dateFrom: filterDateFrom || undefined,
          dateTo: filterDateTo || undefined,
          payment: filterPayment || undefined,
        },
      }),
    [state, dataset, groupByField, metricFields, filterEventId, filterDateFrom, filterDateTo, filterPayment]
  );

  const sortedRows = useMemo(() => {
    if (!sortCol) return result.rows;
    const copy = [...result.rows];
    copy.sort((a, b) => {
      if (sortCol === '__group__') {
        return sortAsc
          ? a.groupKey.localeCompare(b.groupKey)
          : b.groupKey.localeCompare(a.groupKey);
      }
      const va = a.values[sortCol] || 0;
      const vb = b.values[sortCol] || 0;
      return sortAsc ? va - vb : vb - va;
    });
    return copy;
  }, [result.rows, sortCol, sortAsc]);

  const handleSort = (colKey: string) => {
    if (sortCol === colKey) {
      setSortAsc((v) => !v);
    } else {
      setSortCol(colKey);
      setSortAsc(false);
    }
  };

  const handleExport = () => {
    const groupLabel = fieldById.get(groupByField)?.label || groupByField;
    exportReportToCsv({
      reportName,
      groupLabel,
      metrics: metricFields.map((m) => ({
        key: `${m.field}:${m.agg}`,
        label: `${fieldById.get(m.field)?.label || m.field} (${AGG_LABELS[m.agg]})`,
      })),
      result: { ...result, rows: sortedRows },
    });
  };

  // Chart calculations (primary metric for clean visual scaling, up to top 15 rows)
  const chartRows = useMemo(() => sortedRows.slice(0, 15), [sortedRows]);
  const primaryMetric = metricFields[0];
  const primaryMetricKey = primaryMetric ? `${primaryMetric.field}:${primaryMetric.agg}` : '';
  const primaryMetricDef = primaryMetric ? fieldById.get(primaryMetric.field) : undefined;

  const maxChartVal = useMemo(() => {
    if (!primaryMetricKey || chartRows.length === 0) return 1;
    const maxAbs = Math.max(
      ...chartRows.map((r) => Math.abs(r.values[primaryMetricKey] || 0)),
      1
    );
    return maxAbs;
  }, [chartRows, primaryMetricKey]);

  const activeGroupDef = fieldById.get(groupByField);

  return (
    <div className="max-w-7xl mx-auto space-y-4">
      {/* Header Bar */}
      <div className="bg-white rounded-2xl p-4 shadow-sm border border-[#eae3cf] space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <div className="w-9 h-9 rounded-xl bg-[#118cd1]/10 text-[#118cd1] flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <input
              type="text"
              value={reportName}
              onChange={(e) => setReportName(e.target.value)}
              placeholder="ตั้งชื่อรายงาน..."
              className="min-w-0 flex-1 text-base sm:text-lg font-black text-[#0d3a57] bg-transparent border-b border-dashed border-[#eae3cf] focus:border-[#118cd1] focus:outline-none py-0.5"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {saveToast && (
              <span className="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-xl">
                ✓ {saveToast}
              </span>
            )}
            <button
              type="button"
              onClick={handleSaveReport}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#fef9ec] hover:bg-[#f4ebd3] border border-[#eae3cf] text-[#0d3a57] text-xs font-extrabold transition cursor-pointer"
            >
              <Save className="w-3.5 h-3.5 text-[#118cd1]" />
              <span>บันทึกรายงาน</span>
            </button>
            <button
              type="button"
              disabled={sortedRows.length === 0 || metricFields.length === 0}
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#118cd1] hover:bg-[#0e76b2] disabled:opacity-45 text-white text-xs font-extrabold shadow-xs transition cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* Quick Templates Strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden pt-1">
          <span className="inline-flex items-center gap-1 text-[11px] font-black text-[#6b8799] shrink-0 mr-1">
            <Sparkles className="w-3.5 h-3.5 text-[#118cd1]" />
            รายงานแนะนำ:
          </span>
          {REPORT_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => handleApplyTemplate(tpl)}
              className={`shrink-0 whitespace-nowrap px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                reportName === tpl.name && dataset === tpl.dataset
                  ? 'bg-[#118cd1] text-white border-[#118cd1]'
                  : 'bg-[#fef9ec]/70 text-[#0d3a57] border-[#eae3cf] hover:border-[#118cd1]'
              }`}
            >
              {tpl.name}
            </button>
          ))}
        </div>

        {/* Saved Reports Strip */}
        {savedReports.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden pt-1 border-t border-[#eae3cf]/60">
            <span className="text-[11px] font-black text-[#6b8799] shrink-0 mr-1">
              ที่บันทึกไว้ ({savedReports.length}):
            </span>
            {savedReports.map((sr) => (
              <div
                key={sr.id}
                className="shrink-0 inline-flex items-center bg-emerald-50 border border-emerald-200 rounded-xl overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => handleLoadSaved(sr)}
                  className="px-2.5 py-1 text-xs font-bold text-emerald-900 hover:bg-emerald-100 cursor-pointer"
                >
                  {sr.name}
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteSaved(sr.id)}
                  title="ลบรายงานนี้"
                  className="px-1.5 py-1 text-emerald-700 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Main Salesforce-Style 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT: Fields Palette + Filters */}
        <div className="lg:col-span-3 space-y-4">
          {/* Dataset Selector */}
          <div className="bg-white rounded-2xl p-4 shadow-sm border border-[#eae3cf] space-y-2.5">
            <div className="text-xs font-black text-[#0d3a57]">1. แหล่งข้อมูล (Report Type)</div>
            <div className="grid grid-cols-2 lg:grid-cols-1 gap-1.5">
              {REPORT_DATASETS.map((ds) => (
                <button
                  key={ds.id}
                  type="button"
                  onClick={() => handleChangeDataset(ds.id)}
                  className={`text-left px-3 py-2 rounded-xl border text-xs font-extrabold transition cursor-pointer ${
                    dataset === ds.id
                      ? 'bg-[#118cd1] text-white border-[#118cd1] shadow-2xs'
                      : 'bg-[#fef9ec]/60 text-[#0d3a57] border-[#eae3cf] hover:border-[#118cd1]/50'
                  }`}
                >
                  {ds.label}
                </button>
              ))}
            </div>
          </div>

          {/* Draggable Fields Palette */}
          <div className="bg-white rounded-2xl p-4 shadow-sm border border-[#eae3cf] space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-black text-[#0d3a57]">2. ฟิลด์ข้อมูล (ลากไปวาง)</span>
              <span className="text-[10px] font-bold text-[#6b8799]">ลาก หรือ แตะ +</span>
            </div>

            {/* Dimensions */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-extrabold text-[#118cd1]">
                แกนจัดกลุ่ม (Dimensions → แกน X)
              </div>
              <div className="space-y-1">
                {dimensionFields.map((f) => {
                  const isActive = groupByField === f.id;
                  return (
                    <div
                      key={f.id}
                      draggable
                      onDragStart={(e) => handleDragStart(e, f)}
                      onClick={() => {
                        setGroupByField(f.id);
                        setSortCol('');
                      }}
                      className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-xs font-bold cursor-grab active:cursor-grabbing transition select-none ${
                        isActive
                          ? 'bg-sky-50 border-[#118cd1] text-[#0d3a57]'
                          : 'bg-[#fef9ec]/50 border-[#eae3cf] text-[#0d3a57] hover:border-[#118cd1]/60'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <GripVertical className="w-3.5 h-3.5 text-[#6b8799] shrink-0" />
                        <span className="truncate">{f.label}</span>
                      </span>
                      <span className="text-[10px] font-black text-[#118cd1] shrink-0">
                        {isActive ? 'แกน X' : '+ X'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Metrics */}
            <div className="space-y-1.5 pt-2 border-t border-[#eae3cf]/70">
              <div className="text-[11px] font-extrabold text-emerald-700">
                ตัวเลข / ตัวชี้วัด (Metrics → แกน Y)
              </div>
              <div className="space-y-1">
                {metricDefs.map((f) => {
                  const added = metricFields.some((m) => m.field === f.id);
                  return (
                    <div
                      key={f.id}
                      draggable
                      onDragStart={(e) => handleDragStart(e, f)}
                      onClick={() =>
                        added ? handleRemoveMetric(f.id) : handleAddMetric(f.id)
                      }
                      className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border text-xs font-bold cursor-grab active:cursor-grabbing transition select-none ${
                        added
                          ? 'bg-emerald-50 border-emerald-400 text-emerald-900'
                          : 'bg-[#fef9ec]/50 border-[#eae3cf] text-[#0d3a57] hover:border-emerald-400'
                      }`}
                    >
                      <span className="flex items-center gap-1.5 min-w-0">
                        <GripVertical className="w-3.5 h-3.5 text-[#6b8799] shrink-0" />
                        <span className="truncate">{f.label}</span>
                      </span>
                      <span className="text-[10px] font-black text-emerald-700 shrink-0">
                        {added ? '✓ ใช้อยู่' : '+ Y'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Filters */}
          {dataset !== 'inventory' && (
            <div className="bg-white rounded-2xl p-4 shadow-sm border border-[#eae3cf] space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-[#0d3a57] inline-flex items-center gap-1.5">
                  <Filter className="w-3.5 h-3.5 text-[#118cd1]" />
                  ตัวกรอง (Filters)
                </span>
                {(filterEventId || filterDateFrom || filterDateTo || filterPayment) && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilterEventId('');
                      setFilterDateFrom('');
                      setFilterDateTo('');
                      setFilterPayment('');
                    }}
                    className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                  >
                    ล้างตัวกรอง
                  </button>
                )}
              </div>

              <div>
                <label className="block text-[11px] font-bold text-[#6b8799] mb-1">
                  บูธ / Event
                </label>
                <select
                  value={filterEventId}
                  onChange={(e) => setFilterEventId(e.target.value)}
                  className="w-full bg-[#fef9ec]/50 border border-[#eae3cf] rounded-xl px-2.5 py-1.5 text-xs font-bold text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
                >
                  <option value="">ทุกบูธ ({(state.events || []).length})</option>
                  {(state.events || []).map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-bold text-[#6b8799] mb-1">
                    ตั้งแต่
                  </label>
                  <input
                    type="date"
                    value={filterDateFrom}
                    onChange={(e) => setFilterDateFrom(e.target.value)}
                    className="w-full bg-[#fef9ec]/50 border border-[#eae3cf] rounded-xl px-2 py-1.5 text-[11px] font-bold text-[#0d3a57]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#6b8799] mb-1">
                    ถึง
                  </label>
                  <input
                    type="date"
                    value={filterDateTo}
                    onChange={(e) => setFilterDateTo(e.target.value)}
                    className="w-full bg-[#fef9ec]/50 border border-[#eae3cf] rounded-xl px-2 py-1.5 text-[11px] font-bold text-[#0d3a57]"
                  />
                </div>
              </div>

              {dataset === 'pos_sales' && (
                <div>
                  <label className="block text-[11px] font-bold text-[#6b8799] mb-1">
                    ช่องทางชำระเงิน
                  </label>
                  <select
                    value={filterPayment}
                    onChange={(e) => setFilterPayment(e.target.value)}
                    className="w-full bg-[#fef9ec]/50 border border-[#eae3cf] rounded-xl px-2.5 py-1.5 text-xs font-bold text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
                  >
                    <option value="">ทุกช่องทาง</option>
                    <option value="QR">QR</option>
                    <option value="Cash">Cash (เงินสด)</option>
                    <option value="EDC">EDC</option>
                  </select>
                </div>
              )}
            </div>
          )}
        </div>

        {/* RIGHT: Drop Zones + Chart + Table */}
        <div className="lg:col-span-9 space-y-4">
          {/* Drop Zones Bar (X-Axis + Y-Axis + Chart Switcher) */}
          <div className="bg-white rounded-2xl p-4 shadow-sm border border-[#eae3cf] space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* X-Axis Drop Zone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverZone('x');
                }}
                onDragLeave={() => setDragOverZone(null)}
                onDrop={handleDropX}
                className={`p-3 rounded-xl border-2 border-dashed transition ${
                  dragOverZone === 'x'
                    ? 'border-[#118cd1] bg-sky-50'
                    : 'border-[#eae3cf] bg-[#fef9ec]/40'
                }`}
              >
                <div className="text-[11px] font-black text-[#118cd1] mb-1.5">
                  แกน X / จัดกลุ่มตาม (วาง Dimension ที่นี่)
                </div>
                {activeGroupDef ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#118cd1] text-white text-xs font-extrabold shadow-2xs">
                    <span>{activeGroupDef.label}</span>
                  </span>
                ) : (
                  <span className="text-xs text-[#6b8799]">ลากฟิลด์สีฟ้ามาวางที่นี่</span>
                )}
              </div>

              {/* Y-Axis Drop Zone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverZone('y');
                }}
                onDragLeave={() => setDragOverZone(null)}
                onDrop={handleDropY}
                className={`p-3 rounded-xl border-2 border-dashed transition ${
                  dragOverZone === 'y'
                    ? 'border-emerald-500 bg-emerald-50'
                    : 'border-[#eae3cf] bg-[#fef9ec]/40'
                }`}
              >
                <div className="text-[11px] font-black text-emerald-700 mb-1.5">
                  แกน Y / ตัวเลขที่แสดง (วาง Metric ที่นี่ · แตะเพื่อสลับสูตร)
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {metricFields.length === 0 ? (
                    <span className="text-xs text-[#6b8799] inline-flex items-center gap-1">
                      <Plus className="w-3.5 h-3.5" /> ลากฟิลด์สีเขียวมาวางที่นี่
                    </span>
                  ) : (
                    metricFields.map((m, idx) => {
                      const def = fieldById.get(m.field);
                      return (
                        <span
                          key={m.field}
                          className="inline-flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-lg text-white text-xs font-extrabold shadow-2xs"
                          style={{ backgroundColor: SERIES_COLORS[idx % SERIES_COLORS.length] }}
                        >
                          <button
                            type="button"
                            onClick={() => handleCycleAgg(m.field)}
                            title="คลิกเพื่อสลับสูตร (รวม / เฉลี่ย / นับ / สูงสุด)"
                            className="cursor-pointer hover:underline"
                          >
                            {def?.label || m.field} ({AGG_LABELS[m.agg]})
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveMetric(m.field)}
                            className="p-0.5 rounded hover:bg-black/20 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            {/* Chart Type Switcher + Record count */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="inline-flex p-1 rounded-xl bg-[#fef9ec] border border-[#eae3cf] gap-1">
                <button
                  type="button"
                  onClick={() => setChartType('bar')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                    chartType === 'bar'
                      ? 'bg-[#118cd1] text-white'
                      : 'text-[#6b8799] hover:text-[#0d3a57]'
                  }`}
                >
                  <BarChart3 className="w-3.5 h-3.5" /> กราฟแท่ง
                </button>
                <button
                  type="button"
                  onClick={() => setChartType('line')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                    chartType === 'line'
                      ? 'bg-[#118cd1] text-white'
                      : 'text-[#6b8799] hover:text-[#0d3a57]'
                  }`}
                >
                  <LineChart className="w-3.5 h-3.5" /> กราฟเส้น
                </button>
                <button
                  type="button"
                  onClick={() => setChartType('table')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold transition cursor-pointer ${
                    chartType === 'table'
                      ? 'bg-[#118cd1] text-white'
                      : 'text-[#6b8799] hover:text-[#0d3a57]'
                  }`}
                >
                  <Table2 className="w-3.5 h-3.5" /> ตารางอย่างเดียว
                </button>
              </div>

              <span className="text-xs font-bold text-[#6b8799]">
                พบ {result.rows.length} กลุ่ม · จาก {result.rawRecordCount.toLocaleString()} รายการ
              </span>
            </div>
          </div>

          {/* KPI Summary Cards */}
          {metricFields.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {metricFields.map((m, idx) => {
                const def = fieldById.get(m.field);
                const key = `${m.field}:${m.agg}`;
                const totalVal = result.totals[key] ?? 0;
                return (
                  <div
                    key={key}
                    className="bg-white rounded-2xl p-3.5 shadow-sm border border-[#eae3cf] space-y-1"
                  >
                    <div className="text-[11px] font-bold text-[#6b8799] truncate">
                      {def?.label || m.field} ({AGG_LABELS[m.agg]})
                    </div>
                    <div
                      className="text-lg sm:text-xl font-black truncate"
                      style={{ color: SERIES_COLORS[idx % SERIES_COLORS.length] }}
                    >
                      {formatMetricValue(totalVal, def?.format)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Chart Visualization */}
          {chartType !== 'table' && primaryMetric && chartRows.length > 0 && (
            <div className="bg-white rounded-2xl p-4 sm:p-5 shadow-sm border border-[#eae3cf] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-extrabold text-[#0d3a57]">
                  {primaryMetricDef?.label} ({AGG_LABELS[primaryMetric.agg]}) แยกตาม{' '}
                  {activeGroupDef?.label}
                  {sortedRows.length > 15 && (
                    <span className="text-[#6b8799] font-normal ml-1">(แสดง 15 อันดับแรก)</span>
                  )}
                </div>
              </div>

              {chartType === 'bar' ? (
                <div className="space-y-2">
                  {chartRows.map((row) => {
                    const val = row.values[primaryMetricKey] || 0;
                    const pct = Math.max(2, Math.min(100, (Math.abs(val) / maxChartVal) * 100));
                    const isNeg = val < 0;
                    return (
                      <div key={row.groupKey} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-bold text-[#0d3a57] truncate max-w-[60%]">
                            {row.groupKey}
                          </span>
                          <span
                            className={`font-black shrink-0 ${
                              isNeg ? 'text-rose-600' : 'text-[#0d3a57]'
                            }`}
                          >
                            {formatMetricValue(val, primaryMetricDef?.format)}
                          </span>
                        </div>
                        <div className="w-full h-3 rounded-full bg-[#fef9ec] overflow-hidden border border-[#eae3cf]/60">
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{
                              width: `${pct}%`,
                              backgroundColor: isNeg ? '#e11d48' : SERIES_COLORS[0],
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <svg
                    viewBox={`0 0 ${Math.max(520, chartRows.length * 64)} 220`}
                    className="w-full h-52 min-w-[460px]"
                  >
                    {/* Grid lines */}
                    {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                      const y = 20 + t * 150;
                      return (
                        <line
                          key={t}
                          x1={32}
                          x2={Math.max(500, chartRows.length * 64 - 16)}
                          y1={y}
                          y2={y}
                          stroke="#eae3cf"
                          strokeDasharray="3 3"
                        />
                      );
                    })}
                    {/* Polyline */}
                    <polyline
                      fill="none"
                      stroke="#118cd1"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      points={chartRows
                        .map((row, idx) => {
                          const x =
                            44 +
                            (chartRows.length === 1
                              ? 200
                              : (idx / (chartRows.length - 1)) *
                                (Math.max(500, chartRows.length * 64 - 16) - 64));
                          const val = Math.max(0, row.values[primaryMetricKey] || 0);
                          const y = 170 - (val / maxChartVal) * 145;
                          return `${x},${y}`;
                        })
                        .join(' ')}
                    />
                    {/* Points & Labels */}
                    {chartRows.map((row, idx) => {
                      const x =
                        44 +
                        (chartRows.length === 1
                          ? 200
                          : (idx / (chartRows.length - 1)) *
                            (Math.max(500, chartRows.length * 64 - 16) - 64));
                      const val = Math.max(0, row.values[primaryMetricKey] || 0);
                      const y = 170 - (val / maxChartVal) * 145;
                      const shortLabel =
                        row.groupKey.length > 10 ? `${row.groupKey.slice(0, 9)}…` : row.groupKey;
                      return (
                        <g key={row.groupKey}>
                          <circle cx={x} cy={y} r={4.5} fill="#118cd1" stroke="#fff" strokeWidth="2" />
                          <text
                            x={x}
                            y={y - 10}
                            textAnchor="middle"
                            fontSize="10"
                            fontWeight="700"
                            fill="#0d3a57"
                          >
                            {formatMetricValue(row.values[primaryMetricKey] || 0, primaryMetricDef?.format)}
                          </text>
                          <text
                            x={x}
                            y={196}
                            textAnchor="middle"
                            fontSize="10"
                            fontWeight="600"
                            fill="#6b8799"
                          >
                            {shortLabel}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>
              )}
            </div>
          )}

          {/* Data Summary Table */}
          <div className="bg-white rounded-2xl shadow-sm border border-[#eae3cf] overflow-hidden">
            {sortedRows.length === 0 ? (
              <div className="py-12 px-4 text-center text-xs text-[#6b8799]">
                ยังไม่มีข้อมูลสำหรับเงื่อนไขที่เลือก
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-[#fef9ec] border-b border-[#eae3cf] text-[#0d3a57]">
                      <th className="text-left px-4 py-3 font-black">
                        <button
                          type="button"
                          onClick={() => handleSort('__group__')}
                          className="inline-flex items-center gap-1 cursor-pointer hover:text-[#118cd1]"
                        >
                          <span>{activeGroupDef?.label || 'กลุ่ม'}</span>
                          <ArrowUpDown className="w-3 h-3 opacity-60" />
                        </button>
                      </th>
                      {metricFields.map((m) => {
                        const key = `${m.field}:${m.agg}`;
                        const def = fieldById.get(m.field);
                        return (
                          <th key={key} className="text-right px-4 py-3 font-black whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleSort(key)}
                              className="inline-flex items-center gap-1 cursor-pointer hover:text-[#118cd1]"
                            >
                              <span>
                                {def?.label || m.field} ({AGG_LABELS[m.agg]})
                              </span>
                              <ArrowUpDown className="w-3 h-3 opacity-60" />
                            </button>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#eae3cf]/60">
                    {sortedRows.map((row) => (
                      <tr key={row.groupKey} className="hover:bg-[#fef9ec]/50 transition">
                        <td className="px-4 py-2.5 font-bold text-[#0d3a57]">{row.groupKey}</td>
                        {metricFields.map((m) => {
                          const key = `${m.field}:${m.agg}`;
                          const def = fieldById.get(m.field);
                          const val = row.values[key] || 0;
                          return (
                            <td
                              key={key}
                              className={`px-4 py-2.5 text-right font-extrabold whitespace-nowrap ${
                                val < 0 ? 'text-rose-600' : 'text-[#0d3a57]'
                              }`}
                            >
                              {formatMetricValue(val, def?.format)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-[#fef9ec] border-t-2 border-[#eae3cf] font-black text-[#0d3a57]">
                      <td className="px-4 py-3">รวมทั้งหมด ({sortedRows.length})</td>
                      {metricFields.map((m) => {
                        const key = `${m.field}:${m.agg}`;
                        const def = fieldById.get(m.field);
                        return (
                          <td key={key} className="px-4 py-3 text-right whitespace-nowrap">
                            {formatMetricValue(result.totals[key] ?? 0, def?.format)}
                          </td>
                        );
                      })}
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
