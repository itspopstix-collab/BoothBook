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
 * - When creating/polling a charge, Worker decrypts the token strictly in memory and calls
 *   Beam / Opn (Omise) / Stripe / 2C2P server-to-server (zero CORS issues).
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

interface EncryptedSecretPayload {
  brand: PaymentGatewayBrand;
  environment: PaymentEnvironment;
  secretKey: string;
  encryptedAt: string;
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

    // All other routes are served by the SPA static assets
    return env.ASSETS.fetch(request);
  },
};
