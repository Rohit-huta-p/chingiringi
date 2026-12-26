import express from 'express';
import {
  createOrder,
  getMyOrders,
  getOrder,
  getSellerOrders,
  updateSellerOrder,
  paymentReturn,
  getAdminOrders,
  updateAdminOrder,
  getSettlements,
  markSettled,
} from './orderController.js';
import { protect } from '../../middleware/authMiddleware.js';

const router = express.Router();
router.get('/payment-return', paymentReturn); // public: the browser lands here
router.use(protect);
router.post('/', createOrder);
router.get('/', getMyOrders);
router.get('/seller', getSellerOrders);
router.patch('/seller/:id', updateSellerOrder);
router.get('/:id', getOrder);

// Mounted under /api/admin, which already applies protect + admin.
export const orderAdminRouter = express.Router();
orderAdminRouter.get('/', getAdminOrders);
orderAdminRouter.get('/settlements', getSettlements);
orderAdminRouter.post('/settlements/mark-settled', markSettled);
orderAdminRouter.patch('/:id', updateAdminOrder);

export default router;
