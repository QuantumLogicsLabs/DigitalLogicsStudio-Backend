const express = require("express");
const { createRateLimiter } = require("../middleware/rateLimiter");
const {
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
} = require("../controllers/authController");
const { protect } = require("../middleware/authMiddleware");

const router = express.Router();

const otpRequestLimiter = createRateLimiter("otp-request", {
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many requests. Please try again later.",
  },
});

const otpVerifyLimiter = createRateLimiter("otp-verify", {
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many attempts. Please try again later.",
  },
});

const emailKey = (req) =>
  typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";

// Password guessing against one account from one address: 10 failed logins
// per 15 minutes. Keyed by IP + email so a shared IP (school network, proxy)
// doesn't lock out everyone, and an attacker can't lock out the real user
// from elsewhere. Successful logins don't count.
const loginLimiter = createRateLimiter("login-account", {
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `${req.ip}|${emailKey(req)}`,
  message: {
    success: false,
    message: "Too many failed login attempts. Please wait 15 minutes and try again.",
  },
});

// Independent IP budget also limits password spraying across many accounts.
const loginIpLimiter = createRateLimiter("login-ip", {
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many login requests from this network. Please try again later." },
});

// Bulk account creation from one address.
const registerLimiter = createRateLimiter("register", {
  windowMs: 60 * 60 * 1000,
  max: Number(process.env.REGISTER_RATE_LIMIT_MAX) || 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many sign-ups from this network. Please try again later.",
  },
});

// Reset-code emails to one address, whoever asks: stops someone flooding a
// victim's inbox with codes.
const resetEmailLimiter = createRateLimiter("reset-email", {
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `reset|${emailKey(req) || req.ip}`,
  message: {
    success: false,
    message: "Too many reset codes requested for this email. Please try again later.",
  },
});

/**
 * @swagger
 * tags:
 *   name: Auth
 *   description: User registration, login, logout, and session management
 */

/**
 * @swagger
 * /api/auth/register:
 *   post:
 *     summary: Register a new user
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, email, password]
 *             properties:
 *               name:
 *                 type: string
 *                 minLength: 2
 *                 example: Saad Amin
 *               email:
 *                 type: string
 *                 format: email
 *                 example: saad@example.com
 *               password:
 *                 type: string
 *                 minLength: 8
 *                 example: mySecret123
 *     responses:
 *       201:
 *         description: Account created successfully. Sets an httpOnly auth cookie.
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessResponse'
 *                 - type: object
 *                   properties:
 *                     user:
 *                       $ref: '#/components/schemas/User'
 *       400:
 *         description: Validation error (missing fields, invalid email, short password, etc.)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       409:
 *         description: Email already in use
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.post("/register", registerLimiter, registerUser);

/**
 * @swagger
 * /api/auth/login:
 *   post:
 *     summary: Log in with email and password
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: saad@example.com
 *               password:
 *                 type: string
 *                 example: mySecret123
 *     responses:
 *       200:
 *         description: Login successful. Sets an httpOnly auth cookie.
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessResponse'
 *                 - type: object
 *                   properties:
 *                     user:
 *                       $ref: '#/components/schemas/User'
 *       400:
 *         description: Missing email or password
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       401:
 *         description: Invalid credentials
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.post("/login", loginIpLimiter, loginLimiter, loginUser);

/**
 * @swagger
 * /api/auth/logout:
 *   post:
 *     summary: Log out the current user
 *     tags: [Auth]
 *     description: Clears the httpOnly auth cookie.
 *     responses:
 *       200:
 *         description: Logged out successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SuccessResponse'
 */
const sessionWriteLimiter = createRateLimiter("session-write", {
  windowMs: 15 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false,
  keyGenerator: req => String(req.user._id),
  message: { success: false, message: "Too many sensitive account requests. Try again later." },
});
router.post("/logout", logoutUser);
router.post("/logout-all", protect, sessionWriteLimiter, logoutAll);

