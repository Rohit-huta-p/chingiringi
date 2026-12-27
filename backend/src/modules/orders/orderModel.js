import mongoose from 'mongoose';

// One product per order (no cart). Everything about the product and the address
// is copied in at purchase time, so later edits never rewrite history.
// Money fields are in rupees; all arithmetic happens in paise (orderMoney.js).
const orderSchema = new mongoose.Schema(
  {
    buyerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    // Absent for platform products (no store).
    storeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', default: null },
    sellerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },

    product: {
      productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
      name: { type: String, required: true },
      imageUrl: { type: String, default: '' },
      unitPrice: { type: Number, required: true },
    },
    quantity: { type: Number, required: true, min: 1, max: 10 },
    address: {
      fullName: String,
      phone: String,
      addressLine1: String,
      addressLine2: String,
      city: String,
      state: String,
      pincode: String,
    },

    total: { type: Number, required: true },
    commissionPercent: { type: Number, required: true },
    commissionAmount: { type: Number, required: true },
    sellerAmount: { type: Number, required: true },

    // created = waiting for money. Only the gateway can move it to paid.
    status: {
      type: String,
      enum: ['created', 'paid', 'shipped', 'delivered', 'cancelled', 'refunded'],
      default: 'created',
    },

    payment: {
      linkId: { type: String, default: '' },
      linkUrl: { type: String, default: '' },
      paymentId: { type: String, default: '' },
      expiresAt: Date,
      paidAt: Date,
    },

    courier: { type: String, default: '' },
    trackingNumber: { type: String, default: '' },
    shippedAt: Date,
    deliveredAt: Date,
    refundedAt: Date,

    // Bookkeeping only: records that the seller's share was sent. No money
    // moves from here.
    settlement: {
      settledAt: Date,
      reference: { type: String, default: '' },
    },
  },
  { timestamps: true },
);

orderSchema.index({ buyerId: 1, createdAt: -1 });
orderSchema.index({ storeId: 1, status: 1, createdAt: -1 });
orderSchema.index({ status: 1, createdAt: -1 });
orderSchema.index({ 'payment.linkId': 1 });

const Order = mongoose.model('Order', orderSchema);

export default Order;
