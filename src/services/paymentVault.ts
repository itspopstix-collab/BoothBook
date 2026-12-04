import { BeamEnvironment, BeamPaymentMode, PaymentGatewayBrand, PaymentGatewayConfig } from '../types';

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

export interface CreateEdcPaymentResult {
  chargeId: string;
  brand: PaymentGatewayBrand;
  environment: BeamEnvironment;
  status: 'pending' | 'succeeded' | 'failed';
  mode: 'qr' | 'terminal';
  qrImageUrl?: string;
  qrPayload?: string;
  message?: string;
}

export interface PollEdcPaymentStatusResult {
  chargeId: string;
  brand: PaymentGatewayBrand;
  status: 'pending' | 'succeeded' | 'failed';
  rawStatus: string;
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

export async function createEdcPaymentViaWorker(args: {
  config: PaymentGatewayConfig;
  amount: number;
  orderId: string;
}): Promise<CreateEdcPaymentResult> {
  const { config, amount, orderId } = args;
  if (!config.encryptedCredentials) {
    throw new Error('ยังไม่ได้ตั้งค่าคีย์ Payment Gateway กรุณาไปที่ ตั้งค่า → Payment เพื่อบันทึกคีย์ก่อนใช้งาน');
  }

  const response = await fetch('/api/payment/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      encryptedCredentials: config.encryptedCredentials,
      merchantId: config.merchantId,
      terminalId: config.terminalId,
      beamMode: (config.beamMode || 'bolt_terminal') as BeamPaymentMode,
      amount,
      orderId,
    }),
  });

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error('ไม่พบ API ชำระเงิน (/api/payment/create) กรุณาเปิดใช้งานผ่านเว็บ Cloudflare Workers');
  }

  const data = (await response.json()) as Partial<CreateEdcPaymentResult> & {
    ok?: boolean;
    error?: string;
  };

  if (!response.ok || !data.ok || !data.chargeId) {
    throw new Error(data.error || 'ไม่สามารถส่งคำสั่งสร้างรายการไปยัง Payment Gateway ได้');
  }

  return {
    chargeId: data.chargeId,
    brand: data.brand || config.gatewayBrand || 'beam',
    environment: data.environment || config.environment || 'sandbox',
    status: data.status || 'pending',
    mode: data.mode || 'qr',
    qrImageUrl: data.qrImageUrl,
    qrPayload: data.qrPayload,
    message: data.message,
  };
}

export async function pollEdcPaymentStatusViaWorker(args: {
  config: PaymentGatewayConfig;
  chargeId: string;
}): Promise<PollEdcPaymentStatusResult> {
  const { config, chargeId } = args;
  const response = await fetch('/api/payment/status', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      encryptedCredentials: config.encryptedCredentials,
      merchantId: config.merchantId,
      beamMode: (config.beamMode || 'bolt_terminal') as BeamPaymentMode,
      chargeId,
    }),
  });

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error('ไม่สามารถตรวจสอบสถานะการชำระเงินได้');
  }

  const data = (await response.json()) as Partial<PollEdcPaymentStatusResult> & {
    ok?: boolean;
    error?: string;
  };

  if (!response.ok || !data.ok || !data.status) {
    throw new Error(data.error || 'ตรวจสอบสถานะการชำระเงินไม่สำเร็จ');
  }

  return {
    chargeId: data.chargeId || chargeId,
    brand: data.brand || config.gatewayBrand || 'beam',
    status: data.status,
    rawStatus: data.rawStatus || data.status,
  };
}
