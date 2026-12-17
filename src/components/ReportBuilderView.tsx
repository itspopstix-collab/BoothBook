import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  ReportFieldDef,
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
  Filter,
  FileSpreadsheet,
  ArrowUpDown,
  Search,
  ChevronDown,
  Plus,
} from 'lucide-react';

interface Props {
  state: AppDatabaseState;
  onUpdateState: (updater: (prev: AppDatabaseState) => AppDatabaseState) => void;
}

const MAX_GROUP_LEVELS = 3;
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

interface SearchableDropdownProps {
  placeholder: string;
  options: ReportFieldDef[];
  selectedIds: string[];
  disabledIds?: string[];
  disabled?: boolean;
  accentColor?: 'blue' | 'violet' | 'emerald';
  onSelect: (id: string) => void;
}

const SearchableFieldDropdown: React.FC<SearchableDropdownProps> = ({
  placeholder,
  options,
  selectedIds,
  disabledIds = [],
  disabled = false,
  accentColor = 'blue',
  onSelect,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  const available = useMemo(() => {
    const q = query.trim().toLowerCase();
    return options.filter((o) => {
      if (selectedIds.includes(o.id) || disabledIds.includes(o.id)) return false;
      if (!q) return true;
      return o.label.toLowerCase().includes(q) || o.id.toLowerCase().includes(q);
    });
  }, [options, selectedIds, disabledIds, query]);

  const borderHover =
    accentColor === 'emerald'
      ? 'hover:border-emerald-500 focus-within:border-emerald-500'
      : accentColor === 'violet'
        ? 'hover:border-violet-500 focus-within:border-violet-500'
        : 'hover:border-[#118cd1] focus-within:border-[#118cd1]';

  return (
    <div ref={wrapperRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-[#eae3cf] bg-[#fef9ec]/50 text-xs font-bold text-[#6b8799] transition cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${borderHover}`}
      >
        <span className="inline-flex items-center gap-1.5 truncate">
          <Plus className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{placeholder}</span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && !disabled && (
        <div className="absolute left-0 right-0 mt-1.5 bg-white rounded-xl border border-[#eae3cf] shadow-lg z-30 overflow-hidden">
          <div className="p-2 border-b border-[#eae3cf]/70 relative">
            <Search className="w-3.5 h-3.5 text-[#6b8799] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="ค้นหาฟิลด์..."
              className="w-full pl-7 pr-2.5 py-1.5 rounded-lg bg-[#fef9ec]/60 border border-[#eae3cf] text-xs font-semibold text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
            />
          </div>
          <div className="max-h-48 overflow-y-auto p-1 space-y-0.5">
            {available.length === 0 ? (
              <div className="py-4 text-center text-[11px] text-[#6b8799]">
                ไม่พบฟิลด์ที่เลือกเพิ่มได้
              </div>
            ) : (
              available.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    onSelect(opt.id);
                    setQuery('');
                    setOpen(false);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-lg text-xs font-bold text-[#0d3a57] hover:bg-[#fef9ec] hover:text-[#118cd1] transition cursor-pointer flex items-center justify-between gap-2"
                >
                  <span className="truncate">{opt.label}</span>
                  <Plus className="w-3 h-3 shrink-0 opacity-60" />
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export const ReportBuilderView: React.FC<Props> = ({ state, onUpdateState }) => {
  const [reportName, setReportName] = useState<string>('ยอดขายแยกตามสินค้า');
  const [dataset, setDataset] = useState<ReportDatasetType>('pos_sales');
  const [groupByRows, setGroupByRows] = useState<string[]>(['item']);
  const [groupByColumns, setGroupByColumns] = useState<string[]>([]);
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

  // Left panel tab: Outline (Row/Col/Metrics) vs Filters
  const [sidebarTab, setSidebarTab] = useState<'outline' | 'filters'>('outline');

  // Drag reorder state within Row / Column chips
  const [dragChip, setDragChip] = useState<{ zone: 'row' | 'col'; index: number } | null>(null);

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
    setGroupByRows(firstDim ? [firstDim.id] : []);
    setGroupByColumns([]);
    setMetricFields(
      firstMetric ? [{ field: firstMetric.id, agg: firstMetric.defaultAgg || 'sum' }] : []
    );
    setSortCol('');
    setReportName(`รายงาน${meta.label}`);
  };

  const handleLoadSaved = (saved: SavedReportConfig) => {
    setDataset(saved.dataset);
    const rows =
      saved.groupByRows && saved.groupByRows.length > 0
        ? saved.groupByRows.slice(0, MAX_GROUP_LEVELS)
        : saved.groupByField
          ? [saved.groupByField]
          : [];
    setGroupByRows(rows);
    setGroupByColumns((saved.groupByColumns || []).slice(0, MAX_GROUP_LEVELS));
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
      groupByField: groupByRows[0] || '',
      groupByRows: [...groupByRows],
      groupByColumns: [...groupByColumns],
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

  const handleAddRowGroup = (fieldId: string) => {
    if (groupByRows.length >= MAX_GROUP_LEVELS || groupByRows.includes(fieldId)) return;
    setGroupByRows((prev) => [...prev, fieldId]);
    setSortCol('');
  };

  const handleRemoveRowGroup = (fieldId: string) => {
    setGroupByRows((prev) => prev.filter((id) => id !== fieldId));
    setSortCol('');
  };

  const handleAddColGroup = (fieldId: string) => {
    if (groupByColumns.length >= MAX_GROUP_LEVELS || groupByColumns.includes(fieldId)) return;
    setGroupByColumns((prev) => [...prev, fieldId]);
    setSortCol('');
  };

  const handleRemoveColGroup = (fieldId: string) => {
    setGroupByColumns((prev) => prev.filter((id) => id !== fieldId));
    setSortCol('');
  };

  const handleReorderChip = (zone: 'row' | 'col', toIndex: number) => {
    if (!dragChip || dragChip.zone !== zone || dragChip.index === toIndex) return;
    const setter = zone === 'row' ? setGroupByRows : setGroupByColumns;
    setter((prev) => {
      const next = [...prev];
      const [moved] = next.splice(dragChip.index, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
    setDragChip(null);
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

  const result = useMemo(
    () =>
      runCustomReport({
        state,
        dataset,
        groupByRows,
        groupByColumns,
        metricFields,
        filters: {
          eventId: filterEventId || undefined,
          dateFrom: filterDateFrom || undefined,
          dateTo: filterDateTo || undefined,
          payment: filterPayment || undefined,
        },
      }),
    [
      state,
      dataset,
      groupByRows,
      groupByColumns,
      metricFields,
      filterEventId,
      filterDateFrom,
      filterDateTo,
      filterPayment,
    ]
  );

  const sortedRows = useMemo(() => {
    if (!sortCol) return result.rows;
    const copy = [...result.rows];
    copy.sort((a, b) => {
      if (sortCol.startsWith('__row_:')) {
        const idx = Number(sortCol.split(':')[1]) || 0;
        const sa = a.groupParts[idx] || '';
        const sb = b.groupParts[idx] || '';
        return sortAsc ? sa.localeCompare(sb) : sb.localeCompare(sa);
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
    const rowGroupLabels =
      groupByRows.length > 0
        ? groupByRows.map((id) => fieldById.get(id)?.label || id)
        : ['ทั้งหมด'];
    exportReportToCsv({
      reportName,
      rowGroupLabels,
      metrics: metricFields.map((m) => ({
        key: `${m.field}:${m.agg}`,
        label: `${fieldById.get(m.field)?.label || m.field} (${AGG_LABELS[m.agg]})`,
      })),
      result: { ...result, rows: sortedRows },
    });
  };

  const chartRows = useMemo(() => sortedRows.slice(0, 15), [sortedRows]);
  const primaryMetric = metricFields[0];
  const primaryMetricKey = primaryMetric ? `${primaryMetric.field}:${primaryMetric.agg}` : '';
  const primaryMetricDef = primaryMetric ? fieldById.get(primaryMetric.field) : undefined;

  const maxChartVal = useMemo(() => {
    if (!primaryMetricKey || chartRows.length === 0) return 1;
    return Math.max(...chartRows.map((r) => Math.abs(r.values[primaryMetricKey] || 0)), 1);
  }, [chartRows, primaryMetricKey]);

  const rowGroupLabels =
    groupByRows.length > 0
      ? groupByRows.map((id) => fieldById.get(id)?.label || id)
      : ['ทั้งหมด'];
  const hasPivot = result.columnGroups.length > 0;

  // คำนวณ Header แบบ Merge (colSpan) สำหรับ Group by Column สูงสุด 3 ชั้น + Metrics
  const pivotHeaderLevels = useMemo(() => {
    if (!hasPivot || groupByColumns.length === 0) return [];
    const mCount = Math.max(1, metricFields.length);
    return groupByColumns.map((_, lvl) => {
      const cells: { key: string; label: string; colSpan: number }[] = [];
      for (const cg of result.columnGroups) {
        const prefixKey = cg.colParts.slice(0, lvl + 1).join('\u0000');
        const label = cg.colParts[lvl] || 'ไม่ระบุ';
        const last = cells[cells.length - 1];
        if (last && last.key === prefixKey) {
          last.colSpan += mCount;
        } else {
          cells.push({ key: prefixKey, label, colSpan: mCount });
        }
      }
      return cells;
    });
  }, [hasPivot, groupByColumns, result.columnGroups, metricFields.length]);

  // คำนวณ Row Merge (rowSpan) สำหรับ Group by Row สูงสุด 3 ชั้น (ค่าซ้ำในชั้นเดียวกันจะถูก Merge)
  const rowMergeSpans = useMemo(() => {
    const numCols = rowGroupLabels.length;
    const spans: number[][] = sortedRows.map(() => Array(numCols).fill(1));
    if (sortedRows.length <= 1 || numCols <= 1) return spans;

    for (let lvl = 0; lvl < numCols; lvl++) {
      let start = 0;
      while (start < sortedRows.length) {
        const startPrefix = sortedRows[start].groupParts.slice(0, lvl + 1).join('\u0000');
        let end = start + 1;
        while (
          end < sortedRows.length &&
          sortedRows[end].groupParts.slice(0, lvl + 1).join('\u0000') === startPrefix
        ) {
          spans[end][lvl] = 0; // ถูก merge โดยแถว start ด้านบน
          end++;
        }
        spans[start][lvl] = end - start;
        start = end;
      }
    }
    return spans;
  }, [sortedRows, rowGroupLabels.length]);

  const activeFilterCount = [
    filterEventId,
    filterDateFrom,
    filterDateTo,
    dataset === 'pos_sales' ? filterPayment : '',
  ].filter(Boolean).length;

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

        {/* Saved Reports Strip */}
        {savedReports.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden pt-2 border-t border-[#eae3cf]/60">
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

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* LEFT: Compact Salesforce Outline Panel */}
        <div className="lg:col-span-3 space-y-3.5">
          {/* 1. Report Type Dropdown */}
          <div className="bg-white rounded-2xl p-4 shadow-sm border border-[#eae3cf] space-y-2">
            <label className="block text-xs font-black text-[#0d3a57]">
              แหล่งข้อมูล (Report Type)
            </label>
            <select
              value={dataset}
              onChange={(e) => handleChangeDataset(e.target.value as ReportDatasetType)}
              className="w-full bg-[#fef9ec]/60 border border-[#eae3cf] hover:border-[#118cd1] focus:border-[#118cd1] focus:outline-none rounded-xl px-3 py-2 text-xs font-extrabold text-[#0d3a57] cursor-pointer"
            >
              {REPORT_DATASETS.map((ds) => (
                <option key={ds.id} value={ds.id}>
                  {ds.label}
                </option>
              ))}
            </select>
          </div>

          {/* 2-Tab Switcher: Outline vs Filters (Salesforce style) */}
          <div className="grid grid-cols-2 p-1 rounded-2xl bg-white border border-[#eae3cf] shadow-sm gap-1">
            <button
              type="button"
              onClick={() => setSidebarTab('outline')}
              className={`py-2 px-3 rounded-xl text-xs font-black transition cursor-pointer ${
                sidebarTab === 'outline'
                  ? 'bg-[#118cd1] text-white shadow-2xs'
                  : 'text-[#6b8799] hover:text-[#0d3a57] hover:bg-[#fef9ec]/60'
              }`}
            >
              โครงสร้าง (Outline)
            </button>
            <button
              type="button"
              onClick={() => setSidebarTab('filters')}
              className={`py-2 px-3 rounded-xl text-xs font-black transition cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                sidebarTab === 'filters'
                  ? 'bg-[#118cd1] text-white shadow-2xs'
                  : 'text-[#6b8799] hover:text-[#0d3a57] hover:bg-[#fef9ec]/60'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              <span>ตัวกรอง</span>
              {activeFilterCount > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-black leading-none ${
                    sidebarTab === 'filters'
                      ? 'bg-white/25 text-white'
                      : 'bg-[#118cd1] text-white'
                  }`}
                >
                  {activeFilterCount}
                </span>
              )}
            </button>
          </div>

          {sidebarTab === 'outline' ? (
            <>
              {/* Group By Row (X-axis, up to 3 levels) */}
              <div className="bg-white rounded-2xl p-4 shadow-sm border border-[#eae3cf] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-[#118cd1]">
                    Group by Row (แกน X)
                  </span>
                  <span className="text-[10px] font-black text-[#6b8799]">
                    {groupByRows.length}/{MAX_GROUP_LEVELS} ชั้น
                  </span>
                </div>

                <SearchableFieldDropdown
                  placeholder={
                    groupByRows.length >= MAX_GROUP_LEVELS
                      ? 'ครบสูงสุด 3 ชั้นแล้ว'
                      : 'ค้นหาและเลือกฟิลด์แกน X...'
                  }
                  options={dimensionFields}
                  selectedIds={groupByRows}
                  disabledIds={groupByColumns}
                  disabled={groupByRows.length >= MAX_GROUP_LEVELS}
                  accentColor="blue"
                  onSelect={handleAddRowGroup}
                />

                {groupByRows.length > 0 && (
                  <div className="space-y-1.5 pt-0.5">
                    {groupByRows.map((fieldId, idx) => (
                      <div
                        key={fieldId}
                        draggable
                        onDragStart={() => setDragChip({ zone: 'row', index: idx })}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => handleReorderChip('row', idx)}
                        onDragEnd={() => setDragChip(null)}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-sky-50 border border-[#118cd1]/40 text-xs font-bold text-[#0d3a57] cursor-grab active:cursor-grabbing"
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          <GripVertical className="w-3.5 h-3.5 text-[#118cd1]/60 shrink-0" />
                          <span className="text-[10px] font-black text-[#118cd1] shrink-0">
                            ชั้น {idx + 1}
                          </span>
                          <span className="truncate">
                            {fieldById.get(fieldId)?.label || fieldId}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveRowGroup(fieldId)}
                          className="p-0.5 rounded hover:bg-rose-100 hover:text-rose-600 text-[#6b8799] cursor-pointer shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Group By Column (Y-axis / Pivot, up to 3 levels) */}
              <div className="bg-white rounded-2xl p-4 shadow-sm border border-[#eae3cf] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-violet-700">
                    Group by Column (แกน Y)
                  </span>
                  <span className="text-[10px] font-black text-[#6b8799]">
                    {groupByColumns.length}/{MAX_GROUP_LEVELS} ชั้น
                  </span>
                </div>

                <SearchableFieldDropdown
                  placeholder={
                    groupByColumns.length >= MAX_GROUP_LEVELS
                      ? 'ครบสูงสุด 3 ชั้นแล้ว'
                      : 'ค้นหาฟิลด์แยกคอลัมน์ (ไม่บังคับ)...'
                  }
                  options={dimensionFields}
                  selectedIds={groupByColumns}
                  disabledIds={groupByRows}
                  disabled={groupByColumns.length >= MAX_GROUP_LEVELS}
                  accentColor="violet"
                  onSelect={handleAddColGroup}
                />

                {groupByColumns.length > 0 && (
                  <div className="space-y-1.5 pt-0.5">
                    {groupByColumns.map((fieldId, idx) => (
                      <div
                        key={fieldId}
                        draggable
                        onDragStart={() => setDragChip({ zone: 'col', index: idx })}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={() => handleReorderChip('col', idx)}
                        onDragEnd={() => setDragChip(null)}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-violet-50 border border-violet-300 text-xs font-bold text-violet-950 cursor-grab active:cursor-grabbing"
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          <GripVertical className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                          <span className="text-[10px] font-black text-violet-700 shrink-0">
                            ชั้น {idx + 1}
                          </span>
                          <span className="truncate">
                            {fieldById.get(fieldId)?.label || fieldId}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveColGroup(fieldId)}
                          className="p-0.5 rounded hover:bg-rose-100 hover:text-rose-600 text-violet-500 cursor-pointer shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Metrics / Values */}
              <div className="bg-white rounded-2xl p-4 shadow-sm border border-[#eae3cf] space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-emerald-700">
                    ตัวเลขที่แสดง (Metrics)
                  </span>
                  <span className="text-[10px] font-bold text-[#6b8799]">แตะเพื่อสลับสูตร</span>
                </div>

                <SearchableFieldDropdown
                  placeholder="ค้นหาและเพิ่มตัวเลข..."
                  options={metricDefs}
                  selectedIds={metricFields.map((m) => m.field)}
                  accentColor="emerald"
                  onSelect={handleAddMetric}
                />

                {metricFields.length > 0 && (
                  <div className="space-y-1.5 pt-0.5">
                    {metricFields.map((m, idx) => {
                      const def = fieldById.get(m.field);
                      return (
                        <div
                          key={m.field}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-white text-xs font-extrabold shadow-2xs"
                          style={{ backgroundColor: SERIES_COLORS[idx % SERIES_COLORS.length] }}
                        >
                          <button
                            type="button"
                            onClick={() => handleCycleAgg(m.field)}
                            title="คลิกเพื่อสลับสูตร (รวม / เฉลี่ย / นับ / สูงสุด)"
                            className="truncate text-left cursor-pointer hover:underline"
                          >
                            {def?.label || m.field} ({AGG_LABELS[m.agg]})
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveMetric(m.field)}
                            className="p-0.5 rounded hover:bg-black/20 cursor-pointer shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : (
            /* Filters Tab */
            <div className="bg-white rounded-2xl p-4 shadow-sm border border-[#eae3cf] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-[#0d3a57] inline-flex items-center gap-1.5">
                  <Filter className="w-3.5 h-3.5 text-[#118cd1]" />
                  ตัวกรองข้อมูล (Filters)
                </span>
                {activeFilterCount > 0 && (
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
                    ล้างทั้งหมด
                  </button>
                )}
              </div>

              {dataset === 'inventory' ? (
                <div className="py-6 text-center text-xs text-[#6b8799]">
                  รายงานคลังวัตถุดิบแสดงยอดคงเหลือปัจจุบันทั้งหมด
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label className="block text-[11px] font-bold text-[#6b8799] mb-1">
                      บูธ / Event
                    </label>
                    <select
                      value={filterEventId}
                      onChange={(e) => setFilterEventId(e.target.value)}
                      className="w-full bg-[#fef9ec]/50 border border-[#eae3cf] rounded-xl px-2.5 py-2 text-xs font-bold text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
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
                        className="w-full bg-[#fef9ec]/50 border border-[#eae3cf] rounded-xl px-2 py-2 text-[11px] font-bold text-[#0d3a57]"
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
                        className="w-full bg-[#fef9ec]/50 border border-[#eae3cf] rounded-xl px-2 py-2 text-[11px] font-bold text-[#0d3a57]"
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
                        className="w-full bg-[#fef9ec]/50 border border-[#eae3cf] rounded-xl px-2.5 py-2 text-xs font-bold text-[#0d3a57] focus:outline-none focus:border-[#118cd1]"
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
          )}
        </div>

        {/* RIGHT: Active Axes Summary + Chart + Matrix Table */}
        <div className="lg:col-span-9 space-y-4">
          {/* Chart Switcher Bar */}
          <div className="bg-white rounded-2xl p-3.5 shadow-sm border border-[#eae3cf]">
            <div className="flex flex-wrap items-center justify-between gap-2">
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
                {result.rows.length} แถว
                {hasPivot ? ` × ${result.columnGroups.length} คอลัมน์` : ''} · จาก{' '}
                {result.rawRecordCount.toLocaleString()} รายการ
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
              <div className="text-xs font-extrabold text-[#0d3a57]">
                {primaryMetricDef?.label} ({AGG_LABELS[primaryMetric.agg]}) แยกตาม{' '}
                {rowGroupLabels.join(' › ')}
                {sortedRows.length > 15 && (
                  <span className="text-[#6b8799] font-normal ml-1">(แสดง 15 อันดับแรก)</span>
                )}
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
                          <span className="font-bold text-[#0d3a57] truncate max-w-[65%]">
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
                            {formatMetricValue(
                              row.values[primaryMetricKey] || 0,
                              primaryMetricDef?.format
                            )}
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

          {/* Data / Matrix Pivot Table */}
          <div className="bg-white rounded-2xl shadow-sm border border-[#eae3cf] overflow-hidden">
            {sortedRows.length === 0 ? (
              <div className="py-12 px-4 text-center text-xs text-[#6b8799]">
                ยังไม่มีข้อมูลสำหรับเงื่อนไขที่เลือก
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    {hasPivot && pivotHeaderLevels.length > 0 ? (
                      <>
                        {pivotHeaderLevels.map((levelCells, lvlIdx) => (
                          <tr
                            key={`col-lvl-${lvlIdx}`}
                            className="bg-[#fef9ec] border-b border-[#eae3cf] text-[#0d3a57]"
                          >
                            {lvlIdx === 0 &&
                              rowGroupLabels.map((lbl, idx) => (
                                <th
                                  key={`row-hdr-${idx}`}
                                  rowSpan={pivotHeaderLevels.length + 1}
                                  className="text-left px-3.5 py-3 font-black whitespace-nowrap align-middle border-r border-[#eae3cf]/60"
                                >
                                  <button
                                    type="button"
                                    onClick={() => handleSort(`__row_:${idx}`)}
                                    className="inline-flex items-center gap-1 cursor-pointer hover:text-[#118cd1]"
                                  >
                                    <span>{lbl}</span>
                                    <ArrowUpDown className="w-3 h-3 opacity-60" />
                                  </button>
                                </th>
                              ))}

                            {levelCells.map((cell) => (
                              <th
                                key={cell.key}
                                colSpan={cell.colSpan}
                                className={`text-center px-3 py-2 font-black whitespace-nowrap border-l border-[#eae3cf] ${
                                  lvlIdx === 0
                                    ? 'text-violet-800 bg-violet-50/60'
                                    : lvlIdx === 1
                                      ? 'text-violet-700 bg-violet-50/35'
                                      : 'text-violet-600 bg-[#fef9ec]'
                                }`}
                              >
                                {cell.label}
                              </th>
                            ))}

                            {lvlIdx === 0 && metricFields.length > 0 && (
                              <th
                                colSpan={metricFields.length}
                                rowSpan={pivotHeaderLevels.length}
                                className="text-center px-3.5 py-2 font-black whitespace-nowrap bg-[#f7efda] border-l border-[#eae3cf] align-middle text-[#0d3a57]"
                              >
                                รวมทั้งหมด
                              </th>
                            )}
                          </tr>
                        ))}

                        {/* แถวหัวคอลัมน์ย่อยของ Metrics ใต้แต่ละคอลัมน์ที่ Merge */}
                        <tr className="bg-[#fef9ec]/80 border-b border-[#eae3cf] text-[#6b8799]">
                          {result.columnGroups.map((cg) =>
                            metricFields.map((m) => {
                              const mKey = `${m.field}:${m.agg}`;
                              const def = fieldById.get(m.field);
                              return (
                                <th
                                  key={`sub__${cg.colKey}__${mKey}`}
                                  className="text-right px-3 py-2 text-[11px] font-bold whitespace-nowrap border-l border-[#eae3cf]/60"
                                >
                                  {def?.label || m.field}
                                </th>
                              );
                            })
                          )}
                          {metricFields.map((m) => {
                            const key = `${m.field}:${m.agg}`;
                            const def = fieldById.get(m.field);
                            return (
                              <th
                                key={`subtotal__${key}`}
                                className="text-right px-3.5 py-2 text-[11px] font-extrabold whitespace-nowrap bg-[#f7efda] border-l border-[#eae3cf] text-[#0d3a57]"
                              >
                                <button
                                  type="button"
                                  onClick={() => handleSort(key)}
                                  className="inline-flex items-center gap-1 cursor-pointer hover:text-[#118cd1]"
                                >
                                  <span>{def?.label || m.field}</span>
                                  <ArrowUpDown className="w-3 h-3 opacity-60" />
                                </button>
                              </th>
                            );
                          })}
                        </tr>
                      </>
                    ) : (
                      <tr className="bg-[#fef9ec] border-b border-[#eae3cf] text-[#0d3a57]">
                        {rowGroupLabels.map((lbl, idx) => (
                          <th
                            key={idx}
                            className="text-left px-3.5 py-3 font-black whitespace-nowrap border-r border-[#eae3cf]/50"
                          >
                            <button
                              type="button"
                              onClick={() => handleSort(`__row_:${idx}`)}
                              className="inline-flex items-center gap-1 cursor-pointer hover:text-[#118cd1]"
                            >
                              <span>{lbl}</span>
                              <ArrowUpDown className="w-3 h-3 opacity-60" />
                            </button>
                          </th>
                        ))}
                        {metricFields.map((m) => {
                          const key = `${m.field}:${m.agg}`;
                          const def = fieldById.get(m.field);
                          return (
                            <th
                              key={key}
                              className="text-right px-4 py-3 font-black whitespace-nowrap"
                            >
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
                    )}
                  </thead>

                  <tbody className="divide-y divide-[#eae3cf]/60">
                    {sortedRows.map((row, rIdx) => (
                      <tr key={row.groupKey} className="hover:bg-[#fef9ec]/50 transition">
                        {row.groupParts.map((part, idx) => {
                          const span = rowMergeSpans[rIdx]?.[idx] ?? 1;
                          if (span === 0) return null;
                          return (
                            <td
                              key={idx}
                              rowSpan={span > 1 ? span : undefined}
                              className={`px-3.5 py-2.5 whitespace-nowrap align-top border-r border-[#eae3cf]/50 ${
                                idx === 0
                                  ? 'font-extrabold text-[#0d3a57] bg-white'
                                  : 'font-semibold text-[#4a6678] bg-white'
                              }`}
                            >
                              {part}
                            </td>
                          );
                        })}

                        {hasPivot
                          ? (
                            <>
                              {result.columnGroups.map((cg) =>
                                metricFields.map((m) => {
                                  const mKey = `${m.field}:${m.agg}`;
                                  const def = fieldById.get(m.field);
                                  const val = row.pivotValues[cg.colKey]?.[mKey] ?? 0;
                                  return (
                                    <td
                                      key={`${cg.colKey}__${mKey}`}
                                      className={`px-3 py-2.5 text-right font-bold whitespace-nowrap border-l border-[#eae3cf]/40 ${
                                        val === 0
                                          ? 'text-[#b5c2cb]'
                                          : val < 0
                                            ? 'text-rose-600'
                                            : 'text-[#0d3a57]'
                                      }`}
                                    >
                                      {val === 0 ? '-' : formatMetricValue(val, def?.format)}
                                    </td>
                                  );
                                })
                              )}
                              {metricFields.map((m) => {
                                const key = `${m.field}:${m.agg}`;
                                const def = fieldById.get(m.field);
                                const val = row.values[key] ?? 0;
                                return (
                                  <td
                                    key={`rowtotal__${key}`}
                                    className={`px-3.5 py-2.5 text-right font-black whitespace-nowrap bg-[#fef9ec]/70 border-l border-[#eae3cf] ${
                                      val < 0 ? 'text-rose-600' : 'text-[#0d3a57]'
                                    }`}
                                  >
                                    {formatMetricValue(val, def?.format)}
                                  </td>
                                );
                              })}
                            </>
                          )
                          : metricFields.map((m) => {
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
                      <td
                        colSpan={rowGroupLabels.length}
                        className="px-3.5 py-3 whitespace-nowrap"
                      >
                        รวมทั้งหมด ({sortedRows.length})
                      </td>

                      {hasPivot
                        ? (
                          <>
                            {result.columnGroups.map((cg) =>
                              metricFields.map((m) => {
                                const mKey = `${m.field}:${m.agg}`;
                                const def = fieldById.get(m.field);
                                return (
                                  <td
                                    key={`coltotal__${cg.colKey}__${mKey}`}
                                    className="px-3 py-3 text-right whitespace-nowrap border-l border-[#eae3cf]/60"
                                  >
                                    {formatMetricValue(
                                      result.columnTotals[cg.colKey]?.[mKey] ?? 0,
                                      def?.format
                                    )}
                                  </td>
                                );
                              })
                            )}
                            {metricFields.map((m) => {
                              const key = `${m.field}:${m.agg}`;
                              const def = fieldById.get(m.field);
                              return (
                                <td
                                  key={`grand__${key}`}
                                  className="px-3.5 py-3 text-right whitespace-nowrap bg-[#f7efda] border-l border-[#eae3cf]"
                                >
                                  {formatMetricValue(result.totals[key] ?? 0, def?.format)}
                                </td>
                              );
                            })}
                          </>
                        )
                        : metricFields.map((m) => {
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
