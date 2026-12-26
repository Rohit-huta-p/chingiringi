import mongoose from 'mongoose';
import Order from './orderModel.js';
import Product from '../products/productModel.js';
import Store from '../stores/storeModel.js';
import Address from '../addresses/addressModel.js';
import { splitAmounts, toPaise } from './orderMoney.js';
import { reconcileOrder, tell } from './orderService.js';
import { purchaseBlocker } from './purchasable.js';
import { loadCheckoutConfig, isCheckoutReady, createPaymentLink } from '../payments/checkoutService.js';

const LINK_MINUTES = 30;
// Statuses that represent a real sale (money received).
export const SOLD = ['paid', 'shipped', 'delivered', 'refunded'];
const NEXT = { paid: 'shipped', shipped: 'delivered' };

function fail(res, status, message) {
  res.status(status);
  throw new Error(message);
}

/** What the buyer may see: no commission or settlement numbers. */
function forBuyer(order) {
  const o = order.toObject ? order.toObject() : { ...order };
  delete o.commissionPercent;
  delete o.commissionAmount;
  delete o.sellerAmount;
  delete o.settlement;
  return o;
}

/** What the seller may see: their own split, not the payment link. */
function forSeller(order) {
  const o = order.toObject ? order.toObject() : { ...order };
  delete o.payment?.linkUrl;
  delete o.payment?.linkId;
  return o;
}

const storeName = { path: 'storeId', select: 'name logoUrl' };

// POST /api/orders  { productId, quantity, addressId }
// Price and split come from the database, never from the request.
export const createOrder = async (req, res) => {
  const { productId, addressId } = req.body || {};
  const quantity = Number(req.body?.quantity ?? 1);
  if (!mongoose.isValidObjectId(productId)) fail(res, 400, 'Choose a product.');
  if (!mongoose.isValidObjectId(addressId)) fail(res, 400, 'Choose a delivery address.');
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) fail(res, 400, 'Quantity must be 1 to 10.');

  const cfg = await loadCheckoutConfig();
  if (!isCheckoutReady(cfg)) fail(res, 503, 'Online payment is not available right now.');

  const product = await Product.findById(productId).lean();
  if (!product) fail(res, 404, 'Product not found.');
  const store = product.storeId ? await Store.findById(product.storeId).lean() : null;
  const blocker = purchaseBlocker(product, store);
  if (blocker) fail(res, 409, blocker);
  if (store && String(store.ownerId) === String(req.user._id)) fail(res, 400, 'You can’t buy your own product.');

  const address = await Address.findOne({ _id: addressId, userId: req.user._id }).lean();
  if (!address) fail(res, 404, 'Address not found.');

  // Platform products have no seller to share with.
  const amounts = store
    ? splitAmounts({ unitPrice: product.price, quantity, commissionPercent: cfg.commissionPercent })
    : splitAmounts({ unitPrice: product.price, quantity, commissionPercent: 100 });

  const expiresAt = new Date(Date.now() + LINK_MINUTES * 60_000);
  const order = new Order({
    buyerId: req.user._id,
    storeId: store?._id ?? null,
    sellerId: store?.ownerId ?? null,
    product: {
      productId: product._id,
      name: product.name,
      imageUrl: product.imageUrl || product.mobileImageUrl || '',
      unitPrice: product.price,
    },
    quantity,
    address: {
      fullName: address.fullName,
      phone: address.phone,
      addressLine1: address.addressLine1,
      addressLine2: address.addressLine2,
      city: address.city,
      state: address.state,
      pincode: address.pincode,
    },
    ...amounts,
    payment: { expiresAt },
  });

  const base = process.env.PUBLIC_API_URL || `${req.protocol}://${req.get('host')}`;
  let link;
  try {
    link = await createPaymentLink(cfg, {
      orderId: String(order._id),
      amountPaise: toPaise(amounts.total),
      description: product.name,
      customer: { name: address.fullName, contact: address.phone },
      expiresAt: new Date(expiresAt.getTime() + 60_000), // Razorpay wants a margin
      callbackUrl: `${base.replace(/\/$/, '')}/api/orders/payment-return`,
    });
  } catch (e) {
    console.error('[orders] payment link failed:', e.message);
    fail(res, 502, 'Couldn’t start the payment. Please try again.');
  }

  order.payment.linkId = link.id;
  order.payment.linkUrl = link.short_url;
  await order.save();

  res.status(201).json({ status: 'success', data: { order: forBuyer(order) } });
};

