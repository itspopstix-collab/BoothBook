/**
 * BoothBook Cloudflare Worker — Hardened Payment Vault & Gateway Proxy (Stateless AES-256-GCM)
 *
 * Security model:
 * - Master key `PAYMENT_ENC_KEY` lives ONLY in Cloudflare Worker Secrets.
 * - Strict Origin check: allows same-origin web app + Capacitor iOS/Android origins
 *   (`capacitor://localhost`, `https://localhost`, `http://localhost`) for App Store / Play Store.
 * - Per-IP rate limiting on `/api/payment/*` endpoints + strict amount bounds (1 - 500,000 THB).
 * - All gateway parameters (`brand`, `environment`, `secretKey`, `merchantId`, `terminalId`, `beamMode`)
 *   are bound inside the AES-256-GCM ciphertext (`v2.<iv>.<ciphertext>`) so they cannot be tampered with.
 * - Opn QR `download_uri` enforces HTTPS + `omise.co`/`opn.ooo` host allowlist + `redirect: 'manual'`.
 * - 2C2P JWT responses are cryptographically verified with HS256 before trusting payload.
 */

import {
  hashEndpointKey,
  sendWebPushNotification,
  StoredPushSubscription,
} from './webPush';

interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string; cursor?: string }): Promise<{
    keys: { name: string }[];
    list_complete: boolean;
    cursor?: string;
  }>;
}

export interface Env {
  ASSETS: AssetsBinding;
  PAYMENT_ENC_KEY?: string;
  PUSH_SUBSCRIPTIONS?: KVNamespaceLike;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  PUSH_ADMIN_KEY?: string;
}

type PaymentGatewayBrand = 'beam' | 'opn' | 'stripe' | '2c2p';
type PaymentEnvironment = 'sandbox' | 'production';
type BeamPaymentMode = 'bolt_terminal' | 'screen_qr';

interface EncryptedSecretPayload {
  brand: PaymentGatewayBrand;
  environment: PaymentEnvironment;
  secretKey: string;
  merchantId?: string;
  terminalId?: string;
  beamMode?: BeamPaymentMode;
  encryptedAt: string;
}

interface CreateChargeResult {
  chargeId: string;
  status: 'pending' | 'succeeded' | 'failed';
  mode: 'qr' | 'terminal';
  qrImageUrl?: string;
  qrPayload?: string;
  message?: string;
}

const TOKEN_PREFIX_V2 = 'v2';
const TOKEN_PREFIX_V1 = 'v1';
const MIN_AMOUNT_BAHT = 1;
const MAX_AMOUNT_BAHT = 500_000;

// In-memory per-isolate rate limit buckets (resets every 60s window)
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(key: string, maxPerMinute: number): boolean {
  const now = Date.now();
  const bucket = rateBuckets.get(key);
  if (!bucket || now >= bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
    if (rateBuckets.size > 2000) {
      for (const [k, v] of rateBuckets.entries()) {
        if (now >= v.resetAt) rateBuckets.delete(k);
      }
    }
    return true;
  }
  if (bucket.count >= maxPerMinute) return false;
  bucket.count += 1;
  return true;
}

function getAllowedCorsOrigin(request: Request, url: URL): string | null {
  const origin = request.headers.get('Origin');
  if (!origin) {
    // Allow direct same-origin GET/POST without Origin only if Referer matches (or for /health)
    const referer = request.headers.get('Referer');
    if (!referer) return null;
    try {
      const refUrl = new URL(referer);
      if (refUrl.origin === url.origin) return url.origin;
    } catch {
      return null;
    }
    return null;
  }

  if (origin === url.origin) return origin;
  // Capacitor iOS / Android native app WebView origins + local dev
  if (
    origin === 'capacitor://localhost' ||
    origin === 'ionic://localhost' ||
    origin === 'https://localhost' ||
    origin === 'http://localhost' ||
    origin.startsWith('http://localhost:') ||
    origin.startsWith('http://127.0.0.1:')
  ) {
    return origin;
  }
  return null;
}

function jsonResponse(body: unknown, status = 200, corsOrigin?: string | null): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };
  if (corsOrigin) {
    headers['Access-Control-Allow-Origin'] = corsOrigin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
  }
  return new Response(JSON.stringify(body), { status, headers });
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function deriveAesKey(masterSecret: string): Promise<CryptoKey> {
  const raw = new TextEncoder().encode(masterSecret);
  const hash = await crypto.subtle.digest('SHA-256', raw);
  return crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function encryptSecrets(masterSecret: string, payload: EncryptedSecretPayload): Promise<string> {
  const key = await deriveAesKey(masterSecret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext)
  );
  return `${TOKEN_PREFIX_V2}.${bytesToBase64Url(iv)}.${bytesToBase64Url(ciphertext)}`;
}

async function decryptSecrets(masterSecret: string, token: string): Promise<EncryptedSecretPayload> {
  const parts = token.split('.');
  if (parts.length !== 3 || (parts[0] !== TOKEN_PREFIX_V2 && parts[0] !== TOKEN_PREFIX_V1)) {
    throw new Error('รูปแบบข้อมูลที่เข้ารหัสไม่ถูกต้อง');
  }
  const key = await deriveAesKey(masterSecret);
  const iv = base64UrlToBytes(parts[1]);
  const ciphertext = base64UrlToBytes(parts[2]);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return JSON.parse(new TextDecoder().decode(plaintext)) as EncryptedSecretPayload;
}

