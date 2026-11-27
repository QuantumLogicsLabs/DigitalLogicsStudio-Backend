require("dotenv").config();
const app = require("./src/app");
const connectDB = require("./src/config/db");
const mongoose = require("mongoose");
const { startLocalScheduler } = require("./src/services/scheduler");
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
async function databaseGuard(req, res, next) {
  if (req.method === "GET" && ["/", "/api/health", "/api/docs.json"].includes(req.path)) return next();
  if (req.path.startsWith("/api/docs/")) return next();
  try {
    validateEnvironment();
    await ensureDatabase();
    return next();
  } catch {
    return next(createHttpError(503, "Database or server configuration unavailable."));
  }
}
app.locals.databaseGuard = databaseGuard;
function handler(req, res) { return app(req, res); }
if (require.main === module && !process.env.VERCEL) {
  (async () => {
    validateEnvironment();
    await ensureDatabase();
    const port = Number(process.env.PORT || 5000);
    const server = app.listen(port, () => console.log(`Server running on port ${port}`));
    const stopScheduler = startLocalScheduler();
    let stopping = false;
    async function shutdown() {
      if (stopping) return;
      stopping = true;
      stopScheduler();
      const deadline = setTimeout(() => process.exit(1), 10000);
      deadline.unref();
      server.close(async () => {
        try { await mongoose.disconnect(); clearTimeout(deadline); }
        catch { process.exitCode = 1; }
      });
    }
    process.once("SIGTERM", shutdown);
    process.once("SIGINT", shutdown);
  })().catch(error => {
    console.error("Failed to start server:", error.message);
    process.exitCode = 1;
  });
}
module.exports = handler;
