const jwt = require("jsonwebtoken");
const { revokeToken } = require("../services/sessionService");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const UserProgress = require("../models/UserProgress");
const EmailQueue = require("../models/EmailQueue");
const SavedCircuit = require("../models/SavedCircuit");
const CustomComponent = require("../models/CustomComponent");
const SavedProject = require("../models/SavedProject");
const BoardComment = require("../models/BoardComment");
const {
  assertAuthConfig,
  clearAuthCookie,
  generateToken,
  setAuthCookie,
} = require("../utils/token");
const { createHttpError } = require("../utils/httpError");
const { sendPasswordResetOTP } = require("../utils/email");
const {
  OTP_TTL_MS,
  RESET_TOKEN_TTL_MS,
  MAX_OTP_ATTEMPTS,
  generateOTP,
  hashValue,
  generateResetToken,
} = require("../utils/otp");
const { sendWelcomeNotification } = require("../services/notificationService");

// Data-URL avatars are stored inline on the User document (see
// models/User.js for why). This caps the *encoded* string length so a
// malformed/oversized payload fails with a clear 400 instead of relying
// solely on the body-parser's 413. Kept a little above the frontend's 5MB
// raw-file cap to account for base64's ~33% size inflation.
const MAX_AVATAR_DATA_URL_LENGTH = 7 * 1024 * 1024; // ~7MB of encoded text
// Raster images only: an SVG "image" can carry script.
const AVATAR_DATA_URL_PATTERN = /^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

const MAX_EMAIL_LENGTH = 254;
const MIN_PASSWORD_LENGTH = 8;
// bcrypt only uses the first 72 bytes; anything far beyond that is a mistake or abuse.
const MAX_PASSWORD_LENGTH = 128; // Legacy login compatibility
const MAX_PASSWORD_BYTES = 72;

function sanitizeUser(user, avatarUrl = user.avatarUrl) {
  return {
    id: user._id,
    name: user.name,
    email: user.email,
    role: user.role || "student",
    avatarUrl: avatarUrl || null,
    solvedProblems: user.solvedProblems || [],
    createdAt: user.createdAt,
    emailNotificationsOptedOut: user.notifications?.optedOut || false,
  };
}

/**
 * `protect` doesn't load the avatar (it can be megabytes). Endpoints that
 * return the user load it here, so the frontend — which replaces its user
 * object with each response — never loses the photo.
 */
async function loadAvatarUrl(userId) {
  const doc = await User.findById(userId).select("avatarUrl").lean();
  return doc?.avatarUrl || null;
}

/** Rejects non-string input (e.g. `{ "$ne": null }`) with a 400 instead of a crash. */
function requireString(value, message) {
  if (typeof value !== "string" || !value.trim()) {
    throw createHttpError(400, message);
  }
  return value;
}

