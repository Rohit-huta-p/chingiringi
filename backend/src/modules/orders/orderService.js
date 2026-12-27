import Order from './orderModel.js';
import { toPaise } from './orderMoney.js';
import { notify } from '../notifications/notificationService.js';
import { loadCheckoutConfig, fetchPaymentLink } from '../payments/checkoutService.js';

export const orderData = (order) => ({
  orderId: String(order._id),
  product: order.product.name,
  amount: order.total,
});

export async function tell(userId, type, order) {
  if (!userId) return;
  try {
    await notify({ userId, type, data: orderData(order) });
  } catch (e) {
    console.warn(`[orders] ${type} notification failed:`, e.message);
  }
}

/**
 * Move an order to paid. Safe to call any number of times: the conditional
 * update lets exactly one caller win, and only the winner notifies.
 * A late payment on an expired (cancelled) order still counts, because the
 * buyer's money has been taken.
 */
export async function markPaid(orderId, { linkId, paymentId, amountPaidPaise }) {
  const order = await Order.findById(orderId);
  if (!order) return 'no-match';
  if (linkId !== order.payment.linkId) return 'no-match';
  if (amountPaidPaise !== toPaise(order.total)) {
    console.error(`[orders] amount mismatch on ${orderId}: paid ${amountPaidPaise} paise`);
    return 'amount-mismatch';
  }

  const paid = await Order.findOneAndUpdate(
    { _id: order._id, status: { $in: ['created', 'cancelled'] } },
    {
      $set: {
        status: 'paid',
        'payment.paidAt': new Date(),
        'payment.paymentId': paymentId || '',
      },
    },
    { returnDocument: 'after' },
  );
  if (!paid) return 'duplicate';

  await Promise.all([
    tell(paid.sellerId, 'order_received', paid),
    tell(paid.buyerId, 'order_placed', paid),
  ]);
  return 'paid';
}

/**
 * Ask Razorpay about an unpaid order, in case its webhook is late or lost.
 * Never throws; returns the freshest copy of the order.
 */
export async function reconcileOrder(order) {
  if (order.status !== 'created' || !order.payment.linkId) return order;
  try {
    const cfg = await loadCheckoutConfig();
    const link = await fetchPaymentLink(cfg, order.payment.linkId);
    if (link.status === 'paid') {
      await markPaid(order._id, {
        linkId: link.id,
        paymentId: link.payments?.[0]?.payment_id,
        amountPaidPaise: link.amount_paid,
      });
    } else if (link.status === 'expired' || link.status === 'cancelled') {
      await Order.updateOne({ _id: order._id, status: 'created' }, { $set: { status: 'cancelled' } });
    } else {
      return order;
    }
    return (await Order.findById(order._id)) || order;
  } catch (e) {
    console.warn(`[orders] reconcile ${order._id} failed:`, e.message);
    return order;
  }
}
