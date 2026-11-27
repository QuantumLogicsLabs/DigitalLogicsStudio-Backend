// ─── Helpers ──────────────────────────────────────────────────────────────────

const User = require("../models/User");
const UserProgress = require("../models/UserProgress");
const { createHttpError } = require("../utils/httpError");
const { checkMilestones } = require("../services/notificationService");
const { firstAttemptAtOf, firstSolvedAtOf } = require("../services/xpService");

const toDateKey = (date = new Date()) =>
  new Date(date).toISOString().slice(0, 10);

const DAY_MS = 24 * 60 * 60 * 1000;

// Input limits. Everything here lands in one document per user.
const MAX_ID_LENGTH = 120;
const MAX_TITLE_LENGTH = 200;
const MAX_TAGS = 20;
const MAX_TAG_LENGTH = 50;
const MAX_SUBTOPICS = 1000;
const MAX_EQUIVALENT_IDS = 20;

// Concurrent edits to one progress document are retried on fresh data.
const MAX_SAVE_ATTEMPTS = 8;

/**
 * Day an action is logged under. The client sends its local calendar day so
 * activity lands on the day the user actually saw; it is only trusted when it
 * is within a day of the server's UTC date (the most a timezone can differ).
 */
function resolveDateKey(body = {}) {
  const { dateKey } = body;
  if (typeof dateKey === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    const drift = Math.abs(Date.parse(dateKey) - Date.parse(toDateKey()));
    if (drift <= DAY_MS && new Date(dateKey).toISOString().slice(0, 10) === dateKey) return dateKey;
  }
  return toDateKey();
}

/**
 * Day each completed subtopic was read, keyed by subtopic id. Reads saved
 * before read days were recorded fall back to the day the topic was opened.
 */
function getSubtopicReadDays(entry) {
  const recorded = new Map(
    (entry.subtopicReadDays || []).map((r) => [r.subtopicId, r.dateKey]),
  );
  const fallback = entry.openedAt ? toDateKey(entry.openedAt) : null;
  const readDays = Object.create(null);
  (entry.completedSubtopics || []).forEach((id) => {
    const dateKey = recorded.get(id) || fallback;
    if (dateKey) readDays[id] = dateKey;
  });
  return readDays;
}

