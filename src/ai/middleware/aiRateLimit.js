const { createRateLimiter } = require("../../middleware/rateLimiter");

const WINDOW_MS = Number(process.env.AI_RATE_LIMIT_WINDOW_MS ?? 60000);
const MAX_REQUESTS = Number(process.env.AI_RATE_LIMIT_MAX ?? 20);

const aiChatRateLimiter = createRateLimiter("ai", {
  windowMs: WINDOW_MS,
  max: MAX_REQUESTS,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => {
    const id = req.user?.id || req.user?._id || req.user?.userId;
    if (id) return String(id);
    return req.ip;
  },
  handler: (req, res) => {
    res.status(429).json({
      error: "Too many requests. Please wait a moment before asking again.",
    });
  },
});

module.exports = { aiChatRateLimiter };
