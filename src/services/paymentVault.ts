import { BeamEnvironment, PaymentGatewayBrand } from '../types';

export interface EncryptPaymentSecretRequest {
  gatewayBrand: PaymentGatewayBrand;
  environment: BeamEnvironment;
  secretKey: string;
}

export interface EncryptPaymentSecretResult {
  encryptedCredentials: string;
  keyHint: string;
  encryptedAt: string;
}

export async function encryptPaymentSecretViaWorker(
  payload: EncryptPaymentSecretRequest
): Promise<EncryptPaymentSecretResult> {
  const response = await fetch('/api/payment/encrypt', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error(
      'ไม่พบ API เข้ารหัส (/api/payment/encrypt) — กรุณาใช้งานผ่านเว็บ Cloudflare Workers (ไม่ใช่โหมดไฟล์ออฟไลน์)'
    );
  }

  const data = (await response.json()) as {
    ok?: boolean;
    error?: string;
    encryptedCredentials?: string;
    keyHint?: string;
    encryptedAt?: string;
  };

  if (!response.ok || !data.ok || !data.encryptedCredentials || !data.keyHint) {
    throw new Error(data.error || 'ไม่สามารถเข้ารหัสคีย์ผ่าน Cloudflare Worker ได้');
  }

  return {
    encryptedCredentials: data.encryptedCredentials,
    keyHint: data.keyHint,
    encryptedAt: data.encryptedAt || new Date().toISOString(),
  };
}
