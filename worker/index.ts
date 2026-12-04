/**
 * BoothBook Cloudflare Worker — Payment Vault & Gateway Proxy (Stateless AES-256-GCM)
 *
 * Security model:
 * - The master encryption key `PAYMENT_ENC_KEY` lives ONLY in Cloudflare Worker Secrets.
 * - Frontend sends plaintext API/Secret Key once to `POST /api/payment/encrypt` over HTTPS.
 * - Worker encrypts it with AES-256-GCM (random 12-byte IV) and returns an opaque token
 *   `v1.<iv>.<ciphertext>` + `keyHint` (e.g. `••••8f2a`).
 * - Frontend stores ONLY the opaque encrypted token in localStorage / Google Sheets.
 *   No plaintext secret key ever touches browser storage, DevTools, Sheets, or Backup JSON.
 * - When creating/polling a charge (`POST /api/payment/create`, `POST /api/payment/status`),
 *   Worker decrypts the token strictly in memory and calls Beam / Opn (Omise) / Stripe / 2C2P
 *   server-to-server (zero CORS issues, zero secrets in browser Network tab).
 */

interface AssetsBinding {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  ASSETS: AssetsBinding;
  PAYMENT_ENC_KEY?: string;
}

type PaymentGatewayBrand = 'beam' | 'opn' | 'stripe' | '2c2p';
type PaymentEnvironment = 'sandbox' | 'production';
type BeamPaymentMode = 'bolt_terminal' | 'screen_qr';

interface EncryptedSecretPayload {
  brand: PaymentGatewayBrand;
  environment: PaymentEnvironment;
  secretKey: string;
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

const TOKEN_PREFIX = 'v1';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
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
  return `${TOKEN_PREFIX}.${bytesToBase64Url(iv)}.${bytesToBase64Url(ciphertext)}`;
}

