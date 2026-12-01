import { AppDatabaseState, PosConnectionSettings, ProductCategory } from '../types';
import { createInitialSeedState } from './seedData';
import {
  getActiveBackend,
  getPendingOrdersCount,
  isOnline,
  isStateDirty,
  markStateDirty,
  pullStateFromActiveCloud,
  pushStateToActiveCloud,
} from './offlineSync';
import { persistJson, readPersistedJson, requestPersistentStorage } from './nativeStorage';

const STORAGE_KEY = 'refv_stock_boothbook_db_v2';
const LOCAL_UPDATED_AT_KEY = 'boothbook_local_updated_at_v1';
const CLOUD_CONFIRMED_AT_KEY = 'boothbook_cloud_confirmed_at_v1';

function getTimestamp(key: string): number {
  try {
    return Number(localStorage.getItem(key) || '0') || 0;
  } catch {
    return 0;
  }
}

function setTimestamp(key: string, ts = Date.now()): void {
  try {
    localStorage.setItem(key, String(ts));
  } catch {
    // ignore
  }
}
try {
  localStorage.removeItem('boothbook_db_v1');
  localStorage.removeItem('boothbook_db_clean_v2');
  localStorage.removeItem('refv_cost_pnl_db_v1');
} catch {
  // ignore
}

export type SyncStatusInfo = {
  diskSaved: boolean;
  cloudSynced: boolean;
  lastSavedAt: string;
  message: string;
  pendingCount?: number;
  offline?: boolean;
};

let saveDebounceTimer: ReturnType<typeof setTimeout> | null = null;

const DEFAULT_PRICE_MAP: Record<string, number> = {
  Original: 79,
  Premium: 89,
  Signature: 99,
};

