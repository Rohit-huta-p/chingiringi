import express from 'express';
import {
  getConversations,
  getOrCreateConversation,
  getMessages,
  sendMessage,
  markRead,
  getUnreadTotal,
  respondToOffer,
  getConversationContext,
  reportConversation,
  blockConversation,
  unblockConversation,
} from './chatController.js';
import { protect } from '../../middleware/authMiddleware.js';

const router = express.Router();

// Every chat endpoint requires auth — no guest messaging.
router.use(protect);

router.get('/unread', getUnreadTotal);

router.route('/conversations')
  .get(getConversations)
  .post(getOrCreateConversation);

router.route('/conversations/:id/messages')
  .get(getMessages)
  .post(sendMessage);

router.post('/conversations/:id/read', markRead);

router.get('/conversations/:id/context', getConversationContext);
router.post('/conversations/:id/offers/:messageId/respond', respondToOffer);

// Moderation (App Store Guideline 1.2): report / block the other party.
router.post('/conversations/:id/report', reportConversation);
router.route('/conversations/:id/block')
  .post(blockConversation)
  .delete(unblockConversation);

export default router;
