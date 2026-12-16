import { AppDatabaseState, PosSaleRow } from '../types';
import { isNativeApp, isNativeIosApp } from './nativeStorage';

const GOOGLE_CLIENT_ID_KEY = 'boothbook_google_client_id';
const GOOGLE_IOS_CLIENT_ID_KEY = 'boothbook_google_ios_client_id';
const GOOGLE_TOKEN_KEY = 'boothbook_google_oauth_token';
const DEFAULT_GOOGLE_CLIENT_ID =
  ((import.meta as any).env?.VITE_GOOGLE_CLIENT_ID as string | undefined) ||
  '499600452641-a1crt8jlkncuq97glh72bhq8c7r8h2ne.apps.googleusercontent.com';
const DEFAULT_GOOGLE_IOS_CLIENT_ID =
  ((import.meta as any).env?.VITE_GOOGLE_IOS_CLIENT_ID as string | undefined) || '';

export function getGoogleIosClientId(): string {
  if (DEFAULT_GOOGLE_IOS_CLIENT_ID.trim()) return DEFAULT_GOOGLE_IOS_CLIENT_ID.trim();
  try {
    return (localStorage.getItem(GOOGLE_IOS_CLIENT_ID_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function saveGoogleIosClientId(clientId: string): void {
  try {
    localStorage.setItem(GOOGLE_IOS_CLIENT_ID_KEY, clientId.trim());
  } catch {
    // ignore
  }
}

const SCOPES =
  'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email';

const CELL_CHUNK_SIZE = 45000; // Google Sheets จำกัด 50,000 ตัวอักษร/เซลล์

interface StoredGoogleToken {
  accessToken: string;
  expiresAt: number;
  email?: string;
}

export function getGoogleClientId(settingsClientId?: string): string {
  if (DEFAULT_GOOGLE_CLIENT_ID.trim()) return DEFAULT_GOOGLE_CLIENT_ID.trim();
  if (settingsClientId?.trim()) return settingsClientId.trim();
  try {
    return (localStorage.getItem(GOOGLE_CLIENT_ID_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function saveGoogleClientId(clientId: string): void {
  try {
    localStorage.setItem(GOOGLE_CLIENT_ID_KEY, clientId.trim());
  } catch {
    // ignore
  }
}

export function getCachedGoogleToken(): StoredGoogleToken | null {
  try {
    const raw = sessionStorage.getItem(GOOGLE_TOKEN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredGoogleToken;
    if (!parsed.accessToken || Date.now() >= parsed.expiresAt - 30_000) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveCachedGoogleToken(token: StoredGoogleToken): void {
  try {
    sessionStorage.setItem(GOOGLE_TOKEN_KEY, JSON.stringify(token));
  } catch {
    // ignore
  }
}

export function clearCachedGoogleToken(): void {
  try {
    sessionStorage.removeItem(GOOGLE_TOKEN_KEY);
  } catch {
    // ignore
  }
}

/**
 * ขอ Google OAuth Access Token ผ่าน Google Identity Services (ป๊อปอัปล็อกอิน Google 1 คลิก)
 */
export async function requestGoogleAccessToken(
  clientId: string,
  interactive = true
): Promise<{ accessToken: string; email?: string }> {
  const cached = getCachedGoogleToken();
  if (cached) {
    return { accessToken: cached.accessToken, email: cached.email };
  }

  if (!interactive) {
    throw new Error('Google session หมดอายุ กรุณากดยืนยันบัญชี Google อีกครั้ง');
  }

  const trimmedClientId = clientId.trim();
  if (!trimmedClientId) {
    throw new Error(
      'ยังไม่ได้ตั้งค่า Google OAuth Client ID ของแอป (กรุณาใส่ในช่องตั้งค่า Google Client ID ด้านล่าง)'
    );
  }

  // บนแอป Native (iOS / Android): ใช้ @capgo/capacitor-social-login แทน Web Popup ที่ Google บล็อกใน WebView
  if (isNativeApp()) {
    const isIos = isNativeIosApp();
    const iosClientId = getGoogleIosClientId();
    if (isIos && !iosClientId) {
      throw new Error(
        'ยังไม่ได้ตั้งค่า Google iOS Client ID (VITE_GOOGLE_IOS_CLIENT_ID) ในโปรเจกต์ iOS — กรุณาสร้าง iOS OAuth Client ID ใน Google Cloud Console (Bundle ID: com.boothbook.app)'
      );
    }
    const { SocialLogin } = await import('@capgo/capacitor-social-login');
    await SocialLogin.initialize({
      google: {
        ...(isIos ? { iOSClientId: iosClientId } : {}),
        webClientId: trimmedClientId,
      },
    });
    const loginRes = await SocialLogin.login({
      provider: 'google',
      options: {
        scopes: [
          'https://www.googleapis.com/auth/drive.file',
          'https://www.googleapis.com/auth/userinfo.email',
        ],
      },
    });
    const resObj = loginRes?.result as any;
    const accessToken: string = resObj?.accessToken?.token || '';
    const email: string | undefined = resObj?.profile?.email;
    if (!accessToken) {
      throw new Error('ไม่ได้รับ Access Token จาก Google บนแอปมือถือ');
    }
    saveCachedGoogleToken({
      accessToken,
      expiresAt: Date.now() + 3500 * 1000,
      email,
    });
    return { accessToken, email };
  }

  const g = (window as any).google;
  if (!g?.accounts?.oauth2) {
    throw new Error('กำลังโหลดระบบ Google Login กรุณารอสักครู่แล้วลองใหม่อีกครั้ง (ต้องเชื่อมต่ออินเทอร์เน็ต)');
  }

  const tokenResp = await new Promise<{ access_token: string; expires_in: number }>((resolve, reject) => {
    const tokenClient = g.accounts.oauth2.initTokenClient({
      client_id: trimmedClientId,
      scope: SCOPES,
      callback: (resp: any) => {
        if (resp?.error) {
          reject(new Error(resp.error_description || resp.error || 'การเข้าสู่ระบบ Google ถูกยกเลิก'));
          return;
        }
        if (!resp?.access_token) {
          reject(new Error('ไม่ได้รับ Access Token จาก Google'));
          return;
        }
        resolve({
          access_token: resp.access_token,
          expires_in: Number(resp.expires_in) || 3500,
        });
      },
    });
    tokenClient.requestAccessToken({ prompt: 'consent' });
  });

  // ดึงอีเมลบัญชี Google ที่ล็อกอินเข้ามาแสดงให้ผู้ใช้เห็น
  let email: string | undefined;
  try {
    const uRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenResp.access_token}` },
    });
    if (uRes.ok) {
      const uData = await uRes.json();
      email = uData?.email;
    }
  } catch {
    // optional
  }

  saveCachedGoogleToken({
    accessToken: tokenResp.access_token,
    expiresAt: Date.now() + tokenResp.expires_in * 1000,
    email,
  });

  return { accessToken: tokenResp.access_token, email };
}

/** ค้นหาไฟล์ Google Sheet ของ BoothBook ที่มีอยู่แล้วใน Google Drive ของผู้ใช้ (ข้ามเครื่องได้) */
async function findExistingBoothBookSheet(
  accessToken: string
): Promise<{ id: string; url: string } | null> {
  try {
    const q = encodeURIComponent(
      "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false and name contains 'BoothBook'"
    );
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime desc&pageSize=1&fields=files(id,name,webViewLink)`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const file = data?.files?.[0];
    if (!file?.id) return null;
    return {
      id: file.id as string,
      url:
        (file.webViewLink as string) ||
        `https://docs.google.com/spreadsheets/d/${file.id}/edit`,
    };
  } catch {
    return null;
  }
}

/**
 * 1-Click: ล็อกอิน Google -> ถ้าบัญชีนี้มีชีท BoothBook อยู่แล้วให้ผูกชีทเดิมอัตโนมัติ (ข้ามเครื่องได้)
 * ถ้ายังไม่เคยมีจึงค่อยสร้างไฟล์ Google Sheet ใหม่พร้อม 3 แท็บอัตโนมัติ
 */
export async function connectAndCreateGoogleSheet(
  state: AppDatabaseState,
  clientIdOverride?: string
): Promise<{
  spreadsheetId: string;
  spreadsheetUrl: string;
  email?: string;
  existingSheetFound?: boolean;
  restoredState?: AppDatabaseState | null;
}> {
  const clientId = getGoogleClientId(clientIdOverride || state.settings.googleClientId);
  const { accessToken, email } = await requestGoogleAccessToken(clientId, true);

  // 0. ตรวจสอบก่อนว่าบัญชี Google นี้เคยสร้างชีท BoothBook ไว้แล้วหรือไม่ (เช่น จากเครื่องอื่น)
  const existing = await findExistingBoothBookSheet(accessToken);
  if (existing) {
    const restoredState = await loadDbSnapshotFromGoogleSheet(existing.id, accessToken);
    return {
      spreadsheetId: existing.id,
      spreadsheetUrl: existing.url,
      email,
      existingSheetFound: true,
      restoredState,
    };
  }

  const shopTitle = (state.settings.shopName || 'BoothBook').trim();
  const title = `BoothBook — ${shopTitle}`;

  // 1. สร้าง Spreadsheet ใหม่พร้อม 3 แท็บ (Sales, Events_Summary, BoothBook_DB)
  const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: { title },
      sheets: [
        {
          properties: {
            title: 'Sales',
            gridProperties: { frozenRowCount: 1 },
          },
        },
        {
          properties: {
            title: 'Events_Summary',
            gridProperties: { frozenRowCount: 1 },
          },
        },
        {
          properties: {
            title: 'BoothBook_DB',
          },
        },
      ],
    }),
  });

  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`สร้าง Google Sheet ไม่สำเร็จ (${createRes.status}): ${errText}`);
  }

  const created = await createRes.json();
  const spreadsheetId = created.spreadsheetId as string;
  const spreadsheetUrl =
    (created.spreadsheetUrl as string) ||
    `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;

  // 2. เขียนหัวตารางให้แท็บ Sales และ Events_Summary
  const salesHeader = [
    'Order ID',
    'Date',
    'Time',
    'Type',
    'Qty',
    'Item 1',
    'Item 2',
    'Category 1',
    'Category 2',
    'Payment',
    'Promotion',
    'Discount',
    'Amount (THB)',
    'Event',
  ];
  const existingSalesRows: (string | number)[][] = [];
  for (const ev of state.events || []) {
    for (const s of ev.posSales || []) {
      existingSalesRows.push(saleToSheetRow(s, ev.name));
    }
  }

  await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/Sales!A1:N${
      existingSalesRows.length + 1
    }?valueInputOption=USER_ENTERED`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        values: [salesHeader, ...existingSalesRows],
      }),
    }
  );

  // 3. เขียนฐานข้อมูลปัจจุบันลงแท็บ BoothBook_DB + Events_Summary
  const updatedState: AppDatabaseState = {
    ...state,
    settings: {
      ...state.settings,
      storageBackend: 'google_sheets',
      sheetId: spreadsheetId,
      googleSheetUrl: spreadsheetUrl,
      googleAccountEmail: email,
    },
  };
  await saveDbSnapshotToGoogleSheet(spreadsheetId, updatedState, accessToken);

  return { spreadsheetId, spreadsheetUrl, email };
}

