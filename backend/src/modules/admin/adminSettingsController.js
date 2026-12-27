import AdminSettings from './adminSettingsModel.js';

// Never leak the raw Razorpay secret to the client. Return a masked hint plus
// a boolean so the UI can show "Connected" without ever holding the secret.
function presentSettings(doc) {
  const s = doc.toObject ? doc.toObject() : { ...doc };
  const secret = s.razorpayKeySecret || '';
  s.razorpayConfigured = !!(s.razorpayKeyId && secret);
  s.razorpayKeySecretMasked = secret ? `••••••••${secret.slice(-4)}` : '';
  delete s.razorpayKeySecret;

  const webhookSecret = s.razorpayWebhookSecret || '';
  s.razorpayWebhookConfigured = !!webhookSecret;
  s.razorpayWebhookSecretMasked = webhookSecret ? `••••••••${webhookSecret.slice(-4)}` : '';
  delete s.razorpayWebhookSecret;

  // Cashfree — same masking rules as Razorpay.
  const cfSecret = s.cashfreeClientSecret || '';
  s.cashfreeConfigured = !!(s.cashfreeClientId && cfSecret);
  s.cashfreeClientSecretMasked = cfSecret ? `••••••••${cfSecret.slice(-4)}` : '';
  delete s.cashfreeClientSecret;

  const cfWebhook = s.cashfreeWebhookSecret || '';
  s.cashfreeWebhookConfigured = !!cfWebhook;
  s.cashfreeWebhookSecretMasked = cfWebhook ? `••••••••${cfWebhook.slice(-4)}` : '';
  delete s.cashfreeWebhookSecret;

  // Store checkout secrets: report only whether each is set.
  s.razorpayPgSecretConfigured = !!s.razorpayPgKeySecret;
  s.razorpayPgWebhookConfigured = !!s.razorpayPgWebhookSecret;
  delete s.razorpayPgKeySecret;
  delete s.razorpayPgWebhookSecret;
  return s;
}

/**
 * GET /api/admin/settings
 * Returns the singleton config doc. Creates it with defaults if missing.
 * The Razorpay secret is masked — see presentSettings.
 */
export const getSettings = async (req, res) => {
  const settings = await AdminSettings.get();
  res.json({ status: 'success', data: { settings: presentSettings(settings) } });
};

/**
 * PATCH /api/admin/settings
 * Update any subset of fields. Silently ignores unknown keys.
 */
export const updateSettings = async (req, res) => {
  const ALLOWED = [
    'passThroughPercent',
    'coinsPerRupee',
    'coinsPerShare',
    'maxSharesPerDay',
    'defaultLockDays',
    'cuelinksPublisherId',
    'amazonAssociateTag',
    'razorpayKeyId',
    'razorpayAccountNumber',
    'razorpayEnabled',
    'cashfreeClientId',
    'cashfreeEnv',
    'cashfreeEnabled',
    'payoutProvider',
    'instantPayoutEnabled',
    'instantPayoutCapRupees',
    'checkoutEnabled',
    'razorpayPgKeyId',
    'commissionPercent',
  ];
  const updates = {};
  for (const k of ALLOWED) if (req.body[k] !== undefined) updates[k] = req.body[k];

  // The secret is write-only and optional: only overwrite it when a non-empty
  // value is sent, so re-saving the form without re-typing the secret keeps
  // the stored one. Sending an explicit empty string via razorpayKeySecret
  // won't clear it — use a dedicated clear flow if that's ever needed.
  if (typeof req.body.razorpayKeySecret === 'string' && req.body.razorpayKeySecret.trim()) {
    updates.razorpayKeySecret = req.body.razorpayKeySecret.trim();
  }
  // Webhook secret is write-only + optional, same as the key secret.
  if (typeof req.body.razorpayWebhookSecret === 'string' && req.body.razorpayWebhookSecret.trim()) {
    updates.razorpayWebhookSecret = req.body.razorpayWebhookSecret.trim();
  }
  // Cashfree client + webhook secrets: write-only + optional, same rules.
  if (typeof req.body.cashfreeClientSecret === 'string' && req.body.cashfreeClientSecret.trim()) {
    updates.cashfreeClientSecret = req.body.cashfreeClientSecret.trim();
  }
  if (typeof req.body.cashfreeWebhookSecret === 'string' && req.body.cashfreeWebhookSecret.trim()) {
    updates.cashfreeWebhookSecret = req.body.cashfreeWebhookSecret.trim();
  }

  // Write-only, like the other secrets: a blank value keeps the stored one.
  for (const key of ['razorpayPgKeySecret', 'razorpayPgWebhookSecret']) {
    if (typeof req.body[key] === 'string' && req.body[key].trim()) updates[key] = req.body[key].trim();
  }
  if (updates.commissionPercent !== undefined) {
    const n = Number(updates.commissionPercent);
    if (!Number.isFinite(n) || n < 0 || n > 100) {
      res.status(400);
      throw new Error('commissionPercent must be between 0 and 100');
    }
    updates.commissionPercent = n;
  }

  if (updates.instantPayoutCapRupees !== undefined) {
    const n = Number(updates.instantPayoutCapRupees);
    if (!Number.isFinite(n) || n < 0) {
      res.status(400);
      throw new Error('instantPayoutCapRupees must be >= 0');
    }
    updates.instantPayoutCapRupees = n;
  }

  if (updates.passThroughPercent !== undefined) {
    const n = Number(updates.passThroughPercent);
    if (!Number.isFinite(n) || n < 0 || n > 1) {
      res.status(400);
      throw new Error('passThroughPercent must be between 0 and 1');
    }
    updates.passThroughPercent = n;
  }
  if (updates.coinsPerRupee !== undefined) {
    const n = Number(updates.coinsPerRupee);
    if (!Number.isFinite(n) || n < 1) {
      res.status(400);
      throw new Error('coinsPerRupee must be >= 1');
    }
    updates.coinsPerRupee = n;
  }
  if (updates.defaultLockDays !== undefined) {
    const n = Number(updates.defaultLockDays);
    if (!Number.isFinite(n) || n < 0) {
      res.status(400);
      throw new Error('defaultLockDays must be >= 0');
    }
    updates.defaultLockDays = n;
  }
  for (const key of ['coinsPerShare', 'maxSharesPerDay']) {
    if (updates[key] !== undefined) {
      const n = Number(updates[key]);
      if (!Number.isFinite(n) || n < 0) { res.status(400); throw new Error(`${key} must be >= 0`); }
      updates[key] = n;
    }
  }

  const settings = await AdminSettings.findOneAndUpdate(
    { key: 'default' },
    { $set: updates },
    { new: true, upsert: true },
  );
  res.json({ status: 'success', data: { settings: presentSettings(settings) } });
};
