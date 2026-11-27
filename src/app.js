require("dotenv").config();
const express = require("express");
const compression = require("compression");
const cors = require("cors");
const cookieParser = require("cookie-parser");

const authRoutes = require("./routes/authRoutes");
const healthRoutes = require("./routes/healthRoutes");
const progressRoutes = require("./routes/progressRoutes");
const aiRoutes = require("./routes/aiRoutes");
const internalRoutes = require("./routes/internalRoutes");
const communityRoutes = require("./routes/communityRoutes");
const circuitRoutes = require("./routes/circuitRoutes");
const customComponentRoutes = require("./routes/customComponentRoutes");
const savedProjectRoutes = require("./routes/savedProjectRoutes");
const boardCommentRoutes = require("./routes/boardCommentRoutes");
const problemRoutes = require("./routes/problemRoutes");

const { errorHandler, notFound } = require("./middleware/errorMiddleware");
const { createHttpError } = require("./utils/httpError");


const app = express();
app.disable("x-powered-by");

// ─── Trust proxy (required on Vercel / behind load balancers) ────────────────
app.set("trust proxy", process.env.VERCEL ? 1 : (Number(process.env.TRUST_PROXY_HOPS) || false));

app.use(require("./middleware/requestContext"));
app.use(require("./middleware/accessLog"));
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  next();
});

// ─── CORS ────────────────────────────────────────────────────────────────────
const normalizeOrigin = (origin) => origin?.trim().replace(/\/+$/, "");

const allowedOrigins = [
  "http://localhost:3000",
  "http://localhost:3000/",
  "http://localhost:3001",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:3001",
  "https://circuits.quantumlogicslimited.com",
  "https://www.circuits.quantumlogicslimited.com",
  "https://digital-logics-studio.vercel.app",
  "https://digital-logics-studio-seven.vercel.app",
  "https://circuit.quantumlogicslimited.com",
  "https://digital-logics-studio-kccbyx2bo-seno-quantum-coders-projects.vercel.app",
  ...(process.env.CLIENT_URL ? [process.env.CLIENT_URL] : []),
]
  .map(normalizeOrigin)
  .filter(Boolean);

const corsOptions = {
  // A request from a browser page on an unknown origin is rejected outright
  // (403) rather than just served without CORS headers. This is also the
  // CSRF defence: the auth cookie is SameSite=None in production, so a form
  // POST from another site would otherwise reach the route handlers with the
  // user's cookie. Requests with no Origin (server-to-server, curl, same-site
  // navigations) are allowed.
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    const normalized = normalizeOrigin(origin);
    if (allowedOrigins.includes(normalized)) {
      return callback(null, true);
    }
    if (
      process.env.NODE_ENV !== "production" &&
      /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
    ) {
      return callback(null, true);
    }
    callback(createHttpError(403, "Requests from this origin are not allowed."));
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  exposedHeaders: ["X-Request-ID"],
};

app.use(cors(corsOptions));

// ─── Handle OPTIONS preflight explicitly ─────────────────────────────────────
// Vercel serverless functions don't auto-handle OPTIONS — without this the
// browser's preflight request gets a 404 with no CORS headers, blocking all
// cross-origin requests in production.
app.options("*", cors(corsOptions));

// ─── Body parsers ────────────────────────────────────────────────────────────
// NEW: PATCH /api/auth/profile accepts a base64 avatar image, which blows
// past the default 10kb limit (a 5MB photo — the frontend's own cap — is
// ~6.7MB once base64-encoded). Rather than raising the limit for the whole
// API, we mount a path-scoped parser with a larger limit *before* the
// general one. body-parser skips re-parsing a request whose body has
// already been read (`req._body`), so this only affects this one route —
// every other route still gets the strict 10kb ceiling from SECURITY.md.
app.use("/api/auth/profile", express.json({ limit: "8mb" }));

// Circuit graphs and AI histories can exceed the general small-body limit.
for (const route of ["/api/boolforge-projects", "/api/trainer-board/circuits", "/api/custom-components", "/api/problems"]) {
  app.use(route, express.json({ limit: "512kb" }));
}
app.use("/api/progress/problems", express.json({ limit: "128kb" }));
app.use("/api/ai", express.json({ limit: "256kb" }));
app.use(express.json({ limit: "10kb" }));
app.use(express.urlencoded({ extended: true, limit: "10kb" }));
app.use(cookieParser());
app.use(
  compression({
    threshold: 0,
  }),
);

app.use((req, res, next) => {
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  next();
});

app.use((req, res, next) => {
  const guard = app.locals.databaseGuard;
  return guard ? guard(req, res, next) : next();
});

// Mount protected API routes after CORS so browser preflight requests are
// answered before authentication middleware runs.
app.use("/api/boolforge-projects", savedProjectRoutes);
app.use("/api/boolforge-comments", boardCommentRoutes);

// ─── Swagger UI ──────────────────────────────────────────────────────────────
{
  const swaggerUi = require("swagger-ui-express");
  const swaggerSpec = require("./config/swagger");

  app.use(
    "/api/docs",
    swaggerUi.serve,
    swaggerUi.setup(swaggerSpec, {
      customSiteTitle: "Digital Logics Studio — API Docs",
      swaggerOptions: { withCredentials: true },
    }),
  );

  app.get("/api/docs.json", (req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.send(swaggerSpec);
  });
}

// ─── Root ping ───────────────────────────────────────────────────────────────
app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "Digital Logics Studio backend is running.",
  });
});

// ─── API Routes ──────────────────────────────────────────────────────────────
app.use("/api/health", healthRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/progress", progressRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/internal", internalRoutes);
app.use("/api/community", communityRoutes);
app.use("/api/trainer-board", circuitRoutes);
app.use("/api/custom-components", customComponentRoutes);
app.use("/api/problems", problemRoutes);
app.use("/api/admin", require("./routes/adminRoutes"));


// ─── Error handlers ──────────────────────────────────────────────────────────
app.use(notFound);
app.use(errorHandler);

module.exports = app;