/**
 * @swagger
 * /api/auth/me:
 *   get:
 *     summary: Get the currently authenticated user
 *     tags: [Auth]
 *     description: >
 *       Requires a valid session cookie. In Swagger UI, call POST /api/auth/login
 *       first — the browser will forward the cookie automatically.
 *     responses:
 *       200:
 *         description: Current user data
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessResponse'
 *                 - type: object
 *                   properties:
 *                     user:
 *                       $ref: '#/components/schemas/User'
 *       401:
 *         description: Not authenticated
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.get("/me", protect, getCurrentUser);

/**
 * @swagger
 * /api/auth/profile:
 *   patch:
 *     summary: Update the current user's display name and/or avatar
 *     tags: [Auth]
 *     description: >
 *       Requires `protect`. Both fields are optional, but at least one must
 *       be provided. `avatarDataUrl` must be a base64 `data:image/...` URL;
 *       send `avatarDataUrl: null` to remove the current photo. This route
 *       is mounted with a raised (~8MB) JSON body limit — see src/app.js —
 *       specifically to accommodate base64-encoded photos; every other
 *       route keeps the default 10kb limit.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *                 minLength: 2
 *                 maxLength: 60
 *                 example: Ada Lovelace
 *               avatarDataUrl:
 *                 type: string
 *                 nullable: true
 *                 description: Base64 image data URL, or null to remove the photo.
 *                 example: "data:image/png;base64,iVBORw0KGgoAAAANS..."
 *     responses:
 *       200:
 *         description: Profile updated
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/SuccessResponse'
 *                 - type: object
 *                   properties:
 *                     user:
 *                       $ref: '#/components/schemas/User'
 *       400:
 *         description: Validation error (name length, malformed/oversized avatar)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       401:
 *         description: Not authenticated
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       413:
 *         description: Request body exceeded the route's body-size limit
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.patch("/profile", protect, updateProfile);

/**
 * @swagger
 * /api/auth/change-password:
 *   post:
 *     summary: Change the current user's password while logged in
 *     tags: [Auth]
 *     description: >
 *       Requires `protect` and re-verification of the current password —
 *       distinct from the unauthenticated OTP-based /forgot-password flow.
 *       POST rather than PATCH to match the frontend's existing
 *       `authService.changePassword()` call.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [currentPassword, newPassword]
 *             properties:
 *               currentPassword:
 *                 type: string
 *               newPassword:
 *                 type: string
 *                 minLength: 8
 *     responses:
 *       200:
 *         description: Password updated successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SuccessResponse'
 *       400:
 *         description: Missing fields, too-short new password, or new password same as current
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       401:
 *         description: Not authenticated, or current password incorrect
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.post("/change-password", protect, sessionWriteLimiter, changePassword);

/**
 * @swagger
 * /api/auth/account:
 *   delete:
 *     summary: Permanently delete the current user's account
 *     tags: [Auth]
 *     description: >
 *       Requires `protect` and password confirmation. Cascades to delete the
 *       user's progress, queued emails, saved circuits, custom components,
 *       Boolforge projects and board comments, then
 *       clears the auth cookie. Irreversible. DELETE /account rather than
 *       POST /delete-account to match the frontend's existing
 *       `authService.deleteAccount()` call, which sends the password as a
 *       DELETE request body via axios's `{ data: {...} }` option.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [password]
 *             properties:
 *               password:
 *                 type: string
 *     responses:
 *       200:
 *         description: Account and associated data deleted
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/SuccessResponse'
 *       400:
 *         description: Missing password
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       401:
 *         description: Not authenticated, or password incorrect
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.delete("/account", protect, sessionWriteLimiter, deleteAccount);

/**
 * @swagger
 * /api/auth/forgot-password:
 *   post:
 *     summary: Request a password reset code via email
 *     tags: [Auth]
 *     description: >
 *       Sends a 6-digit OTP to the user's email if an account exists. Always
 *       returns 200 with a generic message to avoid revealing whether the
 *       email is registered.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *     responses:
 *       200:
 *         description: OTP sent (or email not found — response is identical either way)
 *       400:
 *         description: Invalid email
 */
router.post("/forgot-password", otpRequestLimiter, resetEmailLimiter, forgotPassword);

/**
 * @swagger
 * /api/auth/verify-reset-otp:
 *   post:
 *     summary: Verify the password reset OTP
 *     tags: [Auth]
 *     description: >
 *       Verifies the 6-digit code sent to the user's email. On success,
 *       returns a short-lived resetToken required to call /reset-password.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, otp]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *               otp:
 *                 type: string
 *                 example: "123456"
 *     responses:
 *       200:
 *         description: OTP verified, resetToken issued
 *       400:
 *         description: Invalid or expired code
 *       429:
 *         description: Too many incorrect attempts
 */
router.post("/verify-reset-otp", otpVerifyLimiter, verifyResetOtp);

/**
 * @swagger
 * /api/auth/reset-password:
 *   post:
 *     summary: Set a new password using a verified reset token
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, resetToken, password]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *               resetToken:
 *                 type: string
 *               password:
 *                 type: string
 *                 minLength: 8
 *     responses:
 *       200:
 *         description: Password reset successfully
 *       400:
 *         description: Invalid/expired reset session or weak password
 */
router.post("/reset-password", otpVerifyLimiter, resetPassword);

/**
 * @swagger
 * /api/auth/notifications:
 *   patch:
 *     summary: Toggle email notification opt-out for the current user
 *     tags: [Auth]
 *     security:
 *       - cookieAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [optedOut]
 *             properties:
 *               optedOut:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Preference updated
 *       401:
 *         description: Not authorized
 */
router.patch("/notifications", protect, updateNotificationPreferences);

module.exports = router;
