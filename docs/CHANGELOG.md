# Backend Changelog

This project follows a human-readable changelog format. Version numbers should align with `package.json` releases when formal releases are cut.

## Unreleased

### API audit (fixes)

Broken features
- `/api/problems` is now mounted in `src/app.js` (the routes existed and the docs
  described them, but every request was a 404). The frontend still serves its local
  catalog until `USE_BACKEND` is switched on in `useProblemsCatalog.js`.
- Custom components: `PUT /api/custom-components/:id` and `GET /api/custom-components/:id`
  are now routed (the frontend's edit was a 404), and `DELETE` works — the controller
  called `updateOwnedById` / `deleteOwnedById`, which the model never defined (always 500).
- `GET /api/auth/me` returns the saved `avatarUrl` (it was always `null` because `protect`
  doesn't load the avatar). Profile and notification-toggle responses also include it,
  so the frontend no longer drops the photo after those actions.

Data integrity
- Progress updates no longer overwrite each other: `UserProgress` uses optimistic
  concurrency and every progress write is retried on fresh data after a conflict
  (previously two quick clicks — e.g. marking two subtopics — could lose one; five
  concurrent attempts were recorded as one). `User.solvedProblems` uses `$addToSet` /
  `$pull` instead of saving the whole user.
- The first progress requests for a new user no longer race to create two documents
  (atomic upsert); saving the same Boolforge project name twice at once no longer loses
  a version or 500s (atomic `$push` with `$slice`).
- `DELETE /api/auth/account` now also removes the user's saved circuits, custom
  components, Boolforge projects and board comments.

Security
- Rate limiting on `POST /api/auth/login` (10 failed attempts per 15 min per IP + email),
  `POST /api/auth/register` (20 per hour per IP; `REGISTER_RATE_LIMIT_MAX`) and
  reset-code emails (5 per hour per email address).
- Changing or resetting the password signs out every other session (`User.sessionVersion`,
  carried in the JWT as `sv`); `change-password` re-issues the current session's cookie.
  Existing tokens without `sv` stay valid until the password next changes.
- Password-reset OTP attempts are counted atomically, so parallel guesses can't exceed
  the 5-attempt cap; a correct code can be consumed only once.
- User names are HTML-escaped in emails (sign-up doesn't verify the address, so markup
  in a name could be delivered to someone else's inbox).
- Requests from unknown browser origins get a clean `403` (previously a `500`); this is
  also the CSRF guard for the `SameSite=None` cookie and is now documented as such.
- Avatars must be PNG, JPEG, GIF or WebP data URLs (SVG rejected).
- Auth endpoints reject non-string input with `400` instead of crashing (`500`); login
  takes the same time whether or not the email exists.
- `X-Content-Type-Options: nosniff` and `X-Frame-Options: DENY`; `X-Powered-By` removed;
  `CRON_SECRET` compared in constant time.

Reliability
- A database error in `protect` is now a server error, not a `401` that signs the user out.
- On Vercel, a failed MongoDB connection is retried on the next request instead of leaving
  the warm instance permanently disconnected.
- Error responses: malformed ids are `404`, Mongoose validation errors `400`, duplicate keys
  `409`; in production 5xx responses no longer echo internal error messages, and 5xx errors
  are logged with method and path.
- Board comment lists are capped at the latest 200 and omit avatars over 256KB (each
  comment repeated its author's full photo, up to ~7MB).
- Scheduled email jobs no longer load avatars and fetch progress in one batched query.
- Progress payloads (`tags`, `title`, `totalSubtopics`, `equivalentSubtopicIds`, ids) are
  type- and size-checked (`400` instead of `500`).
- `GET /api/health` reports `database` status.

Testing
- `npm test`: 34 tests (Node's test runner) against the real app and an in-memory MongoDB
  (`mongodb-memory-server-core`, version pinned in `package.json` → `config`; the binary
  is downloaded on the first test run, not at install, so deploy builds are unaffected).
  No email, AI or real database calls.

### Added

- `POST /api/community/xp` — per-day XP by email for the Quantum Community portal's
  contribution-worker, guarded by a new `COMMUNITY_SYNC_SECRET` bearer (`503` while
  unset). XP is 30 per first attempt and 100 per first solve, the Problems page's rule.
- `firstAttemptAt` / `firstSolvedAt` on `UserProgress.problemProgress`, set once and
  never cleared, so XP is earned once per problem and cannot be re-earned by un-marking
  and re-solving. `services/xpService.js` derives a day's XP from them.
- `PATCH /api/auth/profile` — update display name and/or avatar (base64 data URL) for
  the logged-in user. New `User.avatarUrl` field. Mounted with a route-scoped 8MB JSON
  body limit (`src/app.js`) to accommodate base64-encoded photos without loosening the
  10kb default limit everywhere else.
- Mounted `PATCH /api/auth/change-password` and `POST /api/auth/delete-account` —
  both were already implemented in `authController.js` but had no route.
- Professional backend documentation set under `docs/`.
- API, architecture, setup, deployment, database, auth, RBAC, folder structure, contributing, security, and conduct documentation.

### Documented

- Current Express/Mongoose architecture.
- Cookie-based JWT authentication lifecycle.
- User-embedded progress model.
- Vercel serverless deployment behavior.
- Known token helper path inconsistency to resolve before production hardening.

## 1.0.0

### Added

- Express API application.
- MongoDB connection through Mongoose.
- User registration, login, logout, and current-session endpoints.
- bcrypt password hashing.
- JWT session cookie support.
- User progress endpoints for problems, topics, activity, and snapshots.
- Swagger UI and OpenAPI JSON endpoints.
- CORS allowlist and production cross-origin cookie support.