export function ensureEventSnapshots(rawState: AppDatabaseState): AppDatabaseState {
  const seed = createInitialSeedState();

  const rawRecipes = Array.isArray(rawState.recipes) ? rawState.recipes : seed.recipes;

  // Normalize relational categories table (auto-migrate legacy string categories once if undefined)
  let normalizedCategories: ProductCategory[];
  if (Array.isArray(rawState.categories)) {
    normalizedCategories = rawState.categories
      .filter((c) => c && c.id && c.name?.trim())
      .map((c, idx) => ({
        ...c,
        name: c.name.trim(),
        sortOrder: typeof c.sortOrder === 'number' ? c.sortOrder : idx,
      }))
      .sort((a, b) => a.sortOrder - b.sortOrder);
  } else {
    const legacyNames = new Set<string>();
    try {
      const legacyRaw = localStorage.getItem('boothbook_recipe_categories_v1');
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw);
        if (Array.isArray(parsed)) {
          parsed.forEach((n) => {
            if (typeof n === 'string' && n.trim()) legacyNames.add(n.trim());
          });
        }
      }
    } catch {
      // ignore
    }
    rawRecipes.forEach((r) => {
      const name = (r.category || '').trim();
      if (name) legacyNames.add(name);
    });
    normalizedCategories = Array.from(legacyNames).map((name, idx) => ({
      id: `cat-${idx + 1}-${name.toLowerCase().replace(/[^a-z0-9ก-๙]+/gi, '-')}`,
      name,
      sortOrder: idx,
      createdAt: new Date().toISOString().slice(0, 10),
    }));
  }

  const catById = new Map(normalizedCategories.map((c) => [c.id, c]));
  const catByName = new Map(
    normalizedCategories.map((c) => [c.name.trim().toLowerCase(), c])
  );

  const state: AppDatabaseState = {
    ...seed,
    ...rawState,
    categories: normalizedCategories,
    sellingOptions: Array.isArray(rawState.sellingOptions)
      ? rawState.sellingOptions
          .filter((o) => o && o.id && o.name?.trim())
          .map((o, idx) => ({
            ...o,
            name: o.name.trim(),
            itemsPerUnit: Math.max(1, Math.round(Number(o.itemsPerUnit) || 1)),
            sortOrder: typeof o.sortOrder === 'number' ? o.sortOrder : idx,
          }))
          .sort((a, b) => a.sortOrder - b.sortOrder)
      : [],
    settings: {
      ...seed.settings,
      ...(rawState.settings || {}),
      sheetId: rawState.settings?.sheetId || seed.settings.sheetId,
      appsScriptUrl: rawState.settings?.appsScriptUrl || seed.settings.appsScriptUrl,
      googleSheetUrl: rawState.settings?.googleSheetUrl || seed.settings.googleSheetUrl,
      shopName: rawState.settings?.shopName || seed.settings.shopName,
      branchName: rawState.settings?.branchName || seed.settings.branchName,
      promptPayNumber: rawState.settings?.promptPayNumber || seed.settings.promptPayNumber,
      priceCategories: Array.isArray(rawState.settings?.priceCategories)
        ? rawState.settings!.priceCategories
        : seed.settings.priceCategories,
    },
    packagingItems: Array.isArray(rawState.packagingItems)
      ? rawState.packagingItems
      : seed.packagingItems,
    packagingLots: Array.isArray(rawState.packagingLots)
      ? rawState.packagingLots
      : seed.packagingLots,
    ingredients: Array.isArray(rawState.ingredients)
      ? rawState.ingredients
      : seed.ingredients,
    ingredientLots: Array.isArray(rawState.ingredientLots)
      ? rawState.ingredientLots
      : seed.ingredientLots,
    recipes: rawRecipes.map((r) => {
      let resolvedCat: ProductCategory | undefined;
      if (r.categoryId === null) {
        resolvedCat = undefined;
      } else if (r.categoryId && catById.has(r.categoryId)) {
        resolvedCat = catById.get(r.categoryId);
      } else if (r.categoryId === undefined && r.category?.trim()) {
        resolvedCat = catByName.get(r.category.trim().toLowerCase());
      }
      const img = r.image && r.image.startsWith('/images/') ? r.image.slice(1) : r.image;
      return {
        ...r,
        image: img,
        categoryId: resolvedCat ? resolvedCat.id : null,
        category: resolvedCat ? resolvedCat.name : '',
        priceCategoryId: r.priceCategoryId || 'custom',
        sellingPrice:
          typeof r.sellingPrice === 'number' && !Number.isNaN(r.sellingPrice)
            ? r.sellingPrice
            : DEFAULT_PRICE_MAP[r.category || ''] ?? 0,
        unitLabel: r.unitLabel || 'ชิ้น',
      };
    }),
    events: Array.isArray(rawState.events)
      ? rawState.events
      : seed.events,
  };

  const events = (state.events || []).map((ev) => {
    const snaps =
      ev.recipeSnapshots && ev.recipeSnapshots.length > 0
        ? ev.recipeSnapshots
        : JSON.parse(JSON.stringify(state.recipes || []));
    return {
      ...ev,
      recipeSnapshots: snaps,
    };
  });
  return { ...state, events };
}

export async function saveToDiskFile(state: AppDatabaseState): Promise<boolean> {
  try {
    const res = await fetch('/api/db', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function loadAppState(): AppDatabaseState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seed = ensureEventSnapshots(createInitialSeedState());
      localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
      return seed;
    }
    const parsed = JSON.parse(raw) as AppDatabaseState;
    if (!parsed || !Array.isArray(parsed.recipes) || !Array.isArray(parsed.events)) {
      const seed = ensureEventSnapshots(createInitialSeedState());
      localStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
      return seed;
    }
    return ensureEventSnapshots(parsed);
  } catch {
    return ensureEventSnapshots(createInitialSeedState());
  }
}

/**
 * โหลดข้อมูลล่าสุดจาก Cloud ที่เลือก (Supabase หรือ Google Sheets)
 * หากออฟไลน์หรือยังไม่มีข้อมูลบน Cloud จะใช้ข้อมูลสำรองใน Local Storage ของเครื่องทันที
 */
