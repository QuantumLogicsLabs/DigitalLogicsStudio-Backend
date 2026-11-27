const { randomUUID } = require("node:crypto");
const User = require("../models/User");
const EmailQueue = require("../models/EmailQueue");
const { getTransporter } = require("../utils/email");

// Delay (minutes) before retry #2, #3, #4... last value repeats after that.
const BACKOFF_MINUTES = [1, 5, 15];

async function enqueueEmail({ userId = null, recipient, type, subject, html, text = "", meta = {}, dedupeKey }) {
  try {
    return await EmailQueue.create({ userId, recipient, type, subject, html, text, meta, ...(dedupeKey ? { dedupeKey } : {}) });
  } catch (error) {
    if (error.code !== 11000 || !dedupeKey) throw error;
    const existing = await EmailQueue.findOne({ dedupeKey });
    if (!existing) throw error;
    return existing;
  }
}

async function attemptSend(doc) {
  const mailer = getTransporter();
  await mailer.sendMail({
    from: `"${process.env.EMAIL_FROM_NAME || "Digital Logics Studio"}" <${process.env.GMAIL_USER}>`,
    to: doc.recipient,
    subject: doc.subject,
    text: doc.text,
    html: doc.html,
  });
}

/** Attempt to send a single queued email and persist the resulting state. */
async function processQueueItem(doc) {
  const now = new Date();
  const leaseToken = randomUUID();
  const claimed = await EmailQueue.findOneAndUpdate({
    _id: doc._id, status: "pending", nextAttemptAt: { $lte: now },
    $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }],
  }, { $set: { leaseToken, leaseUntil: new Date(now.getTime() + 300000), lastAttemptAt: now } }, { new: true });
  if (!claimed) return null;
  const result = { leaseToken: null, leaseUntil: null };
  if (claimed.userId && !await User.exists({ _id: claimed.userId, "notifications.optedOut": { $ne: true } })) {
    result.status = "cancelled";
  } else if (claimed.attempts >= claimed.maxAttempts) {
    result.status = "failed";
  } else {
    // Persist the attempt before sending, so worker crashes cannot reset the retry budget.
    const reserved = await EmailQueue.updateOne({ _id: claimed._id, leaseToken }, { $inc: { attempts: 1 } });
    if (!reserved.matchedCount) return null;
    const attempts = claimed.attempts + 1;
    try {
      await attemptSend(claimed);
      Object.assign(result, { status: "sent", sentAt: new Date(), lastError: null });
    } catch (err) {
      result.lastError = String(err.message || "Delivery failed").slice(0, 500);
      if (attempts >= claimed.maxAttempts) result.status = "failed";
      else result.nextAttemptAt = new Date(Date.now() + BACKOFF_MINUTES[Math.min(attempts - 1, BACKOFF_MINUTES.length - 1)] * 60000);
    }
  }
  return EmailQueue.findOneAndUpdate({ _id: claimed._id, leaseToken }, { $set: result }, { new: true });
}

/**
 * Enqueue a notification and immediately attempt to send it inline.
 *
 * Why inline instead of "insert and wait for the worker"? Production runs on
 * Vercel serverless, where nothing persists between requests — a polling
 * worker would never actually run there. Sending inline gets the email out
 * within the same request in the common case, while still writing to
 * EmailQueue first so a transient failure is durable and gets retried by the
 * cron-driven worker below instead of being silently lost.
 *
 * Callers should NOT let a rejection here fail the parent request (signup,
 * marking a problem solved, etc). Wrap calls in try/catch and just log.
 */
async function enqueueAndSend(payload) {
  const doc = await enqueueEmail(payload);
  return (await processQueueItem(doc)) || doc;
}

/** Batch-process anything pending and due — used by the retry worker/cron. */
async function processPendingEmails(batchSize = 20) {
  const now = new Date();
  const due = await EmailQueue.find({
    status: "pending",
    nextAttemptAt: { $lte: now },
    $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }],
  })
    .sort({ nextAttemptAt: 1 })
    .limit(batchSize);

  const results = { processed: 0, sent: 0, failed: 0, stillPending: 0, cancelled: 0 };

  for (const doc of due) {
    const updated = await processQueueItem(doc);
    if (!updated) continue;
    results.processed += 1;
    if (updated.status === "cancelled") results.cancelled += 1;
    else if (updated.status === "sent") results.sent += 1;
    else if (updated.status === "failed") results.failed += 1;
    else results.stillPending += 1;
  }

  return results;
}

module.exports = { enqueueEmail, enqueueAndSend, processQueueItem, processPendingEmails };
