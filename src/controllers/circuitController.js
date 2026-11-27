const { createHttpError } = require("../utils/httpError");
const SavedCircuit = require("../models/SavedCircuit");

// ─── Helpers ──────────────────────────────────────────────────────────────────

function readCircuitPayload(body = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw createHttpError(400, "Circuit must be an object.");
  const { name = "Untitled Circuit", wires = [], placedICs = [], switches, clkHz = 1, clkOn = true } = body;

  if (!Array.isArray(wires) || !Array.isArray(placedICs)) {
    throw createHttpError(400, "wires and placedICs must be arrays.");
  }

  if (switches !== undefined && (!Array.isArray(switches) || switches.length > 8 || switches.some(v => ![0, 1, true, false].includes(v)))) throw createHttpError(400, "switches must contain at most eight binary values.");
  if (typeof clkHz !== "number" || !Number.isFinite(clkHz) || clkHz <= 0 || typeof clkOn !== "boolean") throw createHttpError(400, "Invalid clock settings.");
  if (typeof name !== "string") throw createHttpError(400, "name must be a string.");
  const normalizedSwitches = Array.from({ length: 8 }, (_, i) => switches?.[i] ? 1 : 0);

  return {
    name: String(name).trim().slice(0, 80) || "Untitled Circuit",
    wires,
    placedICs,
    switches: normalizedSwitches,
    clkHz: Number(clkHz) || 1,
    clkOn: Boolean(clkOn),
  };
}

function sanitizeCircuit(doc) {
  return {
    id: doc._id,
    name: doc.name,
    wires: doc.wires,
    placedICs: doc.placedICs,
    switches: doc.switches,
    clkHz: doc.clkHz,
    clkOn: doc.clkOn,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function summarizeCircuit(doc) {
  return {
    id: doc._id,
    name: doc.name,
    wireCount: doc.wireCount || 0,
    icCount: doc.icCount || 0,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

// ─── Controllers ──────────────────────────────────────────────────────────────

/**
 * POST /api/trainer-board/circuits
 * Create a new saved circuit for the authenticated user.
 */
async function saveCircuit(req, res, next) {
  try {
    const payload = readCircuitPayload(req.body);
    const doc = await SavedCircuit.create({ userId: req.user._id, ...payload });

    res.status(201).json({
      success: true,
      message: "Circuit saved.",
      circuit: sanitizeCircuit(doc),
    });
  } catch (error) {
    next(error);
  }
}

/**
 * PUT /api/trainer-board/circuits/:id
 * Overwrite an existing saved circuit owned by the authenticated user.
 */
async function updateCircuit(req, res, next) {
  try {
    const { id } = req.params;
    const payload = readCircuitPayload(req.body);

    const doc = await SavedCircuit.findOwnedById(id, req.user._id);
    if (!doc) {
      throw createHttpError(404, "Saved circuit not found.");
    }

    Object.assign(doc, payload);
    await doc.save();

    res.status(200).json({
      success: true,
      message: "Circuit updated.",
      circuit: sanitizeCircuit(doc),
    });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/trainer-board/circuits
 * List the authenticated user's saved circuits (summaries only — no
 * wires/placedICs payload, to keep the list endpoint light).
 */
async function listCircuits(req, res, next) {
  try {
    const docs = await SavedCircuit.aggregate([
      { $match: { userId: req.user._id } },
      { $sort: { updatedAt: -1 } },
      { $project: { name: 1, createdAt: 1, updatedAt: 1, wireCount: { $size: { $ifNull: ["$wires", []] } }, icCount: { $size: { $ifNull: ["$placedICs", []] } } } },
    ]);

    res.status(200).json({
      success: true,
      circuits: docs.map(summarizeCircuit),
    });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/trainer-board/circuits/:id
 * Fetch one full saved circuit (with wires/placedICs) owned by the user.
 */
async function getCircuit(req, res, next) {
  try {
    const { id } = req.params;
    const doc = await SavedCircuit.findOwnedById(id, req.user._id);
    if (!doc) {
      throw createHttpError(404, "Saved circuit not found.");
    }

    res.status(200).json({
      success: true,
      circuit: sanitizeCircuit(doc),
    });
  } catch (error) {
    next(error);
  }
}

/**
 * DELETE /api/trainer-board/circuits/:id
 */
async function deleteCircuit(req, res, next) {
  try {
    const { id } = req.params;
    const doc = await SavedCircuit.findOwnedById(id, req.user._id);
    if (!doc) {
      throw createHttpError(404, "Saved circuit not found.");
    }

    await doc.deleteOne();

    res.status(200).json({
      success: true,
      message: "Circuit deleted.",
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  saveCircuit,
  updateCircuit,
  listCircuits,
  getCircuit,
  deleteCircuit,
};