// GET /api/orders/payment-return — where Razorpay sends the browser afterwards.
// Purely informational: it changes nothing and trusts nothing in the URL.
export const paymentReturn = (req, res) => {
  res.type('html').send(
    '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">'
      + '<title>Chingiringi payment</title>'
      + '<body style="font-family:sans-serif;text-align:center;padding:48px 24px">'
      + '<h2>You can close this page</h2>'
      + '<p>Go back to Chingiringi to see your order status.</p>',
  );
};

// GET /api/orders — the buyer's paid orders.
export const getMyOrders = async (req, res) => {
  const orders = await Order.find({ buyerId: req.user._id, status: { $in: SOLD } })
    .sort({ createdAt: -1 })
    .limit(100)
    .populate(storeName);
  res.json({ status: 'success', data: { orders: orders.map(forBuyer) } });
};

// GET /api/orders/:id — buyer, seller of the order, or admin.
export const getOrder = async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) fail(res, 404, 'Order not found.');
  let order = await Order.findById(req.params.id);
  if (!order) fail(res, 404, 'Order not found.');

  const uid = String(req.user._id);
  const isBuyer = String(order.buyerId) === uid;
  const isSeller = !!order.sellerId && String(order.sellerId) === uid;
  const isAdmin = req.user.role === 'admin';
  const sellerMayView = isSeller && SOLD.includes(order.status);
  if (!isBuyer && !sellerMayView && !isAdmin) fail(res, 404, 'Order not found.');

  if (isBuyer) order = await reconcileOrder(order);
  await order.populate(storeName);
  const shaped = isAdmin ? order.toObject() : isBuyer ? forBuyer(order) : forSeller(order);
  res.json({ status: 'success', data: { order: shaped, viewer: isBuyer ? 'buyer' : isSeller ? 'seller' : 'admin' } });
};

// GET /api/orders/seller — paid orders for the caller's store.
export const getSellerOrders = async (req, res) => {
  const orders = await Order.find({ sellerId: req.user._id, status: { $in: SOLD } })
    .sort({ createdAt: -1 })
    .limit(200);
  const toShip = await Order.countDocuments({ sellerId: req.user._id, status: 'paid' });
  res.json({ status: 'success', data: { orders: orders.map(forSeller), toShip } });
};

/** paid → shipped → delivered, one step at a time. */
async function advance(req, res, filter) {
  const { status } = req.body || {};
  if (status !== 'shipped' && status !== 'delivered') fail(res, 400, 'Status must be shipped or delivered.');
  if (!mongoose.isValidObjectId(req.params.id)) fail(res, 404, 'Order not found.');

  const current = await Order.findOne({ _id: req.params.id, ...filter });
  if (!current) fail(res, 404, 'Order not found.');
  if (NEXT[current.status] !== status) fail(res, 409, `A ${current.status} order can’t be marked ${status}.`);

  const set = { status, [`${status}At`]: new Date() };
  if (status === 'shipped') {
    set.courier = String(req.body.courier || '').trim().slice(0, 80);
    set.trackingNumber = String(req.body.trackingNumber || '').trim().slice(0, 80);
  }
  const order = await Order.findOneAndUpdate(
    { _id: current._id, status: current.status },
    { $set: set },
    { returnDocument: 'after' },
  );
  if (!order) fail(res, 409, 'This order was just updated. Refresh and try again.');
  await tell(order.buyerId, `order_${status}`, order);
  return order;
}