async function signHs256Jwt(payloadObj: Record<string, unknown>, secret: string): Promise<string> {
  const headerB64 = bytesToBase64Url(new TextEncoder().encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const payloadB64 = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payloadObj)));
  const signingInput = `${headerB64}.${payloadB64}`;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signingInput)));
  return `${signingInput}.${bytesToBase64Url(sig)}`;
}

async function verifyAndDecodeHs256Jwt(jwt: string, secret: string): Promise<Record<string, any>> {
  const parts = jwt.split('.');
  if (parts.length !== 3) throw new Error('Invalid JWT structure');
  const signingInput = `${parts[0]}.${parts[1]}`;
  const providedSig = base64UrlToBytes(parts[2]);
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const expectedSig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signingInput))
  );
  if (!constantTimeEqual(providedSig, expectedSig)) {
    throw new Error('2C2P JWT signature verification failed');
  }
  const bytes = base64UrlToBytes(parts[1]);
  return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, any>;
}

function isTrustedOpnQrUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'omise.co' ||
      host.endsWith('.omise.co') ||
      host === 'opn.ooo' ||
      host.endsWith('.opn.ooo')
    );
  } catch {
    return false;
  }
}

function makeKeyHint(secret: string): string {
  const trimmed = secret.trim();
  if (trimmed.length <= 4) return '••••';
  return `••••${trimmed.slice(-4)}`;
}

function isValidBrand(v: unknown): v is PaymentGatewayBrand {
  return v === 'beam' || v === 'opn' || v === 'stripe' || v === '2c2p';
}

function isValidEnvironment(v: unknown): v is PaymentEnvironment {
  return v === 'sandbox' || v === 'production';
}

// ---------------------------------------------------------------------------
// Gateway adapters (all run strictly inside Worker memory)
// ---------------------------------------------------------------------------

function getBeamBaseUrl(env: PaymentEnvironment): string {
  return env === 'production'
    ? 'https://api.beamcheckout.com'
    : 'https://playground.api.beamcheckout.com';
}

async function createBeamCharge(args: {
  environment: PaymentEnvironment;
  beamMode: BeamPaymentMode;
  merchantId: string;
  secretKey: string;
  terminalId?: string;
  amountBaht: number;
  orderId: string;
}): Promise<CreateChargeResult> {
  const baseUrl = getBeamBaseUrl(args.environment);
  const authHeader = `Basic ${btoa(`${args.merchantId}:${args.secretKey}`)}`;
  const amountSatang = Math.round(args.amountBaht * 100);

  if (args.beamMode === 'bolt_terminal') {
    if (!args.terminalId) {
      throw new Error('กรุณากรอก Terminal ID ของเครื่อง Beam Bolt+ ในหน้า Settings → Payment');
    }
    const res = await fetch(`${baseUrl}/api/v1/bolt-intents`, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: amountSatang,
        currency: 'THB',
        referenceId: args.orderId,
        mode: {
          type: 'PAIRING',
          pairing: {
            terminalId: args.terminalId,
          },
        },
        paymentMethod: {
          paymentMethodType: 'QR_PROMPT_PAY',
        },
      }),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!res.ok) {
      throw new Error(data?.message || data?.error?.message || `Beam Bolt+ API error (${res.status})`);
    }
    const chargeId = String(data.boltIntentId || data.id || data.chargeId || '');
    if (!chargeId) {
      throw new Error('Beam Bolt+ ไม่ได้ส่งรหัสธุรกรรมกลับมา');
    }
    return {
      chargeId,
      status: 'pending',
      mode: 'terminal',
      message: `ส่งยอดไปยังเครื่อง Beam Bolt+ (${args.terminalId}) แล้ว`,
    };
  }

  // Screen Dynamic QR via Beam Charges API
  const res = await fetch(`${baseUrl}/api/v1/charges`, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: amountSatang,
      currency: 'THB',
      referenceId: args.orderId,
      paymentMethod: {
        paymentMethodType: 'QR_PROMPT_PAY',
      },
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    throw new Error(data?.message || data?.error?.message || `Beam API error (${res.status})`);
  }
  const chargeId = String(data.chargeId || data.id || '');
  if (!chargeId) {
    throw new Error('Beam ไม่ได้ส่ง chargeId กลับมา');
  }
  const b64Img =
    data.encodedImage?.imageBase64Encoded ||
    data.qrCode?.imageBase64Encoded ||
    data.actionRequired?.encodedImage?.imageBase64Encoded;
  const qrPayload =
    data.qrCode?.rawData ||
    data.actionRequired?.rawData ||
    data.encodedImage?.rawData ||
    undefined;

  return {
    chargeId,
    status: 'pending',
    mode: 'qr',
    qrImageUrl: b64Img
      ? b64Img.startsWith('data:')
        ? b64Img
        : `data:image/png;base64,${b64Img}`
      : undefined,
    qrPayload,
  };
}

