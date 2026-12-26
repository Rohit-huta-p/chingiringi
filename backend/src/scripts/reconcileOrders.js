// Safety net for lost webhooks: asks Razorpay about unpaid orders from the
// last two days. Run on a schedule: npm run cron:reconcile-orders
import 'dotenv/config';
import mongoose from 'mongoose';
import connectDB from '../config/db.js';
import Order from '../modules/orders/orderModel.js';
import '../modules/users/userModel.js';
import { reconcileOrder } from '../modules/orders/orderService.js';

await connectDB();
const open = await Order.find({
  status: 'created',
  createdAt: { $gte: new Date(Date.now() - 48 * 3600_000) },
});
for (const order of open) await reconcileOrder(order);
console.log(`[orders] checked ${open.length} unpaid order(s)`);
// Give fire-and-forget push notifications a moment before the process ends.
await new Promise((r) => setTimeout(r, 3000));
await mongoose.disconnect();
