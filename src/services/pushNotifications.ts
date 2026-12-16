/**
 * Frontend Web Push Notifications helper (PWA Add to Home Screen on iOS 16.4+, Android, Desktop)
 */

export const LATEST_RELEASE_ID = '2026-12-16-v1';
export const LATEST_RELEASE_TITLE = '🎉 BoothBook อัปเดตเวอร์ชันใหม่แล้ว!';
export const LATEST_RELEASE_BODY =
  'เพิ่มระบบโปรโมชั่นหน้า POS, เปิด/ปิดกะ, คอลัมน์ชื่อ Event ใน Google Sheet, ลบ/ย้ายหมวดหมู่สินค้า และปรับหน้าจอมือถือให้ใช้งานลื่นขึ้น';

const DISMISSED_RELEASE_KEY = 'boothbook_dismissed_release_v1';

export type PushSupportState =
  | 'supported'
  | 'need_ios_homescreen'
  | 'unsupported';

export interface PushClientStatus {
  support: PushSupportState;
  permission: NotificationPermission | 'unsupported';
  subscribed: boolean;
  serverConfigured: boolean;
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)')?.matches === true ||
    (navigator as any)?.standalone === true
  );
}

export function getPushSupportState(): PushSupportState {
  if (typeof window === 'undefined') return 'unsupported';
  if (isIosDevice() && !isStandalonePwa()) {
    return 'need_ios_homescreen';
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return 'unsupported';
  }
  return 'supported';
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function registerPushSw(): Promise<ServiceWorkerRegistration> {
  const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  await navigator.serviceWorker.ready;
  return reg;
}

export async function getPushClientStatus(): Promise<PushClientStatus> {
  const support = getPushSupportState();
  let serverConfigured = false;
  try {
    const res = await fetch('/api/push/config', { cache: 'no-store' });
    if (res.ok) {
      const json = (await res.json()) as { configured?: boolean };
      serverConfigured = Boolean(json.configured);
    }
  } catch {
    // ignore
  }

  if (support !== 'supported') {
    return {
      support,
      permission: 'unsupported',
      subscribed: false,
      serverConfigured,
    };
  }

  let subscribed = false;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const existing = await reg?.pushManager?.getSubscription();
    subscribed = Boolean(existing);
  } catch {
    // ignore
  }

  return {
    support,
    permission: Notification.permission,
    subscribed,
    serverConfigured,
  };
}

export async function subscribeToPushNotifications(): Promise<{
  ok: boolean;
  message: string;
}> {
  const support = getPushSupportState();
  if (support === 'need_ios_homescreen') {
    return {
      ok: false,
      message: 'บน iPhone/iPad กรุณากด "Add to Home Screen" แล้วเปิดแอปจากไอคอนหน้าโฮมก่อนเปิดแจ้งเตือนครับ',
    };
  }
  if (support !== 'supported') {
    return {
      ok: false,
      message: 'เบราว์เซอร์นี้ไม่รองรับ Web Push Notification',
    };
  }

  // 1. ขอ VAPID Public Key จาก Cloudflare Worker
  const cfgRes = await fetch('/api/push/config', { cache: 'no-store' });
  const cfg = (await cfgRes.json().catch(() => ({}))) as {
    configured?: boolean;
    vapidPublicKey?: string | null;
  };
  if (!cfg.configured || !cfg.vapidPublicKey) {
    return {
      ok: false,
      message:
        'ระบบหลังบ้านยังไม่ได้ตั้งค่า VAPID Keys / KV บน Cloudflare (PUSH_SUBSCRIPTIONS + VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY)',
    };
  }

  // 2. ขอสิทธิ์จากผู้ใช้
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      ok: false,
      message:
        permission === 'denied'
          ? 'คุณได้ปิดสิทธิ์แจ้งเตือนไว้ กรุณาไปเปิดใน Settings ของเครื่อง/เบราว์เซอร์'
          : 'ยังไม่ได้อนุญาตการแจ้งเตือน',
    };
  }

  // 3. สมัคร Push Subscription ผ่าน Service Worker
  const reg = await registerPushSw();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(cfg.vapidPublicKey),
    });
  }

  const subJson = sub.toJSON();
  const saveRes = await fetch('/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      endpoint: subJson.endpoint,
      keys: subJson.keys,
      userAgent: navigator.userAgent,
    }),
  });
  const saveJson = (await saveRes.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!saveRes.ok || !saveJson.ok) {
    return {
      ok: false,
      message: saveJson.error || 'บันทึกการสมัครรับแจ้งเตือนไม่สำเร็จ',
    };
  }

  return {
    ok: true,
    message: 'เปิดรับการแจ้งเตือนเรียบร้อยแล้ว! เครื่องนี้จะได้รับแจ้งเตือนเมื่อมีอัปเดตใหม่ครับ',
  };
}

export async function unsubscribeFromPushNotifications(): Promise<{
  ok: boolean;
  message: string;
}> {
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = await reg?.pushManager?.getSubscription();
    if (sub) {
      const endpoint = sub.endpoint;
      await sub.unsubscribe();
      await fetch('/api/push/unsubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint }),
      }).catch(() => {});
    }
    return { ok: true, message: 'ปิดรับการแจ้งเตือนบนเครื่องนี้แล้ว' };
  } catch (err: any) {
    return { ok: false, message: String(err?.message || err) };
  }
}

export async function sendBroadcastPushNotification(params: {
  adminKey: string;
  title: string;
  body: string;
  url?: string;
}): Promise<{
  ok: boolean;
  sent?: number;
  failed?: number;
  pruned?: number;
  total?: number;
  error?: string;
}> {
  const res = await fetch('/api/push/broadcast', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Push-Admin-Key': params.adminKey.trim(),
    },
    body: JSON.stringify({
      title: params.title.trim(),
      body: params.body.trim(),
      url: params.url || '/',
    }),
  });
  const json = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    sent?: number;
    failed?: number;
    pruned?: number;
    total?: number;
    error?: string;
  };
  if (!res.ok || !json.ok) {
    return { ok: false, error: json.error || `ส่งแจ้งเตือนไม่สำเร็จ (${res.status})` };
  }
  return {
    ok: true,
    sent: json.sent ?? 0,
    failed: json.failed ?? 0,
    pruned: json.pruned ?? 0,
    total: json.total ?? 0,
  };
}

export function isLatestReleaseDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISSED_RELEASE_KEY) === LATEST_RELEASE_ID;
  } catch {
    return false;
  }
}

export function dismissLatestRelease(): void {
  try {
    localStorage.setItem(DISMISSED_RELEASE_KEY, LATEST_RELEASE_ID);
  } catch {
    // ignore
  }
}