// PATCH /api/orders/seller/:id  { status, courier?, trackingNumber? }
export const updateSellerOrder = async (req, res) => {
  const order = await advance(req, res, { sellerId: req.user._id });
  res.json({ status: 'success', data: { order: forSeller(order) } });
};

// ── Admin ────────────────────────────────────────────────────────────────────

export const getAdminOrders = async (req, res) => {
  const filter = { status: { $in: SOLD } };
  if (SOLD.includes(req.query.status)) filter.status = req.query.status;
  const orders = await Order.find(filter)
    .sort({ createdAt: -1 })
    .limit(200)
    .populate(storeName);
  res.json({ status: 'success', data: { orders } });
};

// PATCH /api/admin/orders/:id — ship/deliver, or record a refund that was
// already made in the Razorpay dashboard (nothing is refunded from here).
export const updateAdminOrder = async (req, res) => {
  if (req.body?.status !== 'refunded') {
    const order = await advance(req, res, {});
    return res.json({ status: 'success', data: { order } });
  }
  if (!mongoose.isValidObjectId(req.params.id)) fail(res, 404, 'Order not found.');
  const order = await Order.findOneAndUpdate(
    { _id: req.params.id, status: { $in: ['paid', 'shipped', 'delivered'] } },
    { $set: { status: 'refunded', refundedAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!order) fail(res, 409, 'Only a paid order can be marked refunded.');
  res.json({ status: 'success', data: { order } });
};

// Monday of the week (India time) that a date falls in, as YYYY-MM-DD.
export function weekOf(date) {
  const ist = new Date(date.getTime() + 5.5 * 3600_000);
  ist.setUTCDate(ist.getUTCDate() - ((ist.getUTCDay() + 6) % 7));
  return ist.toISOString().slice(0, 10);
}

// GET /api/admin/orders/settlements — unsettled seller money, per store per week.
// "ready" = delivered. "waiting" = paid or shipped, not yet delivered.
export const getSettlements = async (req, res) => {
  const orders = await Order.find({
    storeId: { $ne: null },
    status: { $in: ['paid', 'shipped', 'delivered'] },
    'settlement.settledAt': null,
  })
    .populate({ path: 'storeId', select: 'name phone' })
    .lean();

  const rows = new Map();
  for (const o of orders) {
    const ready = o.status === 'delivered';
    const week = weekOf(ready ? o.deliveredAt : o.payment.paidAt);
    const key = `${o.storeId?._id}|${week}`;
    const row = rows.get(key) || {
      storeId: String(o.storeId?._id),
      storeName: o.storeId?.name ?? 'Deleted store',
      phone: o.storeId?.phone ?? '',
      week,
      readyPaise: 0,
      waitingPaise: 0,
      readyOrderIds: [],
    };
    if (ready) {
      row.readyPaise += toPaise(o.sellerAmount);
      row.readyOrderIds.push(String(o._id));
    } else {
      row.waitingPaise += toPaise(o.sellerAmount);
    }
    rows.set(key, row);
  }

  const settlements = [...rows.values()]
    .map(({ readyPaise, waitingPaise, ...row }) => ({ ...row, ready: readyPaise / 100, waiting: waitingPaise / 100 }))
    .sort((a, b) => b.week.localeCompare(a.week) || a.storeName.localeCompare(b.storeName));
  res.json({ status: 'success', data: { settlements } });
};

// POST /api/admin/orders/settlements/mark-settled  { orderIds, reference }
export const markSettled = async (req, res) => {
  const ids = (Array.isArray(req.body?.orderIds) ? req.body.orderIds : []).filter((id) => mongoose.isValidObjectId(id));
  if (!ids.length) fail(res, 400, 'orderIds is required.');
  const result = await Order.updateMany(
    { _id: { $in: ids }, status: 'delivered', 'settlement.settledAt': null },
    { $set: { 'settlement.settledAt': new Date(), 'settlement.reference': String(req.body.reference || '').slice(0, 100) } },
  );
  res.json({ status: 'success', data: { settled: result.modifiedCount } });
};