async function pollBeamStatus(args: {
  environment: PaymentEnvironment;
  beamMode: BeamPaymentMode;
  merchantId: string;
  secretKey: string;
  chargeId: string;
}): Promise<{ status: 'pending' | 'succeeded' | 'failed'; rawStatus: string }> {
  const baseUrl = getBeamBaseUrl(args.environment);
  const authHeader = `Basic ${btoa(`${args.merchantId}:${args.secretKey}`)}`;
  const endpoint =
    args.beamMode === 'bolt_terminal'
      ? `${baseUrl}/api/v1/bolt-intents/${encodeURIComponent(args.chargeId)}`
      : `${baseUrl}/api/v1/charges/${encodeURIComponent(args.chargeId)}`;

  const res = await fetch(endpoint, {
    method: 'GET',
    headers: { Authorization: authHeader },
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    throw new Error(data?.message || `ตรวจสอบสถานะ Beam ไม่สำเร็จ (${res.status})`);
  }
  const raw = String(data.status || data.chargeStatus || 'PENDING').toUpperCase();
  if (raw === 'SUCCEEDED' || raw === 'PAID' || raw === 'COMPLETED' || raw === 'SUCCESS') {
    return { status: 'succeeded', rawStatus: raw };
  }
  if (raw === 'FAILED' || raw === 'EXPIRED' || raw === 'CANCELLED' || raw === 'CANCELED') {
    return { status: 'failed', rawStatus: raw };
  }
  return { status: 'pending', rawStatus: raw };
}

async function createOpnCharge(args: {
  secretKey: string;
  amountBaht: number;
  orderId: string;
}): Promise<CreateChargeResult> {
  const authHeader = `Basic ${btoa(`${args.secretKey}:`)}`;
  const amountSatang = Math.round(args.amountBaht * 100);

  // 1. Create PromptPay Source
  const srcParams = new URLSearchParams({
    type: 'promptpay',
    amount: String(amountSatang),
    currency: 'THB',
  });
  const srcRes = await fetch('https://api.omise.co/sources', {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: srcParams.toString(),
  });
  const srcData = (await srcRes.json().catch(() => ({}))) as Record<string, any>;
  if (!srcRes.ok || !srcData.id) {
    throw new Error(srcData?.message || `Opn (Omise) สร้าง Source ไม่สำเร็จ (${srcRes.status})`);
  }

  // 2. Create Charge
  const chgParams = new URLSearchParams({
    amount: String(amountSatang),
    currency: 'thb',
    source: String(srcData.id),
    description: `BoothBook Order #${args.orderId}`,
    'metadata[orderId]': args.orderId,
  });
  const chgRes = await fetch('https://api.omise.co/charges', {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: chgParams.toString(),
  });
  const chgData = (await chgRes.json().catch(() => ({}))) as Record<string, any>;
  if (!chgRes.ok || !chgData.id) {
    throw new Error(chgData?.message || `Opn (Omise) สร้าง Charge ไม่สำเร็จ (${chgRes.status})`);
  }

  // Fetch QR image with Basic Auth ONLY if host is trusted omise.co/opn.ooo and disable redirects
  let qrImageUrl: string | undefined;
  const downloadUri: string | undefined = chgData.source?.scannable_code?.image?.download_uri;
  if (downloadUri && isTrustedOpnQrUrl(downloadUri)) {
    try {
      const imgRes = await fetch(downloadUri, {
        headers: { Authorization: authHeader },
        redirect: 'manual',
      });
      if (imgRes.ok) {
        const ct = imgRes.headers.get('content-type') || 'image/svg+xml';
        const buf = new Uint8Array(await imgRes.arrayBuffer());
        qrImageUrl = `data:${ct};base64,${bytesToBase64(buf)}`;
      }
    } catch {
      qrImageUrl = undefined;
    }
  }

  return {
    chargeId: String(chgData.id),
    status: chgData.status === 'successful' ? 'succeeded' : 'pending',
    mode: 'qr',
    qrImageUrl,
  };
}

async function pollOpnStatus(args: {
  secretKey: string;
  chargeId: string;
}): Promise<{ status: 'pending' | 'succeeded' | 'failed'; rawStatus: string }> {
  const authHeader = `Basic ${btoa(`${args.secretKey}:`)}`;
  const res = await fetch(`https://api.omise.co/charges/${encodeURIComponent(args.chargeId)}`, {
    method: 'GET',
    headers: { Authorization: authHeader },
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    throw new Error(data?.message || `ตรวจสอบสถานะ Opn ไม่สำเร็จ (${res.status})`);
  }
  const raw = String(data.status || 'pending').toLowerCase();
  if (raw === 'successful') return { status: 'succeeded', rawStatus: raw };
  if (raw === 'failed' || raw === 'expired' || raw === 'reversed') {
    return { status: 'failed', rawStatus: raw };
  }
  return { status: 'pending', rawStatus: raw };
}

async function createStripeCharge(args: {
  secretKey: string;
  amountBaht: number;
  orderId: string;
}): Promise<CreateChargeResult> {
  const amountSatang = Math.round(args.amountBaht * 100);
  const params = new URLSearchParams({
    amount: String(amountSatang),
    currency: 'thb',
    'payment_method_types[0]': 'promptpay',
    confirm: 'true',
    'payment_method_data[type]': 'promptpay',
    'payment_method_data[billing_details][email]': 'pos@boothbook.app',
    description: `BoothBook Order #${args.orderId}`,
    'metadata[orderId]': args.orderId,
  });

  const res = await fetch('https://api.stripe.com/v1/payment_intents', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${args.secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params.toString(),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok || !data.id) {
    throw new Error(data?.error?.message || `Stripe สร้าง PromptPay QR ไม่สำเร็จ (${res.status})`);
  }
  const qr = data.next_action?.promptpay_display_qr_code;
  return {
    chargeId: String(data.id),
    status: data.status === 'succeeded' ? 'succeeded' : 'pending',
    mode: 'qr',
    qrImageUrl: qr?.image_url_png || qr?.image_url_svg || undefined,
    qrPayload: qr?.data || undefined,
  };
}

async function pollStripeStatus(args: {
  secretKey: string;
  chargeId: string;
}): Promise<{ status: 'pending' | 'succeeded' | 'failed'; rawStatus: string }> {
  const res = await fetch(
    `https://api.stripe.com/v1/payment_intents/${encodeURIComponent(args.chargeId)}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${args.secretKey}` },
    }
  );
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    throw new Error(data?.error?.message || `ตรวจสอบสถานะ Stripe ไม่สำเร็จ (${res.status})`);
  }
  const raw = String(data.status || 'requires_action').toLowerCase();
  if (raw === 'succeeded') return { status: 'succeeded', rawStatus: raw };
  if (raw === 'canceled') return { status: 'failed', rawStatus: raw };
  return { status: 'pending', rawStatus: raw };
}

