// MUST be the first import: this side-effect import runs dotenv.config() during
// its own evaluation, and ESM evaluates imports in source order — so env is
// loaded before any other module below is imported. (A bare `dotenv.config()`
// statement runs AFTER all imports, so any module that reads process.env at
// import time would see empty values — the bug that wedged KYC uploads off.)
import 'dotenv/config';
import 'express-async-errors';

import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';

import { notFound, errorHandler } from './middleware/errorMiddleware.js';
import authRoutes from './modules/auth/authRoutes.js';
import dealRoutes from './modules/deals/dealRoutes.js';
import categoryRoutes from './modules/categories/categoryRoutes.js';
import bannerRoutes from './modules/banners/bannerRoutes.js';
import walletRoutes from './modules/wallet/walletRoutes.js';
import shareRoutes from './modules/shares/shareRoutes.js';
import shareRedirectRoutes from './modules/shares/shareRedirectRoutes.js';
import referralRoutes from './modules/referrals/referralRoutes.js';
import referralRedirectRoutes from './modules/referrals/referralRedirect.js';
import profileRoutes from './modules/users/profileRoutes.js';
import addressRoutes from './modules/addresses/addressRoutes.js';
import adminRoutes from './modules/admin/adminRoutes.js';
import couponRoutes from './modules/coupons/couponRoutes.js';
import productRoutes from './modules/products/productRoutes.js';
import reviewRoutes from './modules/reviews/reviewRoutes.js';
import clickRoutes from './modules/clicks/clickRoutes.js';
import notificationRoutes from './modules/notifications/notificationRoutes.js';
import storeRoutes from './modules/stores/storeRoutes.js';
import paymentsWebhookRoutes, { cashfreeRouter } from './modules/payments/paymentsRoutes.js';
import videoRoutes from './modules/videos/videoRoutes.js';
import videoWebhookRoutes from './modules/videos/videoWebhookRoutes.js';
import legalRoutes from './modules/legal/legalRoutes.js';
import followRoutes from './modules/follows/followRoutes.js';
import streamRoutes from './modules/streams/streamRoutes.js';
import streamWebhookRoutes from './modules/streams/streamWebhookRoutes.js';
import orderRoutes from './modules/orders/orderRoutes.js';
import orderWebhookRoutes from './modules/orders/orderWebhook.js';
import chatRoutes from './modules/chat/chatRoutes.js';
import configRoutes from './modules/config/configRoutes.js';
import { activeProvider } from './services/videoProvider.js';

const app = express();
app.set('trust proxy', 1); // Enable trust proxy for Render load balancer to recognize HTTPS cookies

console.log(`[videos] provider: ${activeProvider()}`); // confirms which host (cloudflare|mux) is active at boot


// Security HTTP headers
app.use(helmet());

// CORS runs BEFORE the rate limiter (and anything else that can reject a request)
// so that even 429 / error responses still carry Access-Control-Allow-Origin.
// Otherwise a rate-limited request reaches the browser without CORS headers and
// is reported as a misleading "No 'Access-Control-Allow-Origin' header" error.
const allowedOrigins = [
  'http://localhost:8081',
  'http://localhost:8082',
  'http://localhost:8083',
  'http://localhost:8001',
  'http://localhost:8000',
  'http://192.168.1.55:8081',
  'http://192.168.1.48:8082',
  'http://192.168.1.55:8082',
  'http://192.168.1.107:8081',
  'http://192.168.1.107:8082',
  'https://chingiringi-web-app.onrender.com',
  'https://chingiring-web-app.onrender.com',
  'https://chingiringi.com',
  'https://chingiringi.ai',
];
// Dev convenience: the Expo web build is served from whatever LAN IP your
// machine has today, so hard-coding each one (192.168.1.55, .107, …) meant a
// new address silently broke login with a CORS "(cancelled)" request. In
// development, accept localhost + any private-network origin instead. Production
// stays locked to the explicit allowlist above.
const PRIVATE_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d+)?$/;
const isDevOrigin = (origin) => process.env.NODE_ENV !== 'production' && PRIVATE_ORIGIN.test(origin);

app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (mobile apps, Postman, curl)
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin) || isDevOrigin(origin)) return callback(null, true);
    callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
}));

// Rate limiting — skip CORS preflights (OPTIONS carry no auth and shouldn't burn
// quota) and give a real app session headroom: it fires many calls per screen, so
// the old 100/15min tripped mid-upload and surfaced as a bogus CORS error.
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: process.env.NODE_ENV === 'development' ? 2000 : 400,
  standardHeaders: true,
  legacyHeaders: false,
  // Gateway webhooks are signature-checked and must not be throttled.
  skip: (req) => req.method === 'OPTIONS' || req.path.startsWith('/api/webhooks/'),
});
app.use(limiter);

// Razorpay webhook needs the RAW request body to verify the HMAC signature, so
// it is mounted BEFORE express.json() (which would parse & discard the bytes).
app.use('/api/webhooks/razorpay', express.raw({ type: '*/*' }), paymentsWebhookRoutes);
app.use('/api/webhooks/razorpay-payments', express.raw({ type: '*/*' }), orderWebhookRoutes);
app.use('/api/webhooks/cashfree', express.raw({ type: '*/*' }), cashfreeRouter);
// Video-provider webhook (Cloudflare or Mux, per VIDEO_PROVIDER). Neutral path
// `/video` is canonical; `/cloudflare-stream` kept as an alias. Both need the RAW
// body for HMAC signature verification, so they mount before express.json().
app.use('/api/webhooks/video', express.raw({ type: '*/*' }), videoWebhookRoutes);
app.use('/api/webhooks/cloudflare-stream', express.raw({ type: '*/*' }), videoWebhookRoutes);
// Mux LIVE-stream lifecycle webhook (video.live_stream.active/idle) — RAW body
// for HMAC. Optional: streaming works without it; it keeps status honest.
app.use('/api/webhooks/mux-live', express.raw({ type: '*/*' }), streamWebhookRoutes);

// Body parser
app.use(express.json({ limit: '10kb' }));
app.use(express.urlencoded({ extended: true, limit: '10kb' }));

// Cookie parser
app.use(cookieParser(process.env.COOKIE_SECRET));

// (CORS is configured above, before the rate limiter, so error/429 responses
// keep their Access-Control-Allow-Origin header.)

// Development logging
if (process.env.NODE_ENV === 'development') {
  app.use(morgan('dev'));
}

// Basic health check route
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'success', message: 'API is running' });
});

// Routes
app.use('/auth', authRoutes);
app.use('/r', referralRedirectRoutes);
app.use('/api/deals', dealRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/banners', bannerRoutes);
app.use('/api/wallet', walletRoutes);
app.use('/api/shares', shareRoutes);
app.use('/api/referrals', referralRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/addresses', addressRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/coupons', couponRoutes);
app.use('/api/products', productRoutes);
app.use('/api/products', reviewRoutes);
app.use('/api/clicks', clickRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/stores', storeRoutes);
app.use('/api/users', followRoutes);
app.use('/api/streams', streamRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/videos', videoRoutes);
app.use('/api/config', configRoutes);
app.use('/s', shareRedirectRoutes);

// Public legal pages for store listings (Google Play, etc.) — plain HTML, no auth.
app.use('/', legalRoutes);

// Unhandled routes
app.all('*', notFound);

// Global error handler
app.use(errorHandler);

export default app;
