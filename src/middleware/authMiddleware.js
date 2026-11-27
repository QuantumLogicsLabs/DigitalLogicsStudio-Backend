const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { isRevoked } = require("../services/sessionService");
const User = require("../models/User");
const { createHttpError } = require("../utils/httpError");

// Only the fields actually needed for auth checks + the lightweight
// legacy solvedProblems array. Progress detail lives in UserProgress, and the
// (potentially large) avatar is loaded only by the endpoints that return it.
const AUTH_SELECT_FIELDS = "_id name email createdAt solvedProblems notifications role sessionVersion";

async function protect(req, res, next) {
  const token = req.cookies?.token;

  if (!token) {
    return next(
      createHttpError(
        401,
        "Kindly log in or sign up for a better experience and to save your progress.",
      ),
    );
  }

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
  } catch {
    return next(createHttpError(401, "Session is invalid or has expired."));
  }

  if (!mongoose.isObjectIdOrHexString(decoded?.userId)) return next(createHttpError(401, "Invalid session."));
  try {
    if (await isRevoked(token)) return next(createHttpError(401, "Session has been signed out."));
    const user = await User.findById(decoded.userId).select(AUTH_SELECT_FIELDS);

    if (!user) {
      return next(createHttpError(401, "User account no longer exists."));
    }

    if ((decoded.sv || 0) !== (user.sessionVersion || 0)) {
      return next(createHttpError(401, "Your password was changed. Please log in again."));
    }

    req.user = user;
    req.authSessionVersion = decoded.sv || 0;
    next();
  } catch (error) {
    // A database problem is a server error, not a reason to sign the user out.
    next(error);
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(createHttpError(403, "You do not have permission to perform this action."));
    }
    next();
  };
}

module.exports = { protect, requireRole };
