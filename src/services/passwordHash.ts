/**
 * Client-side salted PBKDF2-SHA256 password hashing (Web Crypto API).
 * Format: "pbkdf2_sha256$<saltHex>$<derivedHex>"
 * Zero plaintext passwords are stored in localStorage, IndexedDB, or Google Sheets.
 */

const PREFIX = 'pbkdf2_sha256$';
const ITERATIONS = 100_000;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const len = Math.floor(hex.length / 2);
  const out = new Uint8Array(new ArrayBuffer(len));
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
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

async function derivePbkdf2(password: string, salt: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations: ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return new Uint8Array(bits);
}

export function isHashedPassword(stored?: string): boolean {
  return typeof stored === 'string' && stored.startsWith(PREFIX);
}

export async function hashPassword(plain: string): Promise<string> {
  const salt = new Uint8Array(new ArrayBuffer(16));
  crypto.getRandomValues(salt);
  const derived = await derivePbkdf2(plain, salt);
  return `${PREFIX}${bytesToHex(salt)}$${bytesToHex(derived)}`;
}

export async function verifyPassword(plain: string, stored?: string): Promise<boolean> {
  if (!stored) return plain === '';
  if (!isHashedPassword(stored)) {
    // Legacy plaintext fallback (caller should auto-upgrade to PBKDF2 hash on success)
    return stored === plain;
  }
  const parts = stored.split('$');
  if (parts.length !== 3) return false;
  const salt = hexToBytes(parts[1]);
  const expected = hexToBytes(parts[2]);
  const actual = await derivePbkdf2(plain, salt);
  return constantTimeEqual(actual, expected);
}