export async function loadStateFromDiskOrCloud(
  currentState: AppDatabaseState
): Promise<{ state: AppDatabaseState; source: 'local' | 'cloud' | 'seed' }> {
  let bestLocalState = ensureEventSnapshots(currentState);

  // 1. ลองอ่านจาก /api/db (ไฟล์ data/database.json ในเครื่อง) ก่อน
  try {
    const diskRes = await fetch('/api/db', { cache: 'no-store' });
    if (diskRes.ok) {
      const diskData = (await diskRes.json()) as AppDatabaseState;
      if (diskData && Array.isArray(diskData.recipes) && diskData.recipes.length > 0) {
        bestLocalState = ensureEventSnapshots(diskData);
        await persistJson(STORAGE_KEY, bestLocalState);
      }
    }
  } catch {
    // ignore
  }

  // ขอสิทธิ์ Persistent Storage บน iPadOS / Web PWA เพื่อไม่ให้ระบบลบข้อมูล
  void requestPersistentStorage();

  // 2. กู้คืนจากพื้นที่ถาวรของอุปกรณ์ (iOS Native Directory.Data / OPFS / IndexedDB)
  try {
    const persisted = await readPersistedJson<AppDatabaseState>(STORAGE_KEY);
    if (persisted && Array.isArray(persisted.recipes)) {
      bestLocalState = ensureEventSnapshots(persisted);
    }
  } catch {
    // ignore
  }

  // 3. ถ้าเครื่องนี้มีข้อมูลที่ผู้ใช้เคยแก้ไข/บันทึกไว้แล้ว ให้ยึดข้อมูลในเครื่องเป็นหลักเสมอตอน Refresh
  // เพื่อป้องกัน GViz cache เก่าจาก Google Sheets กลับมาทับสิ่งที่เพิ่งสร้างหรือลบไป
  // (ถ้าต้องการดึงข้อมูลจากเครื่องอื่น ให้กดปุ่ม "ดึงข้อมูลจาก Cloud" ในหน้าตั้งค่า)
  const localTs = getTimestamp(LOCAL_UPDATED_AT_KEY);
  const cloudTs = getTimestamp(CLOUD_CONFIRMED_AT_KEY);
  if (localTs > 0 || isStateDirty()) {
    if (isStateDirty() || localTs > cloudTs) {
      void pushDatabaseToGoogleSheets(bestLocalState);
    }
    return { state: bestLocalState, source: 'local' };
  }

  // 4. ถ้าออนไลน์อยู่และไม่มีข้อมูลค้างซิงค์ ลองดึงข้อมูลล่าสุดจาก Google Sheets (Tax_DB_State)
  try {
    const cloudData = await pullStateFromActiveCloud(bestLocalState.settings);
    if (cloudData && Array.isArray(cloudData.recipes) && cloudData.recipes.length > 0) {
      const cloudEventIds = new Set((cloudData.events || []).map((e) => e.id));
      const localOnlyEvents = (bestLocalState.events || []).filter(
        (e) => !cloudEventIds.has(e.id)
      );
      const mergedCloud: AppDatabaseState =
        localOnlyEvents.length > 0
          ? { ...cloudData, events: [...(cloudData.events || []), ...localOnlyEvents] }
          : cloudData;
      const normalized = ensureEventSnapshots(mergedCloud);
      await persistJson(STORAGE_KEY, normalized);
      void saveToDiskFile(normalized);
      if (localOnlyEvents.length === 0) {
        setTimestamp(CLOUD_CONFIRMED_AT_KEY, Date.now());
      }
      return { state: normalized, source: localOnlyEvents.length > 0 ? 'local' : 'cloud' };
    }
  } catch (err) {
    console.warn('Could not pull from cloud, using native/local backup:', err);
  }

  return { state: bestLocalState, source: 'local' };
}

