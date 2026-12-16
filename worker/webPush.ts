/**
 * Pure Web Crypto RFC 8291 (aes128gcm) + RFC 8292 (VAPID ES256) Web Push sender
 * Designed for Cloudflare Workers with zero external npm dependencies.
 */

export interface StoredPushSubscription {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  userAgent?: string;
  updatedAt: string;
}

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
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

function concatBytes(...arrays: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

async function hkdf(
  salt: Uint8Array<ArrayBuffer>,
  ikm: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  length: number
): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    key,
    length * 8
  );
  return new Uint8Array(bits);
}

/**
 * Signs a VAPID JWT (RFC 8292) using raw base64url-encoded P-256 public (65B uncompressed)
 * and private (32B d) keys imported as JWK.
 */
async function createVapidAuthHeader(
  endpoint: string,
  vapidPublicKeyB64: string,
  vapidPrivateKeyB64: string,
  subject: string
): Promise<string> {
  const url = new URL(endpoint);
  const aud = `${url.protocol}//${url.host}`;
  const exp = Math.floor(Date.now() / 1000) + 12 * 60 * 60;

  const pubBytes = base64UrlToBytes(vapidPublicKeyB64);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error('Invalid VAPID_PUBLIC_KEY (expected 65-byte uncompressed P-256 key)');
  }
  const x = bytesToBase64Url(pubBytes.slice(1, 33));
  const y = bytesToBase64Url(pubBytes.slice(33, 65));

  const jwk: JsonWebKey = {
    kty: 'EC',
    crv: 'P-256',
    x,
    y,
    d: vapidPrivateKeyB64,
  };

  const signingKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  const enc = new TextEncoder();
  const headerB64 = bytesToBase64Url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payloadB64 = bytesToBase64Url(
    enc.encode(JSON.stringify({ aud, exp, sub: subject }))
  );
  const unsignedToken = `${headerB64}.${payloadB64}`;

  const sigBuffer = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signingKey,
    enc.encode(unsignedToken)
  );
  // Web Crypto ECDSA on Workers returns raw IEEE P1363 (r || s, 64 bytes)
  const sigB64 = bytesToBase64Url(new Uint8Array(sigBuffer));
  const jwt = `${unsignedToken}.${sigB64}`;

  return `vapid t=${jwt}, k=${vapidPublicKeyB64}`;
}

/**
 * Encrypts a JSON payload according to RFC 8291 (aes128gcm content encoding).
 */
async function encryptWebPushPayload(
  plaintext: string,
  p256dhB64: string,
  authB64: string
): Promise<Uint8Array<ArrayBuffer>> {
  const enc = new TextEncoder();
  const uaPublicBytes = base64UrlToBytes(p256dhB64);
  const authSecret = base64UrlToBytes(authB64);

  // Import subscriber's P-256 public key
  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  // Generate ephemeral AS (application server) ECDH keypair
  const asKeyPair = (await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  )) as CryptoKeyPair;

  const asPublicRaw = new Uint8Array(
    await crypto.subtle.exportKey('raw', asKeyPair.publicKey)
  );

  // ECDH shared secret
  const sharedSecretBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: uaPublicKey },
    asKeyPair.privateKey,
    256
  );
  const sharedSecret = new Uint8Array(sharedSecretBits);

  // RFC 8291 Section 3.3: IKM = HKDF(salt=auth_secret, ikm=ecdh_secret, info="WebPush: info\0" || ua_public || as_public, 32)
  const keyInfo = concatBytes(
    enc.encode('WebPush: info\0'),
    uaPublicBytes,
    asPublicRaw
  );
  const ikm = await hkdf(authSecret, sharedSecret, keyInfo, 32);

  // Random 16-byte salt for RFC 8188 aes128gcm
  const salt = new Uint8Array(new ArrayBuffer(16));
  crypto.getRandomValues(salt);

  const cekInfo = concatBytes(enc.encode('Content-Encoding: aes128gcm\0'));
  const nonceInfo = concatBytes(enc.encode('Content-Encoding: nonce\0'));

  const cek = await hkdf(salt, ikm, cekInfo, 16);
  const nonce = await hkdf(salt, ikm, nonceInfo, 12);

  // Pad plaintext with delimiter 0x02 (last record)
  const plaintextBytes = enc.encode(plaintext);
  const record = concatBytes(plaintextBytes, new Uint8Array([0x02]));

  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, [
    'encrypt',
  ]);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, record)
  );

  // RFC 8188 header: salt (16B) || rs (4B big-endian, 4096) || idlen (1B, 65) || keyid (65B asPublicRaw)
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096, false);
  const idLen = new Uint8Array([asPublicRaw.length]);

  return concatBytes(salt, rs, idLen, asPublicRaw, ciphertext);
}

export async function sendWebPushNotification(
  sub: StoredPushSubscription,
  payload: PushPayload,
  vapidPublicKey: string,
  vapidPrivateKey: string,
  subject = 'mailto:admin@boothbook.app'
): Promise<{ ok: boolean; status: number; expired?: boolean; error?: string }> {
  try {
    const authHeader = await createVapidAuthHeader(
      sub.endpoint,
      vapidPublicKey,
      vapidPrivateKey,
      subject
    );
    const bodyBytes = await encryptWebPushPayload(
      JSON.stringify(payload),
      sub.keys.p256dh,
      sub.keys.auth
    );

    const res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: '86400',
        Urgency: 'normal',
      },
      body: bodyBytes,
    });

    if (res.ok || res.status === 201) {
      return { ok: true, status: res.status };
    }
    if (res.status === 404 || res.status === 410) {
      return { ok: false, status: res.status, expired: true };
    }
    const errText = await res.text().catch(() => '');
    return { ok: false, status: res.status, error: errText.slice(0, 200) };
  } catch (err: any) {
    return { ok: false, status: 0, error: String(err?.message || err) };
  }
}

export async function hashEndpointKey(endpoint: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return `sub:${hex.slice(0, 32)}`;
}
