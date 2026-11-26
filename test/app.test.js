const test = require("node:test");
const assert = require("node:assert/strict");
const { startTestServer, stopTestServer, resetDb, Client, signUp, quietConsole, mongoose } = require("./helpers");

let base;
test.before(async () => { base = await startTestServer(); });
test.after(stopTestServer);
test.beforeEach(resetDb);

test("requests from an unknown browser origin are refused with 403 (CSRF guard), not a 500", async (t) => {
  quietConsole(t);
  const { client } = await signUp(base);
  const res = await client.post("/api/progress/problems/1/attempt", {}, { Origin: "https://evil.example" });
  assert.equal(res.status, 403);
  assert.equal(res.body.success, false);
  assert.equal(res.headers.get("access-control-allow-origin"), null);
  assert.equal(await mongoose.model("UserProgress").countDocuments(), 0, "the handler never ran");
});

test("allowed origins get credentialed CORS headers", async () => {
  const res = await new Client(base).get("/api/health", { Origin: "https://circuits.quantumlogicslimited.com" });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("access-control-allow-origin"), "https://circuits.quantumlogicslimited.com");
  assert.equal(res.headers.get("access-control-allow-credentials"), "true");
});

test("baseline security headers", async () => {
  const res = await new Client(base).get("/api/health");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("x-frame-options"), "DENY");
  assert.equal(res.headers.get("x-powered-by"), null);
});

test("health reports database status", async () => {
  const res = await new Client(base).get("/api/health");
  assert.equal(res.status, 200);
  assert.equal(res.body.database, "connected");
});

test("unknown routes and malformed JSON get clean JSON errors", async () => {
  const client = new Client(base);
  const missing = await client.get("/api/nope");
  assert.equal(missing.status, 404);
  assert.equal(missing.body.success, false);

  const malformed = await client.request("POST", "/api/auth/login", "{not json", { "Content-Type": "application/json" });
  assert.equal(malformed.status, 400);
});

test("in production, 5xx details stay in the logs, not the response", (t) => {
  quietConsole(t);
  const { errorHandler } = require("../src/middleware/errorMiddleware");
  const saved = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    let status;
    let payload;
    const res = { statusCode: 200, headersSent: false, status(code) { status = code; return this; }, json(body) { payload = body; } };
    errorHandler(new Error("connection string mongodb://admin:secret@db"), { method: "GET", originalUrl: "/x" }, res, () => {});
    assert.equal(status, 500);
    assert.equal(payload.message, "Something went wrong. Please try again.");
    assert.equal(payload.stack, undefined);

    errorHandler(Object.assign(new Error("Name is required"), { name: "ValidationError", errors: {} }), {}, res, () => {});
    assert.equal(status, 400);
    errorHandler(Object.assign(new Error("dup"), { code: 11000 }), {}, res, () => {});
    assert.equal(status, 409);
  } finally {
    process.env.NODE_ENV = saved;
  }
});

test("internal and community endpoints check their secrets", async (t) => {
  quietConsole(t);
  const client = new Client(base);
  assert.equal((await client.post("/api/internal/process-email-queue")).status, 401);
  assert.equal((await client.post("/api/internal/process-email-queue", {}, { Authorization: "Bearer wrong" })).status, 401);
  const ok = await client.post("/api/internal/run-daily-jobs", {}, { Authorization: "Bearer test-cron-secret" });
  assert.equal(ok.status, 200);

  assert.equal((await client.post("/api/community/xp", { emails: ["a@b.co"] }, { Authorization: "Bearer nope" })).status, 401);
  const xp = await client.post("/api/community/xp", { emails: ["a@b.co"] }, { Authorization: "Bearer test-sync-secret" });
  assert.equal(xp.status, 200);
  assert.deepEqual(xp.body.accounts, []);
});

test("daily jobs handle users with large avatars and batch their reads", async (t) => {
  quietConsole(t);
  const { user } = await signUp(base);
  // Raw driver update: Mongoose treats createdAt as immutable.
  await mongoose.connection.collection("users").updateOne(
    { _id: new mongoose.Types.ObjectId(user.id) },
    {
      $set: {
        avatarUrl: `data:image/png;base64,${"A".repeat(3 * 1024 * 1024)}`,
        createdAt: new Date(Date.now() - 30 * 86400000),
      },
    },
  );
  const { runInactivityCheck, runWeeklyDigest } = require("../src/services/notificationService");
  const inactivity = await runInactivityCheck();
  assert.equal(inactivity.checked, 1);
  const digest = await runWeeklyDigest();
  assert.equal(digest.checked, 1);
});
