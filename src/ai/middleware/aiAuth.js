const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const User = require("../../models/User");

async function requireAiAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = /^Bearer\s+(.+)$/i.exec(header)?.[1]?.trim() || req.cookies?.token;
  if (!token) {
    if (process.env.NODE_ENV !== "production" && isLocalDevRequest(req)) {
      req.user = null;
      return next();
    }
    return res.status(401).json({
      error: "Authentication required. Please log in to use DLS Mentor.",
    });
  }

  if (!process.env.JWT_SECRET) {
    return res.status(500).json({ error: "Server misconfiguration: missing JWT secret." });
  }

  jwt.verify(token, process.env.JWT_SECRET, (err, decoded) => {
    if (err) {
      const message =
        err.name === "TokenExpiredError"
          ? "Session expired. Please log in again."
          : "Invalid authentication token.";
      return res.status(401).json({ error: message });
    }
    req.user = decoded;
    next();
  });
}

module.exports = { requireAiAuth };