const makeEventId = (type) =>
  `${type}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

function sanitizeUser(user) {
  return {
    id: user._id,
    name: user.name,
    email: user.email,
    role: user.role || "student",
    solvedProblems: user.solvedProblems || [],
    createdAt: user.createdAt,
  };
}

// ─── Input validation ─────────────────────────────────────────────────────────

function parsePositiveProblemId(problemId) {
  const parsedId = Number(problemId);

  if (!Number.isSafeInteger(parsedId) || parsedId <= 0) {
    throw createHttpError(400, "Problem id must be a positive integer.");
  }

  return parsedId;
}

function readId(value, label) {
  if (typeof value !== "string" || !value.trim() || value.length > MAX_ID_LENGTH || ["__proto__", "constructor", "prototype"].includes(value)) {
    throw createHttpError(400, `${label} must be a non-empty string of at most ${MAX_ID_LENGTH} characters.`);
  }
  return value;
}

function readOptionalString(value, label, maxLength) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw createHttpError(400, `${label} must be a string.`);
  return value.trim().slice(0, maxLength);
}

function readTags(tags) {
  if (tags === undefined || tags === null) return [];
  if (!Array.isArray(tags) || tags.length > MAX_TAGS || tags.some((t) => typeof t !== "string")) {
    throw createHttpError(400, `tags must be an array of at most ${MAX_TAGS} strings.`);
  }
  return tags.map((t) => t.trim().slice(0, MAX_TAG_LENGTH)).filter(Boolean);
}

function readTotalSubtopics(value) {
  if (value === undefined || value === null) return undefined;
  const total = Number(value);
  if (!Number.isInteger(total) || total < 0 || total > MAX_SUBTOPICS) {
    throw createHttpError(400, `totalSubtopics must be a whole number from 0 to ${MAX_SUBTOPICS}.`);
  }
  return total;
}

function readEquivalentIds(value) {
  if (value === undefined || value === null) return [];
  if (
    !Array.isArray(value) ||
    value.length > MAX_EQUIVALENT_IDS ||
    value.some((id) => typeof id !== "string" || !id.trim() || id.length > MAX_ID_LENGTH || ["__proto__", "constructor", "prototype"].includes(id))
  ) {
    throw createHttpError(400, `equivalentSubtopicIds must be an array of at most ${MAX_EQUIVALENT_IDS} ids.`);
  }
  return value;
}

function readProgressPayload(body = {}) {
  const { title, tags, topicId, totalSubtopics, subject } = body || {};

  return {
    title: readOptionalString(title, "title", MAX_TITLE_LENGTH),
    tags: readTags(tags),
    topicId: topicId === undefined || topicId === null ? null : readId(topicId, "topicId"),
    totalSubtopics: readTotalSubtopics(totalSubtopics),
    // Accept "dld" or "coal"; default to "dld" for any unknown value
    subject: subject === "coal" ? "coal" : "dld",
  };
}

// ─── Saving ───────────────────────────────────────────────────────────────────

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Applies `mutate(progress)` and saves. If another request saved this user's
 * progress in the meantime (VersionError from optimistic concurrency), reloads
 * the document and applies the change again, so neither update is lost.
 * `mutate` must work from the document it's given, and returns the response data.
 */
async function updateProgress(req, mutate, modifiedFields = []) {
  for (let attempt = 1; ; attempt += 1) {
    const result = mutate(req.progress);
    modifiedFields.forEach((field) => req.progress.markModified(field));
    try {
      await req.progress.save();
      return result;
    } catch (error) {
      if (error.name !== "VersionError" || attempt >= MAX_SAVE_ATTEMPTS) throw error;
      await pause(5 + Math.random() * 20 * attempt);
      req.progress = await UserProgress.findOne({ userId: req.user._id });
      if (!req.progress) throw error;
    }
  }
}

/** Recalculate completion for a topic entry given its totalSubtopics */
function refreshTopicCompletion(entry) {
  const total = Math.max(entry.totalSubtopics || 0, 1);
  const done = entry.completedSubtopics.length;
  entry.completionPercentage = Math.min(100, Math.round((done / total) * 100));
  entry.status =
    entry.completionPercentage >= 100
      ? "completed"
      : entry.completionPercentage > 0 || entry.openedAt
        ? "in_progress"
        : "not_started";
}

/**
 * Updates the legacy User.solvedProblems list atomically (it used to be a
 * read-modify-save of the whole user document) and mirrors the result onto
 * req.user without marking it dirty. Returns whether anything changed.
 */
async function updateSolvedList(req, operation, problemId) {
  const before = await User.findOneAndUpdate(
    { _id: req.user._id },
    { [operation]: { solvedProblems: problemId } },
    { new: false, projection: { solvedProblems: 1 } },
  ).lean();
  const previous = before?.solvedProblems || [];
  const had = previous.includes(problemId);

  let next = previous;
  if (operation === "$addToSet" && !had) next = [...previous, problemId];
  if (operation === "$pull" && had) next = previous.filter((id) => id !== problemId);

  req.user.solvedProblems = next;
  req.user.unmarkModified("solvedProblems");
  return next !== previous;
}

// ─── Problem progress ─────────────────────────────────────────────────────────

/**
 * POST /api/progress/problems/:problemId/complete
 * Mark a problem as solved (idempotent).
 */
async function completeProblem(req, res, next) {
  try {
    const problemId = parsePositiveProblemId(req.params.problemId);
    let verified = false;
    if (req.body?.circuit !== undefined || process.env.REQUIRE_VERIFIED_CIRCUITS === "true") {
      const problem = await require("../models/Problem").findOne({ id: problemId }).lean();
      if (!problem) throw createHttpError(404, "Problem not found.");
      const result = require("../utils/circuitVerifier").verifyCircuit(problem, req.body?.circuit);
      if (!result.correct) return res.status(422).json({ success: false, message: "Circuit does not match the truth table.", ...result });
      verified = true;
    }
    const { title, tags, topicId, subject } = readProgressPayload(req.body);
    const dateKey = resolveDateKey(req.body);

    await updateProgress(
      req,
      (progress) => {
        const entry = progress.getProblemProgress(problemId, subject);
        const wasSolved = entry.status === "solved";
        entry.title = title || entry.title;
        entry.tags = tags.length ? tags : entry.tags;
        entry.topicId = topicId || entry.topicId;
        entry.subject = subject || entry.subject;
        entry.status = "solved";
        entry.openedAt = entry.openedAt || new Date();
        entry.solvedAt = entry.solvedAt || new Date();
        // Stamped once: a later un-mark clears solvedAt, but the XP for solving
        // this problem stays on the day it was first solved (services/xpService.js).
        entry.firstSolvedAt = firstSolvedAtOf(entry);
        if (verified && !entry.verifiedSolvedAt) entry.verifiedSolvedAt = new Date();
        entry.lastAttemptAt = new Date();

        if (!wasSolved) {
          const day = progress.getActivityDay(dateKey);
          day.solved += 1;
          progress.pushRecentEvent({
            id: makeEventId("problem_solved"),
            type: "problem_solved",
            createdAt: new Date(),
            problemId,
            title: entry.title,
          });
        }
      },
      ["problemProgress", "activityLog", "recentEvents"],
    );

    if (await updateSolvedList(req, "$addToSet", problemId)) {
      // Milestone emails (5, 10, 25 solved, ...). Fire-and-forget — never
      // blocks the response; failures are only logged (notificationService).
      checkMilestones(req.user, req.user.solvedProblems.length);
    }

    res.status(200).json({
      success: true,
      message: "Problem marked as completed.",
      user: sanitizeUser(req.user),
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/progress/problems/:problemId/uncomplete
 * Un-mark a problem as solved.
 */
async function uncompleteProblem(req, res, next) {
  try {
    const problemId = parsePositiveProblemId(req.params.problemId);

    await updateProgress(
      req,
      (progress) => {
        const entry = progress.problemProgress.find(p => p.problemId === problemId);
        if (entry?.status === "solved") {
          // Keep the first-solve date before solvedAt is cleared, so a problem
          // solved before firstSolvedAt existed can't earn its XP a second time.
          entry.firstSolvedAt = firstSolvedAtOf(entry);
          entry.status = entry.attempts > 0 ? "attempted" : "not_started";
          entry.solvedAt = null;
        }
      },
      ["problemProgress"],
    );

    await updateSolvedList(req, "$pull", problemId);

    res.status(200).json({
      success: true,
      message: "Problem un-marked.",
      user: sanitizeUser(req.user),
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/progress/problems/:problemId/attempt
 * Record a problem attempt.
 */
async function recordAttempt(req, res, next) {
  try {
    const problemId = parsePositiveProblemId(req.params.problemId);
    if (process.env.REQUIRE_VERIFIED_CIRCUITS === "true" && !await require("../models/Problem").exists({ id: problemId })) throw createHttpError(404, "Problem not found.");
    const { title, tags, topicId, subject } = readProgressPayload(req.body);
    const dateKey = resolveDateKey(req.body);

    await updateProgress(
      req,
      (progress) => {
        const entry = progress.getProblemProgress(problemId, subject);

        // Read before attempts/openedAt change below: for a problem never
        // attempted this is now, for an older record its original first attempt.
        entry.firstAttemptAt = firstAttemptAtOf(entry) || new Date();
        entry.attempts += 1;
        entry.status = entry.status === "solved" ? "solved" : "attempted";
        entry.openedAt = entry.openedAt || new Date();
        entry.lastAttemptAt = new Date();
        entry.title = title || entry.title;
        entry.tags = tags.length ? tags : entry.tags;
        entry.topicId = topicId || entry.topicId;
        entry.subject = subject || entry.subject;

        const day = progress.getActivityDay(dateKey);
        day.attempts += 1;

        progress.pushRecentEvent({
          id: makeEventId("problem_attempted"),
          type: "problem_attempted",
          createdAt: new Date(),
          problemId,
          title: entry.title,
        });
      },
      ["problemProgress", "activityLog", "recentEvents"],
    );

    res.status(200).json({ success: true, message: "Attempt recorded." });
  } catch (error) {
    next(error);
  }
}

// ─── Topic progress ───────────────────────────────────────────────────────────

/**
 * POST /api/progress/topics/:topicId/open
 * Mark a topic as opened / in_progress.
 */
async function openTopic(req, res, next) {
  try {
    const topicId = readId(req.params.topicId, "Topic id");
    const { title, totalSubtopics, subject } = readProgressPayload(req.body);
    const dateKey = resolveDateKey(req.body);

    const topicProgress = await updateProgress(
      req,
      (progress) => {
        const entry = progress.getTopicProgress(topicId, subject);

        entry.title = title || entry.title;
        if (totalSubtopics !== undefined) entry.totalSubtopics = totalSubtopics;
        entry.openedAt = entry.openedAt || new Date();
        if (entry.status !== "completed") entry.status = "in_progress";
        entry.subject = subject || entry.subject;
        refreshTopicCompletion(entry);

        const day = progress.getActivityDay(dateKey);
        day.topicsOpened += 1;

        progress.pushRecentEvent({
          id: makeEventId("topic_opened"),
          type: "topic_opened",
          createdAt: new Date(),
          topicId,
          title: entry.title,
        });
        return entry;
      },
      ["topicProgress", "activityLog", "recentEvents"],
    );

    res.status(200).json({
      success: true,
      message: "Topic opened.",
      topicProgress,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/progress/topics/:topicId/subtopics/:subtopicId
 * Toggle a subtopic as completed/incomplete.
 */
async function toggleSubtopic(req, res, next) {
  try {
    const topicId = readId(req.params.topicId, "Topic id");
    const subtopicId = readId(req.params.subtopicId, "Subtopic id");
    const { title, totalSubtopics, subject } = readProgressPayload(req.body);
    const equivalentSubtopicIds = readEquivalentIds(req.body?.equivalentSubtopicIds);
    const dateKey = resolveDateKey(req.body);

    const topicProgress = await updateProgress(
      req,
      (progress) => {
        const entry = progress.getTopicProgress(topicId, subject);

        entry.title = title || entry.title;
        if (totalSubtopics !== undefined) entry.totalSubtopics = totalSubtopics;
        entry.openedAt = entry.openedAt || new Date();
        entry.subject = subject || entry.subject;

        const completed = new Set(entry.completedSubtopics);
        const equivalentIds = Array.from(
          new Set([subtopicId, ...equivalentSubtopicIds].filter(Boolean)),
        );
        const isCompleted = equivalentIds.some((id) => completed.has(id));

        const readDays = entry.subtopicReadDays.filter(
          (r) => !equivalentIds.includes(r.subtopicId),
        );
        if (isCompleted) {
          equivalentIds.forEach((id) => completed.delete(id));
        } else {
          if (completed.size >= MAX_SUBTOPICS) throw createHttpError(400, "Too many completed subtopics.");
          completed.add(subtopicId);
          readDays.push({ subtopicId, dateKey });
        }
        entry.completedSubtopics = Array.from(completed);
        entry.subtopicReadDays = readDays;

        const wasCompleted = entry.status === "completed";
        refreshTopicCompletion(entry);

        if (!wasCompleted && entry.status === "completed") {
          entry.completedAt = new Date();
          const day = progress.getActivityDay(dateKey);
          day.topicsCompleted += 1;

          progress.pushRecentEvent({
            id: makeEventId("topic_completed"),
            type: "topic_completed",
            createdAt: new Date(),
            topicId,
            title: entry.title,
          });
        }
        return entry;
      },
      ["topicProgress", "activityLog", "recentEvents"],
    );

    res.status(200).json({
      success: true,
      message: "Subtopic toggled.",
      topicProgress,
    });
  } catch (error) {
    next(error);
  }
}

// ─── Full state snapshot ──────────────────────────────────────────────────────

/**
 * GET /api/progress/snapshot
 * Return the user's full progress state so the frontend can hydrate itself.
 */
async function getSnapshot(req, res, next) {
  try {
    const progress = req.progress;

    const problems = {};
    (progress.problemProgress || []).forEach((p) => {
      problems[p.problemId] = {
        attempts: p.attempts,
        status: p.status,
        openedAt: p.openedAt,
        lastAttemptAt: p.lastAttemptAt,
        solvedAt: p.solvedAt,
        title: p.title,
        tags: p.tags,
        topicId: p.topicId,
        subject: p.subject || "dld",
      };
    });

    const topics = Object.create(null);
    (progress.topicProgress || []).forEach((t) => {
      topics[t.topicId] = {
        status: t.status,
        openedAt: t.openedAt,
        completedAt: t.completedAt,
        completionPercentage: t.completionPercentage,
        completedSubtopics: t.completedSubtopics,
        subtopicReadDays: getSubtopicReadDays(t),
        totalSubtopics: t.totalSubtopics,
        title: t.title,
        subject: t.subject || "dld",
      };
    });

    const activity = {};
    (progress.activityLog || []).forEach((d) => {
      activity[d.dateKey] = {
        attempts: d.attempts,
        solved: d.solved,
        topicsCompleted: d.topicsCompleted,
        topicsOpened: d.topicsOpened,
        subtopicsCompleted: 0,
      };
    });

    // Article reads aren't stored in activityLog — count them per day from
    // each topic's read days so un-marking a subtopic removes it again.
    Object.values(topics).forEach((t) => {
      Object.values(t.subtopicReadDays).forEach((dateKey) => {
        if (!activity[dateKey]) {
          activity[dateKey] = {
            attempts: 0,
            solved: 0,
            topicsCompleted: 0,
            topicsOpened: 0,
            subtopicsCompleted: 0,
          };
        }
        activity[dateKey].subtopicsCompleted += 1;
      });
    });

    res.status(200).json({
      success: true,
      state: {
        problems,
        topics,
        activity,
        recentEvents: progress.recentEvents || [],
      },
    });
  } catch (error) {
    next(error);
  }
}

const getProgress = getSnapshot;

module.exports = {
  completeProblem,
  uncompleteProblem,
  recordAttempt,
  openTopic,
  toggleSubtopic,
  getSnapshot,
  getProgress,
};