function saleToSheetRow(sale: PosSaleRow, eventNameOverride?: string): (string | number)[] {
  return [
    sale.orderId || '',
    sale.date || '',
    sale.time || '',
    sale.type || 'item',
    sale.flavorsPerCup || 1,
    sale.flavor1 || '',
    sale.flavor2 || '',
    sale.category1 || '',
    sale.category2 || '',
    sale.payment || 'QR',
    sale.promotion || '',
    sale.discountAmount || 0,
    sale.amount || 0,
    eventNameOverride || sale.eventName || '',
  ];
}

let ensuredEventHeaderSheetId = '';

/** เพิ่มออเดอร์ POS 1 แถวลงแท็บ Sales ผ่าน Google Sheets API v4 โดยตรง */
export async function appendSaleRowToGoogleSheet(
  spreadsheetId: string,
  sale: PosSaleRow,
  accessTokenOverride?: string
): Promise<boolean> {
  const token = accessTokenOverride || getCachedGoogleToken()?.accessToken;
  if (!spreadsheetId || !token) return false;

  try {
    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/Sales!A:N:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          values: [saleToSheetRow(sale)],
        }),
      }
    );

    // อัปเดตหัวคอลัมน์ N1 = "Event" หลัง append สำเร็จ (เพื่อให้แน่ใจว่าชีทมีคอลัมน์ N แล้ว)
    if (res.ok && ensuredEventHeaderSheetId !== spreadsheetId) {
      try {
        const headerRes = await fetch(
          `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/Sales!N1?valueInputOption=USER_ENTERED`,
          {
            method: 'PUT',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ values: [['Event']] }),
          }
        );
        if (headerRes.ok) {
          ensuredEventHeaderSheetId = spreadsheetId;
        }
      } catch {
        // ignore header update error
      }
    }

    return res.ok;
  } catch {
    return false;
  }
}

