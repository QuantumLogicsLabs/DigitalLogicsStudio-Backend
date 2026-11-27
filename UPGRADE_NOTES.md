# Upgrade 1.1.0

Preserves the original CommonJS Express/Mongoose structure and existing API paths. No new npm dependencies or database migration required.

- Password reset uses atomic token consumption; simultaneous requests cannot both succeed. Password changes compare the previous hash atomically and invalidate outstanding reset credentials.
- New passwords are limited to 72 UTF-8 bytes (bcrypt's actual input limit); existing login behavior is retained for legacy accounts. Reset email failures use the generic response and conditionally clear only their own OTP.
- Session JWT algorithm and ObjectId validation align with AI authentication.
- CORS runs before body parsing; errors receive request IDs and valid HTTP status codes. API responses are not cacheable; server error logs omit raw error details.
- GET /api/health remains a liveness check; GET /api/health/ready checks database readiness. Serverless database failures pass through Express error handling.
- Local shutdown closes HTTP and MongoDB connections; local scheduler avoids overlapping runs of the same job. SMTP timeouts added. Distributed email job coordination and shared rate-limit storage are still future work.
- `npm run check` validates JS syntax and JSON; `npm run test:unit` runs dependency-free regression checks. Existing integration suite now tests concurrent reset-token consumption.

## Run

Use Node 22. Install with `npm ci`, copy `.env.example` to `.env`, set MongoDB URI and a strong JWT secret, then `npm run dev`. Use `npm test` to run integration tests (requires npm dependencies and a compatible MongoDB binary download). The original uploaded seed dataset was omitted; restore it before seeding. Do not deploy with placeholder secrets.

## Verification limits

Dependency installation, database integration tests, live SMTP/AI services and deployment were not verified in this environment. Review before production. The existing XP client-trust model, multi-instance rate limiting, and distributed email delivery are not redesigned by this upgrade.
