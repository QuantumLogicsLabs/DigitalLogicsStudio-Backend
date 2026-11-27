const test = require("node:test");
const assert = require("node:assert/strict");
const { startTestServer, stopTestServer, resetDb, Client, signUp, sentOtps, quietConsole, mongoose } = require("./helpers");

let base;
test.before(async () => { base = await startTestServer(); });
test.after(stopTestServer);
test.beforeEach(resetDb);

const User = () => mongoose.model("User");
const TINY_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

test("register / login / me / logout round trip", async () => {
  const { client, credentials } = await signUp(base, { name: "Ada" });
  const me = await client.get("/api/auth/me");
  assert.equal(me.status, 200);
  assert.equal(me.body.user.name, "Ada");

  assert.equal((await client.post("/api/auth/logout")).status, 200);
  assert.equal((await client.get("/api/auth/me")).status, 401);

  const again = await client.post("/api/auth/login", { email: credentials.email.toUpperCase(), password: credentials.password });
  assert.equal(again.status, 200);
  assert.equal((await client.get("/api/auth/me")).status, 200);
});

test("duplicate registration is a 409", async () => {
  const { credentials } = await signUp(base);
  const res = await new Client(base).post("/api/auth/register", credentials);
  assert.equal(res.status, 409);
});

test("non-string credentials are rejected with 400, never a 500", async () => {
  const client = new Client(base);
  for (const body of [
    { email: { $ne: null }, password: "whatever123" },
    { email: "a@b.co", password: { $ne: null } },
    { email: ["a@b.co"], password: "whatever123" },
  ]) {
    const res = await client.post("/api/auth/login", body);
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  const reg = await client.post("/api/auth/register", { name: { first: "x" }, email: "x@y.co", password: "12345678" });
  assert.equal(reg.status, 400);
  const longName = await client.post("/api/auth/register", { name: "n".repeat(61), email: "long@y.co", password: "12345678" });
  assert.equal(longName.status, 400);
  const forgot = await client.post("/api/auth/forgot-password", { email: { $gt: "" } });
  assert.equal(forgot.status, 400);
});

test("repeated failed logins for one account are rate limited", async () => {
  const { credentials } = await signUp(base);
  const attacker = new Client(base);
  const statuses = [];
  for (let i = 0; i < 12; i += 1) {
    statuses.push((await attacker.post("/api/auth/login", { email: credentials.email, password: `wrong-${i}-pass` })).status);
  }
  assert.deepEqual(statuses.slice(0, 10), Array(10).fill(401));
  assert.equal(statuses[11], 429);
});

test("/me includes the saved avatar; only raster image data URLs are accepted", async () => {
  const { client } = await signUp(base);
  const svg = "data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+";
  assert.equal((await client.patch("/api/auth/profile", { avatarDataUrl: svg })).status, 400);
  assert.equal((await client.patch("/api/auth/profile", { avatarDataUrl: "data:image/png;base64,<script>" })).status, 400);

  assert.equal((await client.patch("/api/auth/profile", { avatarDataUrl: TINY_PNG })).status, 200);
  const me = await client.get("/api/auth/me");
  assert.equal(me.body.user.avatarUrl, TINY_PNG);
});

test("changing the password signs out other sessions but keeps this one", async () => {
  const { client, credentials } = await signUp(base);
  const otherDevice = new Client(base);
  assert.equal((await otherDevice.post("/api/auth/login", credentials)).status, 200);

  const change = await client.post("/api/auth/change-password", {
    currentPassword: credentials.password,
    newPassword: "brand-new-password",
  });
  assert.equal(change.status, 200);

  assert.equal((await client.get("/api/auth/me")).status, 200, "the session that changed it stays signed in");
  assert.equal((await otherDevice.get("/api/auth/me")).status, 401, "other sessions are revoked");
  assert.equal((await new Client(base).post("/api/auth/login", credentials)).status, 401);
  assert.equal((await new Client(base).post("/api/auth/login", { email: credentials.email, password: "brand-new-password" })).status, 200);
});

test("password reset: OTP, attempt cap that parallel guesses cannot bypass, and session revocation", async (t) => {
  quietConsole(t);
  const { client, credentials } = await signUp(base);
  const anon = new Client(base);

  assert.equal((await anon.post("/api/auth/forgot-password", { email: credentials.email })).status, 200);
  const { otp } = sentOtps.at(-1);
  const wrong = otp === "111111" ? "222222" : "111111";

  // 10 wrong guesses fired at once: at most MAX_OTP_ATTEMPTS (5) may be checked.
  // (Kept under the per-IP verify limiter of 15 per 15 minutes, which this
  // test's later requests also count against.)
  const guesses = await Promise.all(
    Array.from({ length: 10 }, () => anon.post("/api/auth/verify-reset-otp", { email: credentials.email, otp: wrong })),
  );
  const evaluated = guesses.filter((r) => r.status === 400).length;
  assert.ok(evaluated <= 5, `only 5 guesses may be evaluated, got ${evaluated}`);
  // The code is now burned — even the right one is refused.
  const burned = await anon.post("/api/auth/verify-reset-otp", { email: credentials.email, otp });
  assert.notEqual(burned.status, 200);

  // New code, right guess, reset.
  assert.equal((await anon.post("/api/auth/forgot-password", { email: credentials.email })).status, 200);
  const verified = await anon.post("/api/auth/verify-reset-otp", { email: credentials.email, otp: sentOtps.at(-1).otp });
  assert.equal(verified.status, 200);
  const resets = await Promise.all(["after-reset-pass", "other-reset-pass"].map(password => anon.post("/api/auth/reset-password", {
    email: credentials.email, resetToken: verified.body.resetToken, password,
  })));
  assert.deepEqual(resets.map(r => r.status).sort(), [200, 400]);

  assert.equal((await client.get("/api/auth/me")).status, 401, "sessions from before the reset are revoked");
  const reuse = await anon.post("/api/auth/reset-password", {
    email: credentials.email,
    resetToken: verified.body.resetToken,
    password: "second-reset-pass",
  });
  assert.equal(reuse.status, 400, "reset token is single-use");
});

test("deleting the account removes everything the user owns", async () => {
  const { client, credentials, user } = await signUp(base);
  const someoneElse = await signUp(base);

  await client.post("/api/trainer-board/circuits", { name: "c1", wires: [], placedICs: [] });
  await client.post("/api/custom-components", { name: "half adder", inputs: [{ label: "A" }], outputs: [{ label: "S" }], gates: [], wires: [] });
  await client.post("/api/boolforge-projects", { name: "p1", sheets: [{ id: 1 }] });
  await client.post("/api/boolforge-comments", { boardKey: "board-1", text: "mine" });
  await someoneElse.client.post("/api/boolforge-comments", { boardKey: "board-1", text: "theirs" });
  await client.post("/api/progress/problems/1/attempt", {});

  const res = await client.delete("/api/auth/account", { password: credentials.password });
  assert.equal(res.status, 200);

  const userId = new mongoose.Types.ObjectId(user.id);
  for (const [model, field] of [
    ["User", "_id"], ["UserProgress", "userId"], ["SavedCircuit", "userId"], ["CustomComponent", "userId"],
    ["SavedProject", "userId"], ["BoardComment", "authorId"],
  ]) {
    assert.equal(await mongoose.model(model).countDocuments({ [field]: userId }), 0, `${model} left behind`);
  }
  assert.equal(await mongoose.model("BoardComment").countDocuments(), 1, "other users' data is untouched");
});

test("a deleted user's token stops working", async () => {
  const { client, credentials } = await signUp(base);
  const token = client.cookie;
  await client.delete("/api/auth/account", { password: credentials.password });
  const stale = new Client(base);
  stale.cookie = token;
  assert.equal((await stale.get("/api/auth/me")).status, 401);
});

test("welcome and reset emails escape the user's name", () => {
  const { buildWelcomeEmail } = require("../src/utils/email");
  const { html } = buildWelcomeEmail({ name: '<a href="https://evil.example">Verify</a>' });
  assert.ok(!html.includes('<a href="https://evil.example">'), "name must not inject markup");
  assert.ok(html.includes("&lt;a href=&quot;https://evil.example&quot;&gt;"));
});

test("role and password hash are never accepted from the client", async () => {
  const client = new Client(base);
  const res = await client.post("/api/auth/register", { name: "Mallory", email: "m@example.com", password: "12345678", role: "admin" });
  assert.equal(res.status, 201);
  assert.equal(res.body.user.role, "student");
  const stored = await User().findOne({ email: "m@example.com" }).select("+password");
  assert.notEqual(stored.password, "12345678");
});

test('logout revokes a copied cookie without revoking another login', async () => {
  const { client, credentials } = await signUp(base);
  const copied = new Client(base); copied.cookie = client.cookie;
  const other = new Client(base);
  assert.equal((await other.post('/api/auth/login', credentials)).status, 200);
  assert.notEqual(other.cookie, copied.cookie);
  assert.equal((await client.post('/api/auth/logout')).status, 200);
  assert.equal((await copied.get('/api/auth/me')).status, 401);
  assert.equal((await other.get('/api/auth/me')).status, 200);
});
test('logout-all invalidates both login sessions', async () => {
  const { client, credentials } = await signUp(base);
  const other = new Client(base);
  assert.equal((await other.post('/api/auth/login', credentials)).status, 200);
  const oldCookie = client.cookie;
  assert.equal((await client.post('/api/auth/logout-all')).status, 200);
  assert.equal((await other.get('/api/auth/me')).status, 401);
  assert.equal((await client.get('/api/auth/me', { Cookie: oldCookie })).status, 401);
});
