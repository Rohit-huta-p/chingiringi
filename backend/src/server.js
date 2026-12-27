import { createServer } from 'http';
import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import app from './app.js';
import connectDB from './config/db.js';
import User from './modules/users/userModel.js';
import { attachStreamSocket } from './modules/streams/streamSocket.js';
import { attachChatSocket } from './modules/chat/chatSocket.js';
import { onStreamClosed } from './modules/streams/streamLifecycle.js';
import { startLiveSweeper } from './modules/streams/liveSweeper.js';

const PORT = process.env.PORT || 5000;

// ── HTTP + Socket.io ────────────────────────────────────────────────────────
const httpServer = createServer(app);
// Load balancers reuse idle connections (AWS ALB: up to 60 s). Node's 5 s default
// closes them first and the balancer answers 502, so keep ours open longer.
httpServer.keepAliveTimeout = 65_000;
httpServer.headersTimeout = 66_000;

export const io = new Server(httpServer, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
});

// Namespace for live streams
const streamNs = io.of('/stream');

// ── Socket auth middleware ──────────────────────────────────────────────────
streamNs.use(async (socket, next) => {
  const token = socket.handshake.auth?.token
    || socket.handshake.headers?.authorization?.split(' ')[1];

  if (!token) {
    // Allow unauthenticated connections (viewers can be guests)
    socket.data.user = null;
    return next();
  }
  try {
    const decoded = jwt.verify(token, process.env.JWT_ACCESS_SECRET);
    const user = await User.findById(decoded.id).select('_id name role avatarUrl').lean();
    socket.data.user = user || null;
  } catch {
    socket.data.user = null;
  }
  next();
});

// Attach all stream event handlers
attachStreamSocket(streamNs);

// Tell viewers and the broadcaster when a stream ends, however it ended.
onStreamClosed((stream, reason) => {
  streamNs.to(`stream:${stream._id}`).emit('stream_ended', {
    streamId: stream._id.toString(),
    storeId: stream.storeId.toString(),
    reason,
  });
});

// ── Chat namespace (buyer ⇄ seller messaging) ───────────────────────────────
// Auth is required here — attachChatSocket drops any socket without a user.
const chatNs = io.of('/chat');
chatNs.use(async (socket, next) => {
  const token = socket.handshake.auth?.token
    || socket.handshake.headers?.authorization?.split(' ')[1];

  if (!token) {
    socket.data.user = null;
    return next();
  }
  try {
    const decoded = jwt.verify(token, process.env.JWT_ACCESS_SECRET);
    const user = await User.findById(decoded.id).select('_id name role').lean();
    socket.data.user = user || null;
  } catch {
    socket.data.user = null;
  }
  next();
});

attachChatSocket(chatNs);

// ── Start server ────────────────────────────────────────────────────────────
// Listen only once MongoDB is up: a deploy with a bad URI or a blocked IP then
// never passes its health check, and the old version keeps serving.
connectDB().then(() => {
  httpServer.listen(PORT, () => {
    console.log(`Server running in ${process.env.NODE_ENV} mode on port ${PORT}`);
    startLiveSweeper();
  });
});

// ── Graceful shutdown ───────────────────────────────────────────────────────
// The host sends SIGTERM before it replaces an instance.
let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received, shutting down`);
  setTimeout(() => process.exit(1), 10_000).unref(); // if a connection won't drain
  // Drops sockets (clients reconnect to the new instance) and stops the HTTP server.
  io.close(async () => {
    await mongoose.disconnect();
    process.exit(0);
  });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

process.on('unhandledRejection', (err) => {
  console.log('UNHANDLED REJECTION! 💥 Shutting down...');
  console.log(err.name, err.message);
  httpServer.close(() => {
    process.exit(1);
  });
});