export async function pushDatabaseToGoogleSheets(state: AppDatabaseState): Promise<boolean> {
  try {
    const ok = await pushStateToActiveCloud(state);
    if (ok) {
      setTimestamp(CLOUD_CONFIRMED_AT_KEY, Date.now());
    }
    return ok;
  } catch {
    return false;
  }
}

export async function pullDatabaseFromGoogleSheets(
  settings: PosConnectionSettings
): Promise<AppDatabaseState | null> {
  try {
    const st = await pullStateFromActiveCloud(settings);
    return st && Array.isArray(st.recipes) ? ensureEventSnapshots(st) : null;
  } catch {
    return null;
  }
}

export function saveAppState(
  state: AppDatabaseState,
  onStatusChange?: (status: SyncStatusInfo) => void
): void {
  // 1. สำรองข้อมูลลงพื้นที่ถาวรของเครื่องนี้ทันที (iOS Native Directory.Data / IndexedDB + localStorage + data/database.json)
  setTimestamp(LOCAL_UPDATED_AT_KEY, Date.now());
  markStateDirty(true);
  void persistJson(STORAGE_KEY, state);
  void saveToDiskFile(state);

  const timeStr = new Date().toLocaleTimeString('th-TH');
  const backendLabel =
    getActiveBackend(state.settings) === 'google_sheets' ? 'Google Sheets' : 'Supabase';

  if (!isOnline()) {
    markStateDirty(true);
    if (onStatusChange) {
      onStatusChange({
        diskSaved: true,
        cloudSynced: false,
        lastSavedAt: timeStr,
        offline: true,
        pendingCount: getPendingOrdersCount(),
        message: `โหมดออฟไลน์: สำรองข้อมูลในเครื่องแล้ว (รอซิงค์ขึ้น ${backendLabel} เมื่อต่อเน็ต)`,
      });
    }
    return;
  }

  if (saveDebounceTimer) clearTimeout(saveDebounceTimer);
  saveDebounceTimer = setTimeout(async () => {
    const cloudOk = await pushDatabaseToGoogleSheets(state);
    if (onStatusChange) {
      onStatusChange({
        diskSaved: true,
        cloudSynced: cloudOk,
        lastSavedAt: new Date().toLocaleTimeString('th-TH'),
        offline: !isOnline(),
        pendingCount: getPendingOrdersCount(),
        message: cloudOk
          ? `สำรองในเครื่อง + ซิงค์ขึ้น ${backendLabel} สำเร็จ (${new Date().toLocaleTimeString('th-TH')})`
          : `สำรองในเครื่องแล้ว (รอซิงค์ขึ้น ${backendLabel} ภายหลัง)`,
      });
    }
  }, 1000);
}

export function saveLocalStateOnly(state: AppDatabaseState): void {
  void persistJson(STORAGE_KEY, state);
}

export function resetToDemoState(): AppDatabaseState {
  const seed = ensureEventSnapshots(createInitialSeedState());
  saveAppState(seed);
  return seed;
}

export function clearDemoTransactionsOnly(current: AppDatabaseState): AppDatabaseState {
  const cleaned: AppDatabaseState = {
    ...current,
    packagingLots: [],
    ingredientLots: current.ingredientLots,
    events: [],
  };
  saveAppState(cleaned);
  return cleaned;
}

export function formatBaht(n: number, decimals = 2): string {
  const val = Number(n) || 0;
  const sign = val < 0 ? '-' : '';
  const abs = Math.abs(val);
  return (
    sign +
    '฿' +
    abs.toLocaleString('th-TH', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })
  );
}

export function formatSignedBaht(n: number, decimals = 2): string {
  const val = Number(n) || 0;
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  const abs = Math.abs(val);
  return (
    sign +
    '฿' +
    abs.toLocaleString('th-TH', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })
  );
}
