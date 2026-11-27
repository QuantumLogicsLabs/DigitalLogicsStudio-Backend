const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { isRevoked } = require("../../services/sessionService");
const User = require("../../models/User");

async function requireAiAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = /^Bearer\s+(.+)$/i.exec(header)?.[1]?.trim() || req.cookies?.token;
  if (!token) {
    const loopback = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
    if (process.env.NODE_ENV === "development" && process.env.AI_ALLOW_LOCAL_ANONYMOUS === "true" && loopback && !req.headers["x-forwarded-for"]) {
      req.user = null;
      return next();
    }
    return res.status(401).json({ error: "Authentication required. Please log in to use DLS Mentor." });
  }
  if (!process.env.JWT_SECRET) return res.status(500).json({ error: "Server authentication unavailable." });
  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
  } catch {
    return res.status(401).json({ error: "Invalid or expired authentication token." });
  }
  if (!mongoose.isObjectIdOrHexString(decoded?.userId)) return res.status(401).json({ error: "Invalid authentication token." });
  try {
    if (await isRevoked(token)) return res.status(401).json({ error: "Session has been signed out." });
    const user = await User.findById(decoded.userId).select("_id name role sessionVersion");
    if (!user || (decoded.sv || 0) !== (user.sessionVersion || 0)) {
      return res.status(401).json({ error: "Session is no longer valid. Please log in again." });
    }
    req.user = user;
    return next();
  } catch (error) { return next(error); }
}
module.exports = { requireAiAuth };