async function create2c2pCharge(args: {
  environment: PaymentEnvironment;
  merchantId: string;
  secretKey: string;
  amountBaht: number;
  orderId: string;
}): Promise<CreateChargeResult> {
  const baseUrl =
    args.environment === 'production'
      ? 'https://pgw.2c2p.com/payment/4.3'
      : 'https://sandbox-pgw.2c2p.com/payment/4.3';
  const invoiceNo = args.orderId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 20) || String(Date.now());
  const tokenJwt = await signHs256Jwt(
    {
      merchantID: args.merchantId,
      invoiceNo,
      description: `BoothBook Order #${args.orderId}`,
      amount: Number(args.amountBaht.toFixed(2)),
      currencyCode: 'THB',
      paymentChannel: ['PPQR'],
    },
    args.secretKey
  );

  const tokenRes = await fetch(`${baseUrl}/paymentToken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ payload: tokenJwt }),
  });
  const tokenJson = (await tokenRes.json().catch(() => ({}))) as Record<string, any>;
  if (!tokenRes.ok || !tokenJson.payload) {
    throw new Error(tokenJson?.respDesc || `2C2P สร้าง Payment Token ไม่สำเร็จ (${tokenRes.status})`);
  }
  const decoded = await verifyAndDecodeHs256Jwt(String(tokenJson.payload), args.secretKey);
  if (decoded.respCode !== '0000' || !decoded.paymentToken) {
    throw new Error(decoded.respDesc || `2C2P ปฏิเสธคำขอ (${decoded.respCode || 'unknown'})`);
  }

  const doPayRes = await fetch(`${baseUrl}/payment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      paymentToken: decoded.paymentToken,
      payment: {
        code: { channelCode: 'PPQR' },
        data: { name: 'BoothBook Customer' },
      },
    }),
  });
  const doPayJson = (await doPayRes.json().catch(() => ({}))) as Record<string, any>;
  if (!doPayRes.ok) {
    throw new Error(doPayJson?.respDesc || `2C2P สร้าง PromptPay QR ไม่สำเร็จ (${doPayRes.status})`);
  }

  return {
    chargeId: invoiceNo,
    status: 'pending',
    mode: 'qr',
    qrPayload: typeof doPayJson.data === 'string' ? doPayJson.data : undefined,
  };
}

async function poll2c2pStatus(args: {
  environment: PaymentEnvironment;
  merchantId: string;
  secretKey: string;
  chargeId: string;
}): Promise<{ status: 'pending' | 'succeeded' | 'failed'; rawStatus: string }> {
  const baseUrl =
    args.environment === 'production'
      ? 'https://pgw.2c2p.com/payment/4.3'
      : 'https://sandbox-pgw.2c2p.com/payment/4.3';
  const jwt = await signHs256Jwt(
    {
      merchantID: args.merchantId,
      invoiceNo: args.chargeId,
      locale: 'en',
    },
    args.secretKey
  );
  const res = await fetch(`${baseUrl}/paymentInquiry`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ payload: jwt }),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok || !json.payload) {
    throw new Error(json?.respDesc || `ตรวจสอบสถานะ 2C2P ไม่สำเร็จ (${res.status})`);
  }
  const decoded = await verifyAndDecodeHs256Jwt(String(json.payload), args.secretKey);
  const code = String(decoded.respCode || '');
  if (code === '0000') return { status: 'succeeded', rawStatus: code };
  if (code === '0001' || code === '1005' || code === '2001') return { status: 'pending', rawStatus: code };
  return { status: 'failed', rawStatus: code || 'FAILED' };
}

