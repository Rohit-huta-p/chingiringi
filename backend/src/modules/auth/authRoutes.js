import express from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import {
  signup,
  login,
  googleAuth,
  sendOtp,
  verifyOtp,
  logout,
  refresh,
  forgotPassword,
  resetPassword,
  getMe,
} from './authController.js';
import { protect } from '../../middleware/authMiddleware.js';
import { normalizeMobile } from '../../services/sms.js';

const router = express.Router();

// Login / Google / OTP-verify: attempt endpoints, keyed by IP. Raised from
// 5/min — a phone login is send→verify (+ a typo retry), and testers often
// share one public IP (office Wi-Fi, mobile CGNAT, the internal-test group),
// so 5/min surfaced a bogus 429. 20/min is safe: OTPs expire in 5 min (brute
// force infeasible) and passwords are hash-checked.
const loginLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many attempts, please wait a minute and try again.',
});

// OTP *send* is double-guarded:
//  • a looser per-IP limiter in front caps one IP spraying many numbers
//    (SMS-bomb); without it, per-number keying would leave only the global
//    400/15min as the per-IP ceiling.
//  • a per-number limiter caps codes to one handset and stops testers on one
//    Wi-Fi blocking each other. Its key is normalized the same way sms.js
//    dials MSG91, so +91…, 0-prefixed, spaced and bare forms of one number
//    share a bucket (no format-swap bypass).
const sendOtpIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many codes requested from this network. Please wait a few minutes.',
});

const sendOtpLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const phone = req.body?.phone ? normalizeMobile(req.body.phone) : '';
    const email = req.body?.email ? String(req.body.email).trim().toLowerCase() : '';
    return phone || email || ipKeyGenerator(req.ip);
  },
  message: 'Too many codes requested for this number. Please wait a few minutes.',
});

router.post('/signup', signup);
router.post('/login', loginLimiter, login);
router.post('/google', loginLimiter, googleAuth);
router.post('/send-otp', sendOtpIpLimiter, sendOtpLimiter, sendOtp);
router.post('/verify-otp', loginLimiter, verifyOtp);
router.post('/logout', protect, logout);
router.post('/refresh', refresh);
router.post('/forgot-password', forgotPassword);
router.post('/reset-password', resetPassword);
router.get('/me', protect, getMe);

export default router;
