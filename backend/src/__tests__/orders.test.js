import { describe, it, expect, beforeAll, afterAll, afterEach, jest } from '@jest/globals';
import crypto from 'crypto';
import request from 'supertest';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import app from '../app.js';
import User from '../modules/users/userModel.js';
import Store from '../modules/stores/storeModel.js';
import Product from '../modules/products/productModel.js';
import Address from '../modules/addresses/addressModel.js';
import Order from '../modules/orders/orderModel.js';
import Notification from '../modules/notifications/notificationModel.js';
import AdminSettings from '../modules/admin/adminSettingsModel.js';
import { splitAmounts } from '../modules/orders/orderMoney.js';
import { weekOf } from '../modules/orders/orderController.js';

describe('order money', () => {
  it('splits 600 at 7% into 42 and 558', () => {
    expect(splitAmounts({ unitPrice: 600, quantity: 1, commissionPercent: 7 })).toEqual({
      total: 600, commissionPercent: 7, commissionAmount: 42, sellerAmount: 558,
    });
  });
  it('always adds back up to the total', () => {
    const a = splitAmounts({ unitPrice: 99.99, quantity: 3, commissionPercent: 7 });
    expect(Math.round((a.commissionAmount + a.sellerAmount) * 100)).toBe(29997);
  });
  it('weeks start on Monday, India time', () => {
    expect(weekOf(new Date('2026-12-27T19:00:00Z'))).toBe('2026-12-28'); // Mon 00:30 IST
    expect(weekOf(new Date('2026-12-27T18:00:00Z'))).toBe('2026-12-21'); // Sun 23:30 IST
  });
});