// ---------------------------------------------------------------------------
// Main Worker Fetch Handler
// ---------------------------------------------------------------------------

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // Handle CORS preflight for Capacitor native apps & local dev
    if (
      (url.pathname.startsWith('/api/payment/') || url.pathname.startsWith('/api/push/')) &&
      request.method === 'OPTIONS'
    ) {
      const corsOrigin = getAllowedCorsOrigin(request, url);
      if (!corsOrigin) {
        return jsonResponse({ ok: false, error: 'Origin not allowed' }, 403);
      }
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': corsOrigin,
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, X-Push-Admin-Key',
          'Access-Control-Max-Age': '86400',
          Vary: 'Origin',
        },
      });
    }

    // -----------------------------------------------------------------------
    // Web Push Notification Endpoints (/api/push/*)
    // -----------------------------------------------------------------------
    if (url.pathname === '/api/push/config' && request.method === 'GET') {
      const corsOrigin = getAllowedCorsOrigin(request, url);
      const vapidPublicKey = env.VAPID_PUBLIC_KEY?.trim() || null;
      const configured = Boolean(
        vapidPublicKey && env.VAPID_PRIVATE_KEY?.trim() && env.PUSH_SUBSCRIPTIONS
      );
      return jsonResponse(
        {
          ok: true,
          configured,
          vapidPublicKey,
        },
        200,
        corsOrigin
      );
    }

    if (url.pathname.startsWith('/api/push/') && request.method === 'POST') {
      const corsOrigin = getAllowedCorsOrigin(request, url);
      if (!corsOrigin) {
        return jsonResponse({ ok: false, error: 'Origin not allowed' }, 403);
      }
      const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';

      if (url.pathname === '/api/push/subscribe') {
        if (!checkRateLimit(`push-sub:${clientIp}`, 20)) {
          return jsonResponse({ ok: false, error: 'ส่งคำขอถี่เกินไป' }, 429, corsOrigin);
        }
        if (!env.PUSH_SUBSCRIPTIONS) {
          return jsonResponse(
            {
              ok: false,
              error: 'ยังไม่ได้ผูก KV Binding ชื่อ PUSH_SUBSCRIPTIONS บน Cloudflare Worker',
            },
            503,
            corsOrigin
          );
        }
        let body: Record<string, any>;
        try {
          body = (await request.json()) as Record<string, any>;
        } catch {
          return jsonResponse({ ok: false, error: 'JSON ไม่ถูกต้อง' }, 400, corsOrigin);
        }
        const endpoint = typeof body?.endpoint === 'string' ? body.endpoint.trim() : '';
        const p256dh = typeof body?.keys?.p256dh === 'string' ? body.keys.p256dh.trim() : '';
        const auth = typeof body?.keys?.auth === 'string' ? body.keys.auth.trim() : '';
        if (!endpoint.startsWith('https://') || !p256dh || !auth) {
          return jsonResponse(
            { ok: false, error: 'ข้อมูล Push Subscription ไม่ครบถ้วน' },
            400,
            corsOrigin
          );
        }
        const record: StoredPushSubscription = {
          endpoint,
          keys: { p256dh, auth },
          userAgent: typeof body.userAgent === 'string' ? body.userAgent.slice(0, 180) : undefined,
          updatedAt: new Date().toISOString(),
        };
        const kvKey = await hashEndpointKey(endpoint);
        await env.PUSH_SUBSCRIPTIONS.put(kvKey, JSON.stringify(record));
        return jsonResponse({ ok: true }, 200, corsOrigin);
      }

      if (url.pathname === '/api/push/unsubscribe') {
        if (!env.PUSH_SUBSCRIPTIONS) {
          return jsonResponse({ ok: true }, 200, corsOrigin);
        }
        let body: Record<string, any>;
        try {
          body = (await request.json()) as Record<string, any>;
        } catch {
          return jsonResponse({ ok: false, error: 'JSON ไม่ถูกต้อง' }, 400, corsOrigin);
        }
        const endpoint = typeof body?.endpoint === 'string' ? body.endpoint.trim() : '';
        if (endpoint) {
          const kvKey = await hashEndpointKey(endpoint);
          await env.PUSH_SUBSCRIPTIONS.delete(kvKey);
        }
        return jsonResponse({ ok: true }, 200, corsOrigin);
      }

      if (url.pathname === '/api/push/broadcast') {
        if (!checkRateLimit(`push-bcast:${clientIp}`, 5)) {
          return jsonResponse({ ok: false, error: 'ส่งประกาศถี่เกินไป รอสักครู่' }, 429, corsOrigin);
        }
        const expectedAdminKey = env.PUSH_ADMIN_KEY?.trim() || '';
        const providedAdminKey = (request.headers.get('X-Push-Admin-Key') || '').trim();
        if (!expectedAdminKey || !providedAdminKey || providedAdminKey !== expectedAdminKey) {
          return jsonResponse(
            { ok: false, error: 'รหัส Admin Key ไม่ถูกต้อง หรือยังไม่ได้ตั้งค่า PUSH_ADMIN_KEY' },
            401,
            corsOrigin
          );
        }
        const vapidPublicKey = env.VAPID_PUBLIC_KEY?.trim();
        const vapidPrivateKey = env.VAPID_PRIVATE_KEY?.trim();
        if (!env.PUSH_SUBSCRIPTIONS || !vapidPublicKey || !vapidPrivateKey) {
          return jsonResponse(
            {
              ok: false,
              error:
                'ยังตั้งค่า Push ไม่ครบ (ต้องมี PUSH_SUBSCRIPTIONS KV + VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY)',
            },
            503,
            corsOrigin
          );
        }
        let body: Record<string, any>;
        try {
          body = (await request.json()) as Record<string, any>;
        } catch {
          return jsonResponse({ ok: false, error: 'JSON ไม่ถูกต้อง' }, 400, corsOrigin);
        }
        const title =
          typeof body.title === 'string' && body.title.trim()
            ? body.title.trim().slice(0, 120)
            : '🎉 BoothBook อัปเดตเวอร์ชันใหม่แล้ว!';
        const messageBody =
          typeof body.body === 'string' && body.body.trim()
            ? body.body.trim().slice(0, 300)
            : 'เปิดแอปเพื่อดูรายละเอียดเพิ่มเติม';
        const targetUrl =
          typeof body.url === 'string' && body.url.startsWith('/') ? body.url : '/';

        // List all stored subscriptions from KV
        const allKeys: string[] = [];
        let cursor: string | undefined;
        do {
          const listRes = await env.PUSH_SUBSCRIPTIONS.list({ prefix: 'sub:', cursor });
          for (const k of listRes.keys) allKeys.push(k.name);
          cursor = listRes.list_complete ? undefined : listRes.cursor;
        } while (cursor);

        let sent = 0;
        let failed = 0;
        let pruned = 0;
        const subject = env.VAPID_SUBJECT?.trim() || 'mailto:admin@boothbook.app';

        for (const kvKey of allKeys) {
          const raw = await env.PUSH_SUBSCRIPTIONS.get(kvKey);
          if (!raw) continue;
          try {
            const sub = JSON.parse(raw) as StoredPushSubscription;
            const res = await sendWebPushNotification(
              sub,
              { title, body: messageBody, url: targetUrl },
              vapidPublicKey,
              vapidPrivateKey,
              subject
            );
            if (res.ok) {
              sent += 1;
            } else if (res.expired) {
              pruned += 1;
              await env.PUSH_SUBSCRIPTIONS.delete(kvKey);
            } else {
              failed += 1;
            }
          } catch {
            failed += 1;
          }
        }

        return jsonResponse(
          { ok: true, total: allKeys.length, sent, failed, pruned },
          200,
          corsOrigin
        );
      }

      return jsonResponse({ ok: false, error: 'ไม่พบ Push API endpoint ที่ระบุ' }, 404, corsOrigin);
    }

    // Health check for Payment Vault encryption readiness
    if (url.pathname === '/api/payment/health' && request.method === 'GET') {
      const corsOrigin = getAllowedCorsOrigin(request, url);
      return jsonResponse(
        {
          ok: true,
          encryptionReady: Boolean(env.PAYMENT_ENC_KEY && env.PAYMENT_ENC_KEY.trim().length >= 16),
        },
        200,
        corsOrigin
      );
    }

    // All mutating/payment POST endpoints require an allowed Origin (same-origin web or Capacitor native)
    if (url.pathname.startsWith('/api/payment/') && request.method === 'POST') {
      const corsOrigin = getAllowedCorsOrigin(request, url);
      if (!corsOrigin) {
        return jsonResponse(
          { ok: false, error: 'ไม่อนุญาตให้เรียก Payment API จากโดเมนภายนอก' },
          403
        );
      }

      const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';

      // Encrypt payment gateway credentials + bound config with AES-256-GCM
      if (url.pathname === '/api/payment/encrypt') {
        if (!checkRateLimit(`enc:${clientIp}`, 15)) {
          return jsonResponse(
            { ok: false, error: 'ส่งคำขอถี่เกินไป กรุณารอ 1 นาทีแล้วลองใหม่' },
            429,
            corsOrigin
          );
        }

        const masterKey = env.PAYMENT_ENC_KEY?.trim();
        if (!masterKey || masterKey.length < 16) {
          return jsonResponse(
            {
              ok: false,
              error:
                'ยังไม่ได้ตั้งค่า PAYMENT_ENC_KEY บน Cloudflare Worker (กรุณาเพิ่ม Secret PAYMENT_ENC_KEY ใน Cloudflare Dashboard)',
            },
            503,
            corsOrigin
          );
        }

        let body: Record<string, unknown>;
        try {
          body = (await request.json()) as Record<string, unknown>;
        } catch {
          return jsonResponse({ ok: false, error: 'รูปแบบข้อมูล JSON ไม่ถูกต้อง' }, 400, corsOrigin);
        }

        const brand = body.gatewayBrand;
        const environment = body.environment;
        const secretKey = typeof body.secretKey === 'string' ? body.secretKey.trim() : '';
        const merchantId = typeof body.merchantId === 'string' ? body.merchantId.trim() : undefined;
        const terminalId = typeof body.terminalId === 'string' ? body.terminalId.trim() : undefined;
        const beamMode: BeamPaymentMode | undefined =
          body.beamMode === 'screen_qr'
            ? 'screen_qr'
            : body.beamMode === 'bolt_terminal'
              ? 'bolt_terminal'
              : undefined;

        if (!isValidBrand(brand)) {
          return jsonResponse({ ok: false, error: 'ผู้ให้บริการ Payment Gateway ไม่ถูกต้อง' }, 400, corsOrigin);
        }
        if (!isValidEnvironment(environment)) {
          return jsonResponse({ ok: false, error: 'สภาพแวดล้อม (Sandbox/Production) ไม่ถูกต้อง' }, 400, corsOrigin);
        }
        if (!secretKey) {
          return jsonResponse({ ok: false, error: 'กรุณากรอก API Key / Secret Key ก่อนบันทึก' }, 400, corsOrigin);
        }

        // Validate Opn key prefix matches environment
        if (brand === 'opn') {
          if (environment === 'sandbox' && secretKey.startsWith('skey_live_')) {
            return jsonResponse(
              { ok: false, error: 'เลือกโหมด Sandbox / Test แต่กรอก Live Key (skey_live_)' },
              400,
              corsOrigin
            );
          }
          if (environment === 'production' && secretKey.startsWith('skey_test_')) {
            return jsonResponse(
              { ok: false, error: 'เลือกโหมด Production / Live แต่กรอก Test Key (skey_test_)' },
              400,
              corsOrigin
            );
          }
        }

        try {
          const encryptedAt = new Date().toISOString();
          const encryptedCredentials = await encryptSecrets(masterKey, {
            brand,
            environment,
            secretKey,
            merchantId: merchantId || undefined,
            terminalId: terminalId || undefined,
            beamMode,
            encryptedAt,
          });

          return jsonResponse(
            {
              ok: true,
              encryptedCredentials,
              keyHint: makeKeyHint(secretKey),
              encryptedAt,
            },
            200,
            corsOrigin
          );
        } catch {
          return jsonResponse({ ok: false, error: 'เข้ารหัสคีย์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' }, 500, corsOrigin);
        }
      }

      // Create EDC / Dynamic QR Charge via selected Payment Gateway
      if (url.pathname === '/api/payment/create') {
        if (!checkRateLimit(`create:${clientIp}`, 30)) {
          return jsonResponse(
            { ok: false, error: 'ส่งคำสั่งสร้างรายการถี่เกินไป กรุณารอสักครู่' },
            429,
            corsOrigin
          );
        }

        const masterKey = env.PAYMENT_ENC_KEY?.trim();
        if (!masterKey || masterKey.length < 16) {
          return jsonResponse(
            { ok: false, error: 'ยังไม่ได้ตั้งค่า PAYMENT_ENC_KEY บน Cloudflare Worker' },
            503,
            corsOrigin
          );
        }

        let body: Record<string, any>;
        try {
          body = (await request.json()) as Record<string, any>;
        } catch {
          return jsonResponse({ ok: false, error: 'รูปแบบข้อมูลไม่ถูกต้อง' }, 400, corsOrigin);
        }

        const encryptedCredentials = String(body.encryptedCredentials || '');
        const amount = Number(body.amount || 0);
        const orderId = String(body.orderId || `ORD-${Date.now()}`).slice(0, 64);

        if (!encryptedCredentials) {
          return jsonResponse(
            { ok: false, error: 'ยังไม่ได้ตั้งค่า API Key ของ Payment Gateway (กรุณาไปที่ ตั้งค่า → Payment)' },
            400,
            corsOrigin
          );
        }
        if (!Number.isFinite(amount) || amount < MIN_AMOUNT_BAHT || amount > MAX_AMOUNT_BAHT) {
          return jsonResponse(
            { ok: false, error: `ยอดชำระเงินต้องอยู่ระหว่าง ${MIN_AMOUNT_BAHT} ถึง ${MAX_AMOUNT_BAHT.toLocaleString()} บาท` },
            400,
            corsOrigin
          );
        }

        let decrypted: EncryptedSecretPayload;
        try {
          decrypted = await decryptSecrets(masterKey, encryptedCredentials);
        } catch {
          return jsonResponse(
            { ok: false, error: 'ไม่สามารถถอดรหัสคีย์ได้ กรุณากรอกและบันทึกคีย์ใหม่ในหน้า ตั้งค่า → Payment' },
            400,
            corsOrigin
          );
        }

        // Use config bound inside AES-GCM ciphertext (with legacy v1 fallback only if unbound)
        const isV2 = encryptedCredentials.startsWith(`${TOKEN_PREFIX_V2}.`);
        const merchantId = isV2
          ? (decrypted.merchantId || '').trim()
          : (decrypted.merchantId || String(body.merchantId || '')).trim();
        const terminalId = isV2
          ? (decrypted.terminalId || '').trim()
          : (decrypted.terminalId || String(body.terminalId || '')).trim();
        const beamMode: BeamPaymentMode = isV2
          ? decrypted.beamMode || 'bolt_terminal'
          : decrypted.beamMode || (body.beamMode === 'screen_qr' ? 'screen_qr' : 'bolt_terminal');

        try {
          let result: CreateChargeResult;
          if (decrypted.brand === 'beam') {
            if (!merchantId) {
              return jsonResponse({ ok: false, error: 'ยังไม่ได้กรอก Merchant ID ของ Beam' }, 400, corsOrigin);
            }
            result = await createBeamCharge({
              environment: decrypted.environment,
              beamMode,
              merchantId,
              secretKey: decrypted.secretKey,
              terminalId: terminalId || undefined,
              amountBaht: amount,
              orderId,
            });
          } else if (decrypted.brand === 'opn') {
            result = await createOpnCharge({
              secretKey: decrypted.secretKey,
              amountBaht: amount,
              orderId,
            });
          } else if (decrypted.brand === 'stripe') {
            result = await createStripeCharge({
              secretKey: decrypted.secretKey,
              amountBaht: amount,
              orderId,
            });
          } else {
            if (!merchantId) {
              return jsonResponse({ ok: false, error: 'ยังไม่ได้กรอก Merchant ID ของ 2C2P' }, 400, corsOrigin);
            }
            result = await create2c2pCharge({
              environment: decrypted.environment,
              merchantId,
              secretKey: decrypted.secretKey,
              amountBaht: amount,
              orderId,
            });
          }

          return jsonResponse(
            {
              ok: true,
              brand: decrypted.brand,
              environment: decrypted.environment,
              ...result,
            },
            200,
            corsOrigin
          );
        } catch (err: any) {
          return jsonResponse(
            { ok: false, error: err?.message || 'เชื่อมต่อ Payment Gateway ไม่สำเร็จ' },
            502,
            corsOrigin
          );
        }
      }

      // Poll EDC / Dynamic QR Charge Status
      if (url.pathname === '/api/payment/status') {
        if (!checkRateLimit(`status:${clientIp}`, 90)) {
          return jsonResponse(
            { ok: false, error: 'ตรวจสอบสถานะถี่เกินไป กรุณารอสักครู่' },
            429,
            corsOrigin
          );
        }

        const masterKey = env.PAYMENT_ENC_KEY?.trim();
        if (!masterKey || masterKey.length < 16) {
          return jsonResponse(
            { ok: false, error: 'ยังไม่ได้ตั้งค่า PAYMENT_ENC_KEY บน Cloudflare Worker' },
            503,
            corsOrigin
          );
        }

        let body: Record<string, any>;
        try {
          body = (await request.json()) as Record<string, any>;
        } catch {
          return jsonResponse({ ok: false, error: 'รูปแบบข้อมูลไม่ถูกต้อง' }, 400, corsOrigin);
        }

        const encryptedCredentials = String(body.encryptedCredentials || '');
        const chargeId = String(body.chargeId || '').trim();

        if (!encryptedCredentials || !chargeId) {
          return jsonResponse({ ok: false, error: 'ข้อมูลสำหรับตรวจสอบสถานะไม่ครบถ้วน' }, 400, corsOrigin);
        }

        let decrypted: EncryptedSecretPayload;
        try {
          decrypted = await decryptSecrets(masterKey, encryptedCredentials);
        } catch {
          return jsonResponse({ ok: false, error: 'ไม่สามารถถอดรหัสคีย์ได้' }, 400, corsOrigin);
        }

        const isV2 = encryptedCredentials.startsWith(`${TOKEN_PREFIX_V2}.`);
        const merchantId = isV2
          ? (decrypted.merchantId || '').trim()
          : (decrypted.merchantId || String(body.merchantId || '')).trim();
        const beamMode: BeamPaymentMode = isV2
          ? decrypted.beamMode || 'bolt_terminal'
          : decrypted.beamMode || (body.beamMode === 'screen_qr' ? 'screen_qr' : 'bolt_terminal');

        try {
          let pollRes: { status: 'pending' | 'succeeded' | 'failed'; rawStatus: string };
          if (decrypted.brand === 'beam') {
            if (!merchantId) {
              return jsonResponse({ ok: false, error: 'ไม่พบ Merchant ID ของ Beam' }, 400, corsOrigin);
            }
            pollRes = await pollBeamStatus({
              environment: decrypted.environment,
              beamMode,
              merchantId,
              secretKey: decrypted.secretKey,
              chargeId,
            });
          } else if (decrypted.brand === 'opn') {
            pollRes = await pollOpnStatus({
              secretKey: decrypted.secretKey,
              chargeId,
            });
          } else if (decrypted.brand === 'stripe') {
            pollRes = await pollStripeStatus({
              secretKey: decrypted.secretKey,
              chargeId,
            });
          } else {
            if (!merchantId) {
              return jsonResponse({ ok: false, error: 'ไม่พบ Merchant ID ของ 2C2P' }, 400, corsOrigin);
            }
            pollRes = await poll2c2pStatus({
              environment: decrypted.environment,
              merchantId,
              secretKey: decrypted.secretKey,
              chargeId,
            });
          }

          return jsonResponse(
            {
              ok: true,
              chargeId,
              brand: decrypted.brand,
              ...pollRes,
            },
            200,
            corsOrigin
          );
        } catch (err: any) {
          return jsonResponse(
            { ok: false, error: err?.message || 'ตรวจสอบสถานะการชำระเงินไม่สำเร็จ' },
            502,
            corsOrigin
          );
        }
      }

      return jsonResponse({ ok: false, error: 'ไม่พบเส้นทาง Payment API นี้' }, 404, corsOrigin);
    }

    // All other routes are served by the SPA static assets
    return env.ASSETS.fetch(request);
  },
};