function getSaleUniqueKey(sale: PosSaleRow): string {
  if (sale.id) return sale.id;
  return `${sale.orderId}|${sale.date}|${sale.time}|${sale.flavor1}|${sale.flavor2}|${sale.amount}`;
}

/**
 * รวมบิลขาย POS (posSales) ของบูธเดียวกันจากทั้ง Cloud และเครื่องนี้เข้าด้วยกัน
 * เพื่อป้องกันกรณีเปิดใช้งาน 2 เครื่องพร้อมกันแล้วเครื่องที่เซฟทีหลังเขียนทับบิลของอีกเครื่องหาย
 */
function mergeMultiDeviceSalesIntoLocal(
  local: AppDatabaseState,
  cloud: AppDatabaseState
): AppDatabaseState {
  if (!cloud || !Array.isArray(cloud.events) || cloud.events.length === 0) {
    return local;
  }
  const cloudEventById = new Map(cloud.events.map((ev) => [ev.id, ev]));
  const mergedEvents = (local.events || []).map((localEv) => {
    const cloudEv = cloudEventById.get(localEv.id);
    if (!cloudEv) return localEv;

    // รวม posSales จากเครื่องเรา + จาก Cloud โดยไม่ซ้ำ (ไม่ลบบิลของอีกเครื่องทิ้ง)
    const seenSaleKeys = new Set<string>();
    const mergedSales: PosSaleRow[] = [];
    for (const s of localEv.posSales || []) {
      const k = getSaleUniqueKey(s);
      if (!seenSaleKeys.has(k)) {
        seenSaleKeys.add(k);
        mergedSales.push(s);
      }
    }
    for (const s of cloudEv.posSales || []) {
      const k = getSaleUniqueKey(s);
      if (!seenSaleKeys.has(k)) {
        seenSaleKeys.add(k);
        mergedSales.push(s);
      }
    }

    return {
      ...localEv,
      posSales: mergedSales,
    };
  });

  return {
    ...local,
    events: mergedEvents,
  };
}