// The rest needs a real database: ORDERS_TEST_MONGO_URI=mongodb://... npm test
// The database named in the URI is DROPPED, so point it at a throwaway one.
const URI = process.env.ORDERS_TEST_MONGO_URI;
(URI ? describe : describe.skip)('checkout end to end', () => {
  const WEBHOOK_SECRET = 'test-webhook-secret';
  const realFetch = global.fetch;
  let buyer, seller, admin, other, store, product, address, linkCount = 0;

  const as = (user) => ({ Authorization: `Bearer ${jwt.sign({ id: user._id }, process.env.JWT_ACCESS_SECRET)}` });

  const mockRazorpay = (handler) => {
    global.fetch = jest.fn(async (url, options = {}) => {
      const body = options.body ? JSON.parse(options.body) : undefined;
      const json = handler?.(String(url), body)
        ?? { id: `plink_${++linkCount}`, short_url: `https://rzp.io/i/${linkCount}`, status: 'created' };
      return { ok: true, status: 200, json: async () => json };
    });
  };

  const hook = (event, order, extra = {}, secret = WEBHOOK_SECRET) => {
    const raw = JSON.stringify({
      event,
      payload: {
        payment_link: { entity: { id: order.payment.linkId, reference_id: String(order._id), amount_paid: Math.round(order.total * 100), ...extra } },
        payment: { entity: { id: 'pay_1' } },
      },
    });
    return request(app)
      .post('/api/webhooks/razorpay-payments')
      .set('Content-Type', 'application/json')
      .set('x-razorpay-signature', crypto.createHmac('sha256', secret).update(raw).digest('hex'))
      .send(raw);
  };

  const buy = async (body = {}) => {
    mockRazorpay();
    const res = await request(app).post('/api/orders').set(as(buyer))
      .send({ productId: String(product._id), addressId: String(address._id), ...body });
    return { res, order: res.body.data && await Order.findById(res.body.data.order._id) };
  };

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET ||= 'test-access-secret';
    await mongoose.connect(URI);
    await mongoose.connection.dropDatabase();
    await Promise.all([Order.init(), User.init(), Store.init()]);
    [buyer, seller, admin, other] = await User.create([
      { name: 'Buyer', email: 'b@t.test' },
      { name: 'Seller', email: 's@t.test', role: 'seller' },
      { name: 'Admin', email: 'a@t.test', role: 'admin' },
      { name: 'Other', email: 'o@t.test' },
    ]);
    store = await Store.create({ name: 'Shop', shortName: 'Shop', category: 'Toys', storeType: 'online', ownerId: seller._id });
    product = await Product.create({ name: 'Kite', price: 600, storeId: store._id, sellable: true });
    address = await Address.create({
      userId: buyer._id, fullName: 'B', phone: '9999999999', addressLine1: '1 Road', city: 'Pune', state: 'MH', pincode: '411001',
    });
    await AdminSettings.create({
      key: 'default', checkoutEnabled: true, razorpayPgKeyId: 'rzp_test_x', razorpayPgKeySecret: 's', razorpayPgWebhookSecret: WEBHOOK_SECRET,
    });
  });
  afterEach(() => { global.fetch = realFetch; });
  afterAll(async () => { await mongoose.disconnect(); });

  it('takes the price from the database and sends it to Razorpay in paise', async () => {
    const { res, order } = await buy({ price: 1, total: 1 });
    expect(res.statusCode).toBe(201);
    expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toMatchObject({ amount: 60000, accept_partial: false, reference_id: String(order._id) });
    expect(order).toMatchObject({ total: 600, commissionAmount: 42, sellerAmount: 558, status: 'created' });
    expect(res.body.data.order.sellerAmount).toBeUndefined();
  });

  it('hides unpaid orders from buyer and seller lists', async () => {
    const mine = await request(app).get('/api/orders').set(as(buyer));
    const theirs = await request(app).get('/api/orders/seller').set(as(seller));
    expect(mine.body.data.orders).toHaveLength(0);
    expect(theirs.body.data.orders).toHaveLength(0);
  });

  it('rejects a bad signature, a wrong amount and a wrong link', async () => {
    const { order } = await buy();
    expect((await hook('payment_link.paid', order, {}, 'wrong')).statusCode).toBe(400);
    expect((await hook('payment_link.paid', order, { amount_paid: 100 })).body.status).toBe('amount-mismatch');
    expect((await hook('payment_link.paid', order, { id: 'plink_nope' })).body.status).toBe('no-match');
    expect((await Order.findById(order._id)).status).toBe('created');
  });

  it('marks paid exactly once even when the webhook repeats at the same time', async () => {
    await Notification.deleteMany({});
    const { order } = await buy();
    const results = await Promise.all([1, 2, 3].map(() => hook('payment_link.paid', order)));
    expect(results.map((r) => r.body.status).sort()).toEqual(['duplicate', 'duplicate', 'paid']);
    expect(await Notification.countDocuments({ type: 'order_received', userId: seller._id })).toBe(1);
    expect(await Notification.countDocuments({ type: 'order_placed', userId: buyer._id })).toBe(1);
  });

  it('walks paid → shipped → delivered, and only for the right people', async () => {
    const { order } = await buy();
    await hook('payment_link.paid', order);
    const path = `/api/orders/seller/${order._id}`;
    expect((await request(app).patch(path).set(as(other)).send({ status: 'shipped' })).statusCode).toBe(404);
    expect((await request(app).get(`/api/orders/${order._id}`).set(as(other))).statusCode).toBe(404);
    expect((await request(app).patch(path).set(as(seller)).send({ status: 'delivered' })).statusCode).toBe(409);
    const shipped = await request(app).patch(path).set(as(seller)).send({ status: 'shipped', courier: 'DTDC', trackingNumber: 'X1' });
    expect(shipped.body.data.order).toMatchObject({ status: 'shipped', courier: 'DTDC', sellerAmount: 558 });
    const seen = await request(app).get(`/api/orders/${order._id}`).set(as(buyer));
    expect(seen.body.data.order).toMatchObject({ status: 'shipped', trackingNumber: 'X1' });
    expect((await request(app).patch(path).set(as(seller)).send({ status: 'delivered' })).statusCode).toBe(200);
  });

  it('lists delivered money as ready and settles it once', async () => {
    const before = await request(app).get('/api/admin/orders/settlements').set(as(admin));
    const [row] = before.body.data.settlements;
    expect(row).toMatchObject({ storeName: 'Shop', ready: 558, waiting: 558 });
    const send = () => request(app).post('/api/admin/orders/settlements/mark-settled').set(as(admin)).send({ orderIds: row.readyOrderIds, reference: 'UTR1' });
    expect((await send()).body.data.settled).toBe(1);
    expect((await send()).body.data.settled).toBe(0);
  });

  it('recovers a lost webhook when the buyer opens the order', async () => {
    const { order } = await buy();
    mockRazorpay(() => ({ id: order.payment.linkId, status: 'paid', amount_paid: 60000, payments: [{ payment_id: 'pay_9' }] }));
    const res = await request(app).get(`/api/orders/${order._id}`).set(as(buyer));
    expect(res.body.data.order.status).toBe('paid');
  });

  it('cancels on expiry but still honours a late payment', async () => {
    const { order } = await buy();
    await hook('payment_link.expired', order);
    expect((await Order.findById(order._id)).status).toBe('cancelled');
    expect((await hook('payment_link.paid', order)).body.status).toBe('paid');
  });

  it('records a refund for admins only', async () => {
    const order = await Order.findOne({ status: 'paid' });
    expect((await request(app).patch(`/api/admin/orders/${order._id}`).set(as(seller)).send({ status: 'refunded' })).statusCode).toBe(403);
    expect((await request(app).patch(`/api/admin/orders/${order._id}`).set(as(admin)).send({ status: 'refunded' })).body.data.order.status).toBe('refunded');
  });

  it('refuses purchases it should not allow', async () => {
    const own = await request(app).post('/api/orders').set(as(seller)).send({ productId: String(product._id), addressId: String(address._id) });
    expect(own.statusCode).toBe(400);
    expect((await buy({ quantity: 11 })).res.statusCode).toBe(400);
    const othersAddress = await request(app).post('/api/orders').set(as(other)).send({ productId: String(product._id), addressId: String(address._id) });
    expect(othersAddress.statusCode).toBe(404);
    await Product.updateOne({ _id: product._id }, { sellable: false });
    expect((await buy()).res.statusCode).toBe(409);
    await Product.updateOne({ _id: product._id }, { sellable: true });
    await AdminSettings.updateOne({ key: 'default' }, { checkoutEnabled: false });
    expect((await buy()).res.statusCode).toBe(503);
    expect((await request(app).get(`/api/products/${product._id}`)).body.data.product.canCheckout).toBe(false);
    await AdminSettings.updateOne({ key: 'default' }, { checkoutEnabled: true });
    expect((await request(app).get(`/api/products/${product._id}`)).body.data.product.canCheckout).toBe(true);
  });

  it('never returns checkout secrets to the admin screen, and sellers cannot approve products', async () => {
    const res = await request(app).get('/api/admin/settings').set(as(admin));
    expect(res.body.data.settings.razorpayPgKeySecret).toBeUndefined();
    expect(res.body.data.settings.razorpayPgWebhookSecret).toBeUndefined();
    const made = await request(app).post('/api/products/mine').set(as(seller)).send({ name: 'P', price: 5, sellable: true });
    expect(made.body.data.product.sellable).toBe(false);
  });
});
