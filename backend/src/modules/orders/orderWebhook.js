import express from 'express';
import mongoose from 'mongoose';
import Order from './orderModel.js';
import { markPaid } from './orderService.js';
import { loadCheckoutConfig, verifyCheckoutSignature } from '../payments/checkoutService.js';

// Mounted with a raw body parser so the signature is checked over exact bytes.
const router = express.Router();

router.post('/', async (req, res) => {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const cfg = await loadCheckoutConfig();
  if (!verifyCheckoutSignature(raw, req.headers['x-razorpay-signature'], cfg.webhookSecret)) {
    return res.status(400).json({ status: 'error', message: 'Invalid signature' });
  }

  let event;
  try { event = JSON.parse(raw.toString('utf8')); } catch { event = null; }
  const link = event?.payload?.payment_link?.entity;
  if (!link || !mongoose.isValidObjectId(link.reference_id)) {
    return res.json({ status: 'ignored' });
  }

  if (event.event === 'payment_link.paid') {
    const result = await markPaid(link.reference_id, {
      linkId: link.id,
      paymentId: event.payload?.payment?.entity?.id,
      amountPaidPaise: link.amount_paid,
    });
    return res.json({ status: result });
  }

  if (event.event === 'payment_link.expired' || event.event === 'payment_link.cancelled') {
    await Order.updateOne(
      { _id: link.reference_id, 'payment.linkId': link.id, status: 'created' },
      { $set: { status: 'cancelled' } },
    );
    return res.json({ status: 'ok' });
  }

  return res.json({ status: 'ignored' });
});

export default router;
