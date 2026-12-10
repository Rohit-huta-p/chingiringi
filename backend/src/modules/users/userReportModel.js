import mongoose from 'mongoose';

// A user's report on another user — filed from a chat thread or a store profile.
// One row per (reporter, reportedUser): the unique index makes re-reports
// idempotent (a second report by the same person is swallowed, not an error).
// Mirrors videoReportModel; rows are the moderation audit trail (who / why /
// when / how resolved) and feed the admin reports reader.
const userReportSchema = new mongoose.Schema({
  reportedUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  reporter:     { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  reason: {
    type: String,
    enum: ['spam', 'inappropriate', 'violence', 'hate', 'misleading', 'copyright', 'other'],
    required: true,
  },
  note:    { type: String, trim: true, maxlength: 300, default: '' },
  // Where the report was filed from — context for the moderator.
  context: { type: String, enum: ['chat', 'profile', 'comment', 'livechat'], default: 'profile' },
  // Chat reports carry the thread id so a moderator has something to look at.
  conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation' },
  // Snapshot of the reported content so a moderator can act on it. Live-chat text
  // is ephemeral, so this is the ONLY record of it. Latest report wins (overwritten
  // on re-report, like conversationId). `kind` names the surface.
  evidence: {
    kind:     { type: String },                         // 'comment' | 'livechat'
    refId:    { type: mongoose.Schema.Types.ObjectId },  // e.g. the comment id
    videoId:  { type: mongoose.Schema.Types.ObjectId },
    streamId: { type: String },
    text:     { type: String, maxlength: 600 },
  },
  // Times this reporter has reported this user (bumped on each re-report).
  count:   { type: Number, default: 0 },
  status:  { type: String, enum: ['open', 'reviewed', 'dismissed'], default: 'open' },
}, { timestamps: true });

userReportSchema.index({ reporter: 1, reportedUser: 1 }, { unique: true });
userReportSchema.index({ status: 1, _id: -1 }); // admin queue reads

export default mongoose.model('UserReport', userReportSchema);
