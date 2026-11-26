require("dotenv").config();
const app = require("./src/app");
const connectDB = require("./src/config/db");
const mongoose = require("mongoose");
const { startLocalScheduler } = require("./src/services/scheduler");
const { errorHandler } = require("./src/middleware/errorMiddleware");
const { createHttpError } = require("./src/utils/httpError");

function validateEnvironment() {
  const missing = ["MONGO_URI", "JWT_SECRET"].filter(key => !process.env[key]);
  if (missing.length) throw new Error(`Missing environment variables: ${missing.join(", ")}`);
}
let connecting;
async function ensureDatabase() {
  if (mongoose.connection.readyState === 1) return;
  if (!connecting) connecting = connectDB().finally(() => { connecting = null; });
  await connecting;
}
async function handler(req, res) {
  if (req.method === "OPTIONS") return app(req, res);
  try {
    validateEnvironment();
    await ensureDatabase();
  } catch (error) {
    return errorHandler(createHttpError(503, "Database or server configuration unavailable."), req, res, () => {});
  }
};

if (process.env.NODE_ENV !== "production") {
  // ── Local development ────────────────────────────────────────────────────
  (async () => {
    try {
      validateEnvironment();
      await connectDB();
      app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
      startLocalScheduler();
    } catch (err) {
      console.error("Failed to start server:", err.message);
      process.exit(1);
    }
  })();

  module.exports = app;
} else {
  // ── Vercel serverless ────────────────────────────────────────────────────
  // CORS FIX: OPTIONS preflight requests must be answered immediately —
  // before connectDB() is called. Previously every preflight triggered a DB
  // connection attempt which errored/timed-out before CORS headers were sent,
  // so the browser saw no Access-Control-Allow-Origin and blocked the request.
  validateEnvironment();

  const mongoose = require("mongoose");
  let connecting = null;

  // Connects lazily, shares one attempt between concurrent requests, and
  // tries again on a later request if the database was unreachable — rather
  // than marking a warm instance "ready" after a failed attempt and serving
  // database errors until the next cold start.
  const ensureDatabase = () => {
    if (mongoose.connection.readyState === 1) return Promise.resolve();
    if (!connecting) {
      connecting = connectDB().finally(() => {
        connecting = null;
      });
    }
    return connecting;
  };

  module.exports = async (req, res) => {
    // Answer preflight immediately — no DB needed
    if (req.method === "OPTIONS") {
      return app(req, res);
    }

    await ensureDatabase();
    app(req, res);
  };
}
