import crypto from 'crypto';
import AdminSettings from '../admin/adminSettingsModel.js';

// Collecting money through Razorpay Payment Links. Separate keys from the
// payout (RazorpayX) ones so test keys here never disturb withdrawals.
// Built-in fetch + crypto only.

const BASE = 'https://api.razorpay.com/v1';

export async function loadCheckoutConfig() {
  const s = await AdminSettings.get();
  return {
    enabled: !!s.checkoutEnabled,
    keyId: s.razorpayPgKeyId || '',
    keySecret: s.razorpayPgKeySecret || '',
    webhookSecret: s.razorpayPgWebhookSecret || '',
    commissionPercent: s.commissionPercent ?? 7,
  };
}

/** True when a new purchase may start. */
export const isCheckoutReady = (cfg) =>
  !!(cfg.enabled && cfg.keyId && cfg.keySecret && cfg.webhookSecret);

async function call(cfg, path, method = 'GET', body) {
  const auth = Buffer.from(`${cfg.keyId}:${cfg.keySecret}`).toString('base64');
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error?.description || `Razorpay request failed (${res.status})`);
  return json;
}

export function createPaymentLink(cfg, { orderId, amountPaise, description, customer, expiresAt, callbackUrl }) {
  return call(cfg, '/payment_links', 'POST', {
    amount: amountPaise,
    currency: 'INR',
    accept_partial: false,
    reference_id: orderId,
    description: description.slice(0, 250),
    customer,
    notify: { sms: false, email: false },
    reminder_enable: false,
    expire_by: Math.floor(expiresAt.getTime() / 1000),
    callback_url: callbackUrl,
    callback_method: 'get',
  });
}

export const fetchPaymentLink = (cfg, linkId) => call(cfg, `/payment_links/${encodeURIComponent(linkId)}`);

export function verifyCheckoutSignature(rawBody, signature, secret) {
  if (!secret || !signature) return false;
  const expected = Buffer.from(crypto.createHmac('sha256', secret).update(rawBody).digest('hex'));
  const given = Buffer.from(String(signature));
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}
