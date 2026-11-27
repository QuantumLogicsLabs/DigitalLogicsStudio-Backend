// Test harness: a real (in-memory) MongoDB, the real Express app on a random
// port, and a tiny cookie-keeping HTTP client. No test cases in this file.
//
// Every external side effect is disabled before the app loads: dotenv never
// overrides variables that are already set, so blanking these keeps the real
// .env from sending email, calling Groq/Pinecone, or touching a real database.
Object.assign(process.env, {
  NODE_ENV: "test",
  RATE_LIMIT_STORE: "memory",
  JWT_SECRET: "test-jwt-secret",
  JWT_EXPIRES_IN: "1h",
  CLIENT_URL: "",
  GMAIL_USER: "",
  GMAIL_APP_PASSWORD: "",
  GROQ_API_KEY: "",
  PINECONE_API_KEY: "",
  CIRCUITMIND_API_URL: "http://127.0.0.1:9",
  CRON_SECRET: "test-cron-secret",
  COMMUNITY_SYNC_SECRET: "test-sync-secret",
  // Signups from one test IP would otherwise hit the per-IP register limit.
  REGISTER_RATE_LIMIT_MAX: "10000",
});

const mongoose = require("mongoose");
// The -core package has no install-time binary download (which would slow
// every Vercel build); it fetches the pinned mongod on the first test run.
const { MongoMemoryServer } = require("mongodb-memory-server-core");

/** Password-reset codes "emailed" during the run, newest last. */
const sentOtps = [];

let mongod;
let server;

async function startTestServer() {
  mongod = await MongoMemoryServer.create();
  process.env.MONGO_URI = mongod.getUri();

  // Capture reset codes instead of emailing them. Must happen before the auth
  // controller is loaded, because it destructures the function at require time.
  const email = require("../src/utils/email");
  email.sendPasswordResetOTP = async (to, name, otp) => {
    sentOtps.push({ to, name, otp });
  };

  await mongoose.connect(process.env.MONGO_URI);
  const app = require("../src/app");
  // Build every model's indexes (unique email, etc.) before tests run.
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));

  server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  return `http://127.0.0.1:${server.address().port}`;
}

async function stopTestServer() {
  if (server) await new Promise((resolve) => server.close(resolve));
  await mongoose.disconnect();
  if (mongod) await mongod.stop();
}

/** Empties every collection (keeps indexes). */
async function resetDb() {
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
  sentOtps.length = 0;
}

/** HTTP client that keeps the `token` auth cookie between requests, like a browser. */
class Client {
  constructor(base) {
    this.base = base;
    this.cookie = null;
  }

  async request(method, path, body, headers = {}) {
    const res = await fetch(`${this.base}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(this.cookie ? { Cookie: this.cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    for (const setCookie of res.headers.getSetCookie()) {
      const [pair] = setCookie.split(";");
      const [name, value] = pair.split("=");
      if (name === "token") this.cookie = value ? `token=${value}` : null;
    }
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      // non-JSON body
    }
    return { status: res.status, body: json, headers: res.headers };
  }

  get(path, headers) { return this.request("GET", path, undefined, headers); }
  post(path, body, headers) { return this.request("POST", path, body ?? {}, headers); }
  put(path, body, headers) { return this.request("PUT", path, body ?? {}, headers); }
  patch(path, body, headers) { return this.request("PATCH", path, body ?? {}, headers); }
  delete(path, body, headers) { return this.request("DELETE", path, body, headers); }
}

let userCounter = 0;

/** Registers a fresh user and returns a logged-in client plus the user record. */
async function signUp(base, overrides = {}) {
  userCounter += 1;
  const client = new Client(base);
  const credentials = {
    name: overrides.name || `Student ${userCounter}`,
    email: overrides.email || `student${userCounter}-${Date.now()}@example.com`,
    password: overrides.password || "correct-horse-1",
  };
  const res = await client.post("/api/auth/register", credentials);
  if (res.status !== 201) throw new Error(`signUp failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { client, user: res.body.user, credentials };
}

const quietConsole = (t) => {
  for (const level of ["error", "warn", "log"]) t.mock.method(console, level, () => {});
};

module.exports = { startTestServer, stopTestServer, resetDb, Client, signUp, sentOtps, quietConsole, mongoose };