/**
 * บันทึกสถานะฐานข้อมูลทั้งหมดลงแท็บ BoothBook_DB (แบ่ง chunk กันเกินลิมิตเซลล์) + อัปเดต Events_Summary
 * - ดึง Cloud ล่าสุดมา Merge บิลขาย (posSales) ก่อนเซฟ เพื่อรองรับการใช้งานหลายเครื่องพร้อมกัน
 * - เขียน chunk ใหม่ลงไปก่อน (PUT) แล้วค่อยล้างเฉพาะแถวส่วนเกินด้านล่าง (ไม่สั่ง clear ก่อนเขียน ป้องกันชีทว่างถ้าเน็ตหลุดกลางทาง)
 */
export async function saveDbSnapshotToGoogleSheet(
  spreadsheetId: string,
  state: AppDatabaseState,
  accessTokenOverride?: string
): Promise<boolean> {
  const token = accessTokenOverride || getCachedGoogleToken()?.accessToken;
  if (!spreadsheetId || !token) return false;

  try {
    // 1. ดึง Cloud Snapshot ล่าสุดมาเพื่อ Merge บิลขายจากเครื่องอื่น + นับจำนวนแถวเดิม
    let prevChunkCount = 0;
    let stateToSave = state;
    try {
      const prevRes = await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/BoothBook_DB!A:A`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (prevRes.ok) {
        const prevData = await prevRes.json();
        const prevRows = prevData?.values as string[][] | undefined;
        if (Array.isArray(prevRows) && prevRows.length > 0) {
          prevChunkCount = prevRows.length;
          const joined = prevRows.map((r) => r[0] || '').join('');
          if (joined) {
            const cloudParsed = JSON.parse(joined) as AppDatabaseState;
            if (cloudParsed && Array.isArray(cloudParsed.events)) {
              stateToSave = mergeMultiDeviceSalesIntoLocal(state, cloudParsed);
            }
          }
        }
      }
    } catch {
      // หากอ่านข้อมูลเก่าไม่ได้ ให้ดำเนินการเขียนข้อมูลปัจจุบันต่อไปได้อย่างปลอดภัย
    }

    const json = JSON.stringify(stateToSave);
    const chunks: string[][] = [];
    for (let i = 0; i < json.length; i += CELL_CHUNK_SIZE) {
      chunks.push([json.slice(i, i + CELL_CHUNK_SIZE)]);
    }
    if (chunks.length === 0) chunks.push(['{}']);

    // 2. เขียนข้อมูลใหม่ลงไปก่อนเสมอ (ไม่ลบชีทก่อนเขียน ป้องกันข้อมูลหายถ้าเน็ตหลุดกลางคัน)
    const dbRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/BoothBook_DB!A1:A${chunks.length}?valueInputOption=RAW`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ values: chunks }),
      }
    );

    if (!dbRes.ok) return false;

    // 3. หลังเขียนสำเร็จแล้วเท่านั้น จึงล้างแถวส่วนเกินด้านล่าง (กรณีไฟล์ใหม่สั้นกว่าไฟล์เก่า)
    if (prevChunkCount > chunks.length) {
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/BoothBook_DB!A${chunks.length + 1}:A${prevChunkCount}:clear`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        }
      );
    }

    // 4. อัปเดตแท็บ Events_Summary แล้วล้างแถวผีด้านล่าง (กรณีมีบูธถูกลบ)
    const summaryRows: (string | number)[][] = [
      ['Event Name', 'Location', 'Start Date', 'End Date', 'Status', 'Total Orders', 'Gross Revenue (THB)'],
      ...(stateToSave.events || []).map((ev) => [
        ev.name || '',
        ev.location || '',
        ev.startDate || '',
        ev.endDate || '',
        ev.status || '',
        ev.posSales?.length || 0,
        (ev.posSales || []).reduce((s, r) => s + (Number(r.amount) || 0), 0),
      ]),
    ];

    const sumRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/Events_Summary!A1:G${summaryRows.length}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ values: summaryRows }),
      }
    );
    if (sumRes.ok) {
      await fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/Events_Summary!A${summaryRows.length + 1}:G1000:clear`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        }
      );
    }

    return true;
  } catch {
    return false;
  }
}

/** ดึงสถานะฐานข้อมูลทั้งหมดกลับมาจากแท็บ BoothBook_DB */
export async function loadDbSnapshotFromGoogleSheet(
  spreadsheetId: string,
  accessTokenOverride?: string
): Promise<AppDatabaseState | null> {
  const token = accessTokenOverride || getCachedGoogleToken()?.accessToken;
  if (!spreadsheetId || !token) return null;

  try {
    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/BoothBook_DB!A:A`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const rows = data?.values as string[][] | undefined;
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const joined = rows.map((r) => r[0] || '').join('');
    if (!joined) return null;
    const parsed = JSON.parse(joined) as AppDatabaseState;
    return parsed && Array.isArray(parsed.recipes) ? parsed : null;
  } catch {
    return null;
  }
}