function validateEmail(email) {
  return email.length <= MAX_EMAIL_LENGTH && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

function validateNewPassword(password, label = "Password") {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw createHttpError(400, `${label} must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
  }
  if (Buffer.byteLength(password, "utf8") > MAX_PASSWORD_BYTES) {
    throw createHttpError(400, `${label} must be at most ${MAX_PASSWORD_BYTES} UTF-8 bytes long.`);
  }
}

function hashesMatch(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

// Compared against when the email has no account, so a failed login takes as
// long either way and response time doesn't reveal which emails are registered.
let dummyPasswordHash = null;
async function compareWithDummy(password) {
  if (!dummyPasswordHash) dummyPasswordHash = await bcrypt.hash("not-a-real-password", 10);
  await bcrypt.compare(password, dummyPasswordHash);
  return false;
}

function mapDuplicateKeyError(error) {
  if (error?.code !== 11000) return null;

  const field = Object.keys(error.keyPattern || {})[0];
  if (field === "email") {
    return createHttpError(409, "An account with this email already exists.");
  }

  return createHttpError(
    409,
    "An account with these details already exists. Try logging in instead.",
  );
}

async function registerUser(req, res, next) {
  try {
    assertAuthConfig();

    const { name, email, password } = req.body || {};
    requireString(name, "Name, email, and password are required.");
    requireString(email, "Name, email, and password are required.");
    requireString(password, "Name, email, and password are required.");

    const trimmedName = name.trim();
    if (trimmedName.length < 2 || trimmedName.length > 60) {
      throw createHttpError(400, "Name must be between 2 and 60 characters long.");
    }

    const normalizedEmail = normalizeEmail(email);
    if (!validateEmail(normalizedEmail)) {
      throw createHttpError(400, "Please provide a valid email address.");
    }

    validateNewPassword(password);

    const existingUser = await User.exists({ email: normalizedEmail });
    if (existingUser) {
      throw createHttpError(409, "An account with this email already exists.");
    }

    const user = await User.create({
      name: trimmedName,
      email: normalizedEmail,
      password,
    });

    const token = generateToken(user._id.toString(), user.sessionVersion);
    setAuthCookie(res, token);

    sendWelcomeNotification(user);

    res.status(201).json({
      success: true,
      message: "Account created successfully.",
      user: sanitizeUser(user),
    });
  } catch (error) {
    const duplicateError = mapDuplicateKeyError(error);
    next(duplicateError || error);
  }
}

async function loginUser(req, res, next) {
  try {
    assertAuthConfig();

    const { email, password } = req.body || {};
    requireString(email, "Email and password are required.");
    requireString(password, "Email and password are required.");

    const user = password.length <= MAX_PASSWORD_LENGTH
      ? await User.findOne({ email: normalizeEmail(email) }).select("+password")
      : null;

    const valid = user ? await user.matchPassword(password) : await compareWithDummy(password);
    if (!valid) {
      throw createHttpError(401, "Invalid email or password.");
    }

    const token = generateToken(user._id.toString(), user.sessionVersion);
    setAuthCookie(res, token);

    res.status(200).json({
      success: true,
      message: `Welcome back, ${user.name}.`,
      user: sanitizeUser(user),
    });
  } catch (error) {
    next(error);
  }
}

async function logoutUser(req, res, next) {
  const token = req.cookies?.token;
  let decoded;
  if (token) {
    try { decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] }); }
    catch { /* Invalid or expired cookies can simply be cleared. */ }
  }
  try {
    if (decoded) await revokeToken(token, decoded);
    clearAuthCookie(res);
    return res.status(200).json({ success: true, message: "Logged out successfully." });
  } catch (error) { return next(error); }
}

async function logoutAll(req, res, next) {
  try {
    const version = req.authSessionVersion;
    const filter = { _id: req.user._id, ...(version === 0 ? { $or: [{ sessionVersion: 0 }, { sessionVersion: { $exists: false } }] } : { sessionVersion: version }) };
    await User.updateOne(filter, { $inc: { sessionVersion: 1 } });
    clearAuthCookie(res);
    return res.json({ success: true, message: "All sessions signed out." });
  } catch (error) { return next(error); }
}

async function getCurrentUser(req, res, next) {
  try {
    res.status(200).json({
      success: true,
      user: sanitizeUser(req.user, await loadAvatarUrl(req.user._id)),
    });
  } catch (error) {
    next(error);
  }
}

const GENERIC_OTP_MESSAGE =
  "If an account exists for that email, a verification code has been sent.";

async function forgotPassword(req, res, next) {
  try {
    const { email } = req.body || {};

    if (typeof email !== "string" || !validateEmail(normalizeEmail(email))) {
      throw createHttpError(400, "Please provide a valid email address.");
    }

    const normalizedEmail = normalizeEmail(email);
    const user = await User.findOne({ email: normalizedEmail }).select("name email").lean();

    if (!user) {
      return res.status(200).json({ success: true, message: GENERIC_OTP_MESSAGE });
    }

    const otp = generateOTP();
    await User.updateOne(
      { _id: user._id },
      {
        $set: {
          "resetPassword.otpHash": hashValue(otp),
          "resetPassword.otpExpires": new Date(Date.now() + OTP_TTL_MS),
          "resetPassword.otpAttempts": 0,
          "resetPassword.tokenHash": null,
          "resetPassword.tokenExpires": null,
        },
      },
    );

    try {
      await sendPasswordResetOTP(user.email, user.name, otp);
    } catch (emailError) {
      await User.updateOne(
        { _id: user._id, "resetPassword.otpHash": hashValue(otp) },
        { $set: { "resetPassword.otpHash": null, "resetPassword.otpExpires": null, "resetPassword.otpAttempts": 0 } },
      );
      console.warn("[auth] Password reset email delivery failed.");
    }

    res.status(200).json({ success: true, message: GENERIC_OTP_MESSAGE });
  } catch (error) {
    next(error);
  }
}

const INVALID_OTP_MESSAGE = "Invalid or expired verification code.";
const OTP_FIELDS = "+resetPassword.otpHash +resetPassword.otpExpires +resetPassword.otpAttempts";

async function verifyResetOtp(req, res, next) {
  try {
    const { email, otp } = req.body || {};
    requireString(email, "Email and verification code are required.");
    requireString(otp, "Email and verification code are required.");

    const normalizedEmail = normalizeEmail(email);

    // Count the attempt atomically *before* checking the code, so parallel
    // guesses can't all read "0 attempts so far" and bypass the cap.
    const user = await User.findOneAndUpdate(
      {
        email: normalizedEmail,
        "resetPassword.otpHash": { $ne: null },
        "resetPassword.otpExpires": { $gt: new Date() },
        "resetPassword.otpAttempts": { $lt: MAX_OTP_ATTEMPTS },
      },
      { $inc: { "resetPassword.otpAttempts": 1 } },
      { new: true },
    ).select(OTP_FIELDS);

    if (!user) {
      const current = await User.findOne({ email: normalizedEmail }).select(OTP_FIELDS).lean();
      const reset = current?.resetPassword;
      if (reset?.otpHash && reset.otpAttempts >= MAX_OTP_ATTEMPTS) {
        throw createHttpError(
          429,
          "Too many incorrect attempts. Please request a new verification code.",
        );
      }
      throw createHttpError(400, INVALID_OTP_MESSAGE);
    }

    const otpHash = hashValue(otp.trim());
    if (!hashesMatch(otpHash, user.resetPassword.otpHash)) {
      throw createHttpError(400, INVALID_OTP_MESSAGE);
    }

    // Consume the code exactly once, even if two correct guesses race.
    const resetToken = generateResetToken();
    const consumed = await User.updateOne(
      { _id: user._id, "resetPassword.otpHash": otpHash },
      {
        $set: {
          "resetPassword.otpHash": null,
          "resetPassword.otpExpires": null,
          "resetPassword.otpAttempts": 0,
          "resetPassword.tokenHash": hashValue(resetToken),
          "resetPassword.tokenExpires": new Date(Date.now() + RESET_TOKEN_TTL_MS),
        },
      },
    );
    if (consumed.modifiedCount !== 1) {
      throw createHttpError(400, INVALID_OTP_MESSAGE);
    }

    res.status(200).json({
      success: true,
      message: "Code verified. You can now set a new password.",
      resetToken,
    });
  } catch (error) {
    next(error);
  }
}

async function resetPassword(req, res, next) {
  try {
    const { email, resetToken, password } = req.body || {};
    requireString(email, "Email, reset token, and new password are required.");
    requireString(resetToken, "Email, reset token, and new password are required.");
    requireString(password, "Email, reset token, and new password are required.");
    validateNewPassword(password);

    const normalizedEmail = normalizeEmail(email);
    const user = await User.findOne({ email: normalizedEmail }).select(
      "+resetPassword.tokenHash +resetPassword.tokenExpires",
    );

    if (
      !user ||
      !user.resetPassword?.tokenHash ||
      !user.resetPassword?.tokenExpires ||
      user.resetPassword.tokenExpires.getTime() < Date.now() ||
      !hashesMatch(hashValue(resetToken), user.resetPassword.tokenHash)
    ) {
      throw createHttpError(400, "Invalid or expired reset session. Please start again.");
    }

    // Compare-and-swap: the reset token is consumed exactly once, even with concurrent requests.
    const passwordHash = await bcrypt.hash(password, 10);
    const result = await User.updateOne(
      { _id: user._id, "resetPassword.tokenHash": hashValue(resetToken), "resetPassword.tokenExpires": { $gt: new Date() } },
      { $set: { password: passwordHash, resetPassword: { otpHash: null, otpExpires: null, otpAttempts: 0, tokenHash: null, tokenExpires: null } }, $inc: { sessionVersion: 1 } },
    );
    if (result.modifiedCount !== 1) throw createHttpError(400, "Invalid or expired reset session. Please start again.");

    clearAuthCookie(res);

    res.status(200).json({
      success: true,
      message: "Password reset successfully. Please log in with your new password.",
    });
  } catch (error) {
    next(error);
  }
}

async function updateNotificationPreferences(req, res, next) {
  try {
    const { optedOut } = req.body || {};

    if (typeof optedOut !== "boolean") {
      throw createHttpError(400, "optedOut must be a boolean.");
    }

    req.user.notifications.optedOut = optedOut;
    await req.user.save();

    res.status(200).json({
      success: true,
      message: optedOut
        ? "You've been unsubscribed from email notifications."
        : "Email notifications re-enabled.",
      user: sanitizeUser(req.user, await loadAvatarUrl(req.user._id)),
    });
  } catch (error) {
    next(error);
  }
}

// PATCH /api/auth/profile. Updates display name and/or avatar for the
// logged-in user. Both fields are optional but at least one must be
// present; send `avatarDataUrl: null` to remove an existing photo.
async function updateProfile(req, res, next) {
  try {
    const { name, avatarDataUrl } = req.body || {};

    if (name === undefined && avatarDataUrl === undefined) {
      throw createHttpError(400, "Provide a name and/or avatarDataUrl to update.");
    }

    if (name !== undefined) {
      const trimmed = typeof name === "string" ? name.trim() : "";
      if (trimmed.length < 2 || trimmed.length > 60) {
        throw createHttpError(400, "Name must be between 2 and 60 characters long.");
      }
      req.user.name = trimmed;
    }

    if (avatarDataUrl !== undefined) {
      if (avatarDataUrl === null) {
        req.user.avatarUrl = null;
      } else {
        if (typeof avatarDataUrl !== "string" || avatarDataUrl.length > MAX_AVATAR_DATA_URL_LENGTH) {
          throw createHttpError(400, "Image is too large. Please choose a smaller photo.");
        }
        if (!AVATAR_DATA_URL_PATTERN.test(avatarDataUrl)) {
          throw createHttpError(400, "Please upload a PNG, JPG, GIF, or WebP image.");
        }
        req.user.avatarUrl = avatarDataUrl;
      }
    }

    await req.user.save();

    const avatarUrl = avatarDataUrl !== undefined ? req.user.avatarUrl : await loadAvatarUrl(req.user._id);
    res.status(200).json({
      success: true,
      message: "Profile updated.",
      user: sanitizeUser(req.user, avatarUrl),
    });
  } catch (error) {
    next(error);
  }
}

// POST /api/auth/change-password, while logged in (as opposed to the
// unauthenticated OTP reset flow). Signs out every other session and issues
// this one a fresh cookie so it stays signed in.
async function changePassword(req, res, next) {
  try {
    const { currentPassword, newPassword } = req.body || {};
    requireString(currentPassword, "Current password and new password are required.");
    requireString(newPassword, "Current password and new password are required.");
    validateNewPassword(newPassword, "New password");

    if (newPassword === currentPassword) {
      throw createHttpError(400, "New password must be different from your current password.");
    }

    // req.user from `protect` doesn't include +password — re-fetch it.
    const user = await User.findById(req.user._id).select("+password");

    if (!user || !(await user.matchPassword(currentPassword))) {
      throw createHttpError(401, "Current password is incorrect.");
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    const result = await User.updateOne(
      { _id: user._id, password: user.password },
      { $set: { password: passwordHash, resetPassword: { otpHash: null, otpExpires: null, otpAttempts: 0, tokenHash: null, tokenExpires: null } }, $inc: { sessionVersion: 1 } },
    );
    if (result.modifiedCount !== 1) throw createHttpError(409, "Password changed concurrently. Please log in again.");
    setAuthCookie(res, generateToken(user._id.toString(), (user.sessionVersion || 0) + 1));

    res.status(200).json({
      success: true,
      message: "Password updated successfully.",
    });
  } catch (error) {
    next(error);
  }
}

// DELETE /api/auth/account. Permanently deletes the account and everything
// it owns. Requires the current password as confirmation.
async function deleteAccount(req, res, next) {
  try {
    const { password } = req.body || {};

    if (typeof password !== "string" || !password) {
      throw createHttpError(400, "Please confirm your password to delete your account.");
    }

    const user = await User.findById(req.user._id).select("+password");

    if (!user || !(await user.matchPassword(password))) {
      throw createHttpError(401, "Incorrect password.");
    }

    await Promise.all([
      UserProgress.deleteOne({ userId: user._id }),
      EmailQueue.deleteMany({ userId: user._id }),
      SavedCircuit.deleteMany({ userId: user._id }),
      CustomComponent.deleteMany({ userId: user._id }),
      SavedProject.deleteMany({ userId: user._id }),
      BoardComment.deleteMany({ authorId: user._id }),
    ]);
    await user.deleteOne();

    clearAuthCookie(res);

    res.status(200).json({
      success: true,
      message: "Your account and all associated data have been deleted.",
    });
  } catch (error) {
    next(error);
  }
}

module.exports = {
  registerUser,
  loginUser,
  logoutUser,
  logoutAll,
  getCurrentUser,
  forgotPassword,
  verifyResetOtp,
  resetPassword,
  updateNotificationPreferences,
  updateProfile,
  changePassword,
  deleteAccount,
};
