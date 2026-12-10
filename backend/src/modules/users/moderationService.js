import UserReport from './userReportModel.js';
import { sendMail, isEmailConfigured } from '../../services/email.js';

/**
 * File a user-on-user report, idempotently. One row per (reporter, reportedUser):
 * a repeat report REOPENS the row (status → 'open') and bumps `count`, so a user
 * who was reviewed/dismissed then reported again resurfaces in the moderation
 * queue instead of being silently swallowed by the unique index.
 *
 * Best-effort alert: emails MODERATION_ALERT_EMAIL when that env var and an email
 * transport are both configured — failures are logged, never surfaced to the
 * reporter (the report is already persisted). App Store Guideline 1.2.
 *
 * @param {{ reporter, reportedUser, reason, note?, context?, conversationId?, evidence? }} p
 */
export async function fileUserReport({ reporter, reportedUser, reason, note = '', context = 'profile', conversationId, evidence }) {
  const report = await UserReport.findOneAndUpdate(
    { reporter, reportedUser },
    {
      $set: {
        reason, note, context, status: 'open',
        ...(conversationId ? { conversationId } : {}),
        ...(evidence ? { evidence } : {}),
      },
      $inc: { count: 1 },
    },
    { upsert: true, new: true },
  );

  if (process.env.MODERATION_ALERT_EMAIL && isEmailConfigured()) {
    sendMail({
      to: process.env.MODERATION_ALERT_EMAIL,
      subject: `[Chingiringi] User reported — ${reason}`,
      text:
        `A user was reported.\n\n` +
        `Reported user: ${reportedUser}\n` +
        `Reporter: ${reporter}\n` +
        `Reason: ${reason}\n` +
        `Context: ${context}\n` +
        (conversationId ? `Conversation: ${conversationId}\n` : '') +
        (evidence?.text ? `Reported content: ${evidence.text}\n` : '') +
        `Times reported by this reporter: ${report.count}\n` +
        `Note: ${note || '(none)'}\n`,
    }).catch((e) => console.warn('[moderation] alert email failed:', e.message));
  }

  return report;
}