async function decryptSecrets(masterSecret: string, token: string): Promise<EncryptedSecretPayload> {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) {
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

function decodeJwtPayload(jwt: string): Record<string, any> {
  const parts = jwt.split('.');
  if (parts.length < 2) throw new Error('Invalid JWT response');
  const bytes = base64UrlToBytes(parts[1]);
  return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, any>;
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
        terminalId: args.terminalId,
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

  // Fetch QR image with Basic Auth and inline as data URI so browser can render it directly
  let qrImageUrl: string | undefined;
  const downloadUri: string | undefined = chgData.source?.scannable_code?.image?.download_uri;
  if (downloadUri) {
    try {
      const imgRes = await fetch(downloadUri, { headers: { Authorization: authHeader } });
      if (imgRes.ok) {
        const ct = imgRes.headers.get('content-type') || 'image/svg+xml';
        const buf = new Uint8Array(await imgRes.arrayBuffer());
        qrImageUrl = `data:${ct};base64,${bytesToBase64(buf)}`;
      }
    } catch {
      // Fallback to direct URI if inline fetch fails
      qrImageUrl = downloadUri;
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
  const decoded = decodeJwtPayload(String(tokenJson.payload));
  if (decoded.respCode !== '0000' || !decoded.paymentToken) {
    throw new Error(decoded.respDesc || `2C2P ปฏิเสธคำขอ (${decoded.respCode || 'unknown'})`);
  }

  // Request PPQR payload via doPayment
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
  const decoded = decodeJwtPayload(String(json.payload));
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

    // Health check for Payment Vault encryption readiness
    if (url.pathname === '/api/payment/health' && request.method === 'GET') {
      return jsonResponse({
        ok: true,
        encryptionReady: Boolean(env.PAYMENT_ENC_KEY && env.PAYMENT_ENC_KEY.trim().length >= 16),
      });
    }

    // Encrypt payment gateway secret key with AES-256-GCM using Cloudflare Secret
    if (url.pathname === '/api/payment/encrypt' && request.method === 'POST') {
      const masterKey = env.PAYMENT_ENC_KEY?.trim();
      if (!masterKey || masterKey.length < 16) {
        return jsonResponse(
          {
            ok: false,
            error:
              'ยังไม่ได้ตั้งค่า PAYMENT_ENC_KEY บน Cloudflare Worker (กรุณาเพิ่ม Secret PAYMENT_ENC_KEY ความยาวอย่างน้อย 16 ตัวอักษรใน Cloudflare Dashboard → Settings → Variables and Secrets)',
          },
          503
        );
      }

      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return jsonResponse({ ok: false, error: 'รูปแบบข้อมูล JSON ไม่ถูกต้อง' }, 400);
      }

      const brand = body.gatewayBrand;
      const environment = body.environment;
      const secretKey = typeof body.secretKey === 'string' ? body.secretKey.trim() : '';

      if (!isValidBrand(brand)) {
        return jsonResponse({ ok: false, error: 'ผู้ให้บริการ Payment Gateway ไม่ถูกต้อง' }, 400);
      }
      if (!isValidEnvironment(environment)) {
        return jsonResponse({ ok: false, error: 'สภาพแวดล้อม (Sandbox/Production) ไม่ถูกต้อง' }, 400);
      }
      if (!secretKey) {
        return jsonResponse({ ok: false, error: 'กรุณากรอก API Key / Secret Key ก่อนบันทึก' }, 400);
      }

      try {
        const encryptedAt = new Date().toISOString();
        const encryptedCredentials = await encryptSecrets(masterKey, {
          brand,
          environment,
          secretKey,
          encryptedAt,
        });

        return jsonResponse({
          ok: true,
          encryptedCredentials,
          keyHint: makeKeyHint(secretKey),
          encryptedAt,
        });
      } catch {
        return jsonResponse({ ok: false, error: 'เข้ารหัสคีย์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' }, 500);
      }
    }

    // Verify encrypted token is valid & decryptable on this Worker (never returns plaintext secret!)
    if (url.pathname === '/api/payment/verify-token' && request.method === 'POST') {
      const masterKey = env.PAYMENT_ENC_KEY?.trim();
      if (!masterKey || masterKey.length < 16) {
        return jsonResponse({ ok: false, error: 'ยังไม่ได้ตั้งค่า PAYMENT_ENC_KEY บน Cloudflare Worker' }, 503);
      }
      try {
        const body = (await request.json()) as { encryptedCredentials?: string };
        if (!body.encryptedCredentials) {
          return jsonResponse({ ok: false, error: 'ไม่พบข้อมูลคีย์ที่เข้ารหัส' }, 400);
        }
        const decoded = await decryptSecrets(masterKey, body.encryptedCredentials);
        return jsonResponse({
          ok: true,
          brand: decoded.brand,
          environment: decoded.environment,
          keyHint: makeKeyHint(decoded.secretKey),
          encryptedAt: decoded.encryptedAt,
        });
      } catch {
        return jsonResponse(
          { ok: false, error: 'ไม่สามารถถอดรหัสคีย์ได้ (อาจถูกเข้ารหัสจากกุญแจอื่น กรุณากรอกและบันทึกคีย์ใหม่อีกครั้ง)' },
          400
        );
      }
    }

    // Create EDC / Dynamic QR Charge via selected Payment Gateway
    if (url.pathname === '/api/payment/create' && request.method === 'POST') {
      const masterKey = env.PAYMENT_ENC_KEY?.trim();
      if (!masterKey || masterKey.length < 16) {
        return jsonResponse(
          { ok: false, error: 'ยังไม่ได้ตั้งค่า PAYMENT_ENC_KEY บน Cloudflare Worker' },
          503
        );
      }

      let body: Record<string, any>;
      try {
        body = (await request.json()) as Record<string, any>;
      } catch {
        return jsonResponse({ ok: false, error: 'รูปแบบข้อมูลไม่ถูกต้อง' }, 400);
      }

      const encryptedCredentials = String(body.encryptedCredentials || '');
      const amount = Number(body.amount || 0);
      const orderId = String(body.orderId || `ORD-${Date.now()}`);
      const merchantId = String(body.merchantId || '').trim();
      const terminalId = String(body.terminalId || '').trim();
      const beamMode: BeamPaymentMode = body.beamMode === 'screen_qr' ? 'screen_qr' : 'bolt_terminal';

      if (!encryptedCredentials) {
        return jsonResponse(
          { ok: false, error: 'ยังไม่ได้ตั้งค่า API Key ของ Payment Gateway (กรุณาไปที่ ตั้งค่า → Payment)' },
          400
        );
      }
      if (!Number.isFinite(amount) || amount <= 0) {
        return jsonResponse({ ok: false, error: 'ยอดชำระเงินต้องมากกว่า 0 บาท' }, 400);
      }

      let decrypted: EncryptedSecretPayload;
      try {
        decrypted = await decryptSecrets(masterKey, encryptedCredentials);
      } catch {
        return jsonResponse(
          { ok: false, error: 'ไม่สามารถถอดรหัสคีย์ได้ กรุณากรอกและบันทึกคีย์ใหม่ในหน้า ตั้งค่า → Payment' },
          400
        );
      }

      try {
        let result: CreateChargeResult;
        if (decrypted.brand === 'beam') {
          if (!merchantId) {
            return jsonResponse({ ok: false, error: 'ยังไม่ได้กรอก Merchant ID ของ Beam' }, 400);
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
            return jsonResponse({ ok: false, error: 'ยังไม่ได้กรอก Merchant ID ของ 2C2P' }, 400);
          }
          result = await create2c2pCharge({
            environment: decrypted.environment,
            merchantId,
            secretKey: decrypted.secretKey,
            amountBaht: amount,
            orderId,
          });
        }

        return jsonResponse({
          ok: true,
          brand: decrypted.brand,
          environment: decrypted.environment,
          ...result,
        });
      } catch (err: any) {
        return jsonResponse(
          { ok: false, error: err?.message || 'เชื่อมต่อ Payment Gateway ไม่สำเร็จ' },
          502
        );
      }
    }

    // Poll EDC / Dynamic QR Charge Status
    if (url.pathname === '/api/payment/status' && request.method === 'POST') {
      const masterKey = env.PAYMENT_ENC_KEY?.trim();
      if (!masterKey || masterKey.length < 16) {
        return jsonResponse(
          { ok: false, error: 'ยังไม่ได้ตั้งค่า PAYMENT_ENC_KEY บน Cloudflare Worker' },
          503
        );
      }

      let body: Record<string, any>;
      try {
        body = (await request.json()) as Record<string, any>;
      } catch {
        return jsonResponse({ ok: false, error: 'รูปแบบข้อมูลไม่ถูกต้อง' }, 400);
      }

      const encryptedCredentials = String(body.encryptedCredentials || '');
      const chargeId = String(body.chargeId || '').trim();
      const merchantId = String(body.merchantId || '').trim();
      const beamMode: BeamPaymentMode = body.beamMode === 'screen_qr' ? 'screen_qr' : 'bolt_terminal';

      if (!encryptedCredentials || !chargeId) {
        return jsonResponse({ ok: false, error: 'ข้อมูลสำหรับตรวจสอบสถานะไม่ครบถ้วน' }, 400);
      }

      let decrypted: EncryptedSecretPayload;
      try {
        decrypted = await decryptSecrets(masterKey, encryptedCredentials);
      } catch {
        return jsonResponse({ ok: false, error: 'ไม่สามารถถอดรหัสคีย์ได้' }, 400);
      }

      try {
        let pollRes: { status: 'pending' | 'succeeded' | 'failed'; rawStatus: string };
        if (decrypted.brand === 'beam') {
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
          pollRes = await poll2c2pStatus({
            environment: decrypted.environment,
            merchantId,
            secretKey: decrypted.secretKey,
            chargeId,
          });
        }

        return jsonResponse({
          ok: true,
          chargeId,
          brand: decrypted.brand,
          ...pollRes,
        });
      } catch (err: any) {
        return jsonResponse(
          { ok: false, error: err?.message || 'ตรวจสอบสถานะการชำระเงินไม่สำเร็จ' },
          502
        );
      }
    }

    // All other routes are served by the SPA static assets
    return env.ASSETS.fetch(request);
  },
};
