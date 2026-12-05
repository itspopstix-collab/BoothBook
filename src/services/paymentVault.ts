import {
  BeamEnvironment,
  BeamPaymentMode,
  PaymentGatewayAccount,
  PaymentGatewayBrand,
  PaymentGatewayConfig,
} from '../types';
import { isNativeApp } from './nativeStorage';

export const GATEWAY_BRAND_LABELS: Record<PaymentGatewayBrand, string> = {
  beam: 'Beam / Bolt+',
  opn: 'Opn (Omise)',
  stripe: 'Stripe',
  '2c2p': '2C2P',
};

/**
 * Resolves the Payment Worker base URL:
 * - On Web App: same-origin (`""`) so requests hit the current Worker directly.
 * - On Native iOS / Android (App Store / Play Store): uses `VITE_PAYMENT_API_BASE`
 *   (falling back to `https://boothbook.boothbook.workers.dev`).
 */
function getPaymentApiBase(): string {
  const configured = ((import.meta as any)?.env?.VITE_PAYMENT_API_BASE as string | undefined)?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  if (isNativeApp()) return 'https://boothbook.boothbook.workers.dev';
  return '';
}

/** Returns normalized list of configured gateway accounts (auto-migrating legacy single-gateway config) */
export function getConfiguredGateways(config?: PaymentGatewayConfig): PaymentGatewayAccount[] {
  if (!config) return [];
  if (Array.isArray(config.gateways) && config.gateways.length > 0) {
    return config.gateways;
  }
  if (config.encryptedCredentials) {
    const brand: PaymentGatewayBrand = config.gatewayBrand || 'beam';
    return [
      {
        id: 'legacy-gateway-1',
        label: GATEWAY_BRAND_LABELS[brand],
        brand,
        environment: config.environment || 'sandbox',
        beamMode: config.beamMode || 'bolt_terminal',
        merchantId: config.merchantId,
        publicKey: config.publicKey,
        terminalId: config.terminalId,
        encryptedCredentials: config.encryptedCredentials,
        keyHint: config.keyHint,
        encryptedAt: config.encryptedAt,
      },
    ];
  }
  return [];
}

export interface EncryptPaymentSecretRequest {
  gatewayBrand: PaymentGatewayBrand;
  environment: BeamEnvironment;
  secretKey: string;
  merchantId?: string;
  terminalId?: string;
  beamMode?: BeamPaymentMode;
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
  const base = getPaymentApiBase();
  const response = await fetch(`${base}/api/payment/encrypt`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error(
      'ไม่สามารถเชื่อมต่อระบบเข้ารหัสคีย์ได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง'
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
    throw new Error(data.error || 'ไม่สามารถเข้ารหัสคีย์ได้ กรุณาลองใหม่อีกครั้ง');
  }

  return {
    encryptedCredentials: data.encryptedCredentials,
    keyHint: data.keyHint,
    encryptedAt: data.encryptedAt || new Date().toISOString(),
  };
}

export async function createEdcPaymentViaWorker(args: {
  account: PaymentGatewayAccount;
  amount: number;
  orderId: string;
}): Promise<CreateEdcPaymentResult> {
  const { account, amount, orderId } = args;
  if (!account.encryptedCredentials) {
    throw new Error('ยังไม่ได้ตั้งค่าคีย์ Payment Gateway กรุณาไปที่ ตั้งค่า → Payment เพื่อบันทึกคีย์ก่อนใช้งาน');
  }

  const base = getPaymentApiBase();
  const isLegacyV1 = account.encryptedCredentials.startsWith('v1.');
  const reqBody: Record<string, unknown> = {
    encryptedCredentials: account.encryptedCredentials,
    amount,
    orderId,
  };
  if (isLegacyV1) {
    reqBody.merchantId = account.merchantId;
    reqBody.terminalId = account.terminalId;
    reqBody.beamMode = (account.beamMode || 'bolt_terminal') as BeamPaymentMode;
  }

  const response = await fetch(`${base}/api/payment/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(reqBody),
  });

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error('ไม่สามารถเชื่อมต่อระบบชำระเงินได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง');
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
    brand: data.brand || account.brand || 'beam',
    environment: data.environment || account.environment || 'sandbox',
    status: data.status || 'pending',
    mode: data.mode || 'qr',
    qrImageUrl: data.qrImageUrl,
    qrPayload: data.qrPayload,
    message: data.message,
  };
}

export async function pollEdcPaymentStatusViaWorker(args: {
  account: PaymentGatewayAccount;
  chargeId: string;
}): Promise<PollEdcPaymentStatusResult> {
  const { account, chargeId } = args;
  const base = getPaymentApiBase();
  const isLegacyV1 = Boolean(account.encryptedCredentials?.startsWith('v1.'));
  const reqBody: Record<string, unknown> = {
    encryptedCredentials: account.encryptedCredentials,
    chargeId,
  };
  if (isLegacyV1) {
    reqBody.merchantId = account.merchantId;
    reqBody.beamMode = (account.beamMode || 'bolt_terminal') as BeamPaymentMode;
  }

  const response = await fetch(`${base}/api/payment/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(reqBody),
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
    brand: data.brand || account.brand,
    status: data.status,
    rawStatus: data.rawStatus || data.status,
  };
}
