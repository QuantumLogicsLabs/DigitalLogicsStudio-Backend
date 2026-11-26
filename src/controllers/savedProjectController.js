const { createHttpError } = require("../utils/httpError");
const SavedProject = require("../models/SavedProject");

const MAX_VERSIONS = 10;

function sanitizeSummary(doc) {
  return {
    id: doc._id,
    name: doc.name,
    versionCount: doc.versionCount,
    updatedAt: doc.updatedAt,
    lastSavedAt: doc.lastSavedAt || null,
  };
}

function sanitizeFull(doc) {
  return {
    id: doc._id,
    name: doc.name,
    versions: doc.versions,
    updatedAt: doc.updatedAt,
  };
}

/**
 * POST /api/boolforge-projects
 * Upsert by (userId, name): existing project gets a new version prepended
 * (capped at MAX_VERSIONS); a new name creates a fresh project.
 */
async function saveProject(req, res, next) {
  try {
    const { name, sheets } = req.body || {};
    if (typeof name !== "string") throw createHttpError(400, "A project name is required.");
    const trimmedName = name.trim().slice(0, 80);
    if (!trimmedName) throw createHttpError(400, "A project name is required.");
    if (!Array.isArray(sheets) || sheets.length === 0) {
      throw createHttpError(400, "sheets must be a non-empty array.");
    }

    const newVersion = { sheets, time: Date.now() };

    // One atomic upsert: prepend the version (keeping the newest
    // MAX_VERSIONS) or create the project. Read-then-write here lost versions
    // and hit duplicate-key errors when two saves of one name overlapped.
    const doc = await SavedProject.findOneAndUpdate(
      { userId: req.user._id, name: trimmedName },
      { $push: { versions: { $each: [newVersion], $position: 0, $slice: MAX_VERSIONS } } },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
    );

    res.status(200).json({ success: true, message: "Project saved.", project: sanitizeFull(doc) });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/boolforge-projects
 * Summaries only — no sheets payload, keeps the list light (same
 * reasoning as trainer-board's listCircuits).
 */
async function listProjects(req, res, next) {
  try {
    const docs = await SavedProject.aggregate([
      { $match: { userId: req.user._id } },
      { $sort: { updatedAt: -1 } },
      { $project: { name: 1, updatedAt: 1, versionCount: { $size: "$versions" }, lastSavedAt: { $arrayElemAt: ["$versions.time", 0] } } },
    ]);
    res.status(200).json({ success: true, projects: docs.map(sanitizeSummary) });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/boolforge-projects/:id
 * Full project including all versions (frontend loads versions[0], the
 * most recent, but the full history is available for a future "restore
 * an older version" feature without another schema change).
 */
async function getProject(req, res, next) {
  try {
    const doc = await SavedProject.findOwnedById(req.params.id, req.user._id);
    if (!doc) throw createHttpError(404, "Project not found.");
    res.status(200).json({ success: true, project: sanitizeFull(doc) });
  } catch (error) {
    next(error);
  }
}

async function deleteProject(req, res, next) {
  try {
    const doc = await SavedProject.findOwnedById(req.params.id, req.user._id);
    if (!doc) throw createHttpError(404, "Project not found.");
    await doc.deleteOne();
    res.status(200).json({ success: true, message: "Project deleted." });
  } catch (error) {
    next(error);
  }
}

module.exports = { saveProject, listProjects, getProject, deleteProject };
