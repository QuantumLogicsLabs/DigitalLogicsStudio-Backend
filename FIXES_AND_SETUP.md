# Corrected backend — setup and verification

## Setup
Use Node.js 22 LTS (22.12 or newer) and npm. Start a local MongoDB instance or use Atlas.

```bash
npm ci
cp .env.example .env
openssl rand -hex 32
```
Put the generated secret in JWT_SECRET in .env; set MONGO_URI and CLIENT_URL. Leave unused integrations blank. Then run `npm run dev` (or `npm start`). Open http://localhost:5000/api/health and http://localhost:5000/api/docs. Run `npm test` for integration tests (first run needs a MongoDB binary download).

## Changes
- Database connection errors now propagate; local startup fails rather than pretending to work offline. Production serverless requests retry failed connections and return JSON 503. Local production mode starts a listener too.
- Removed forced public DNS and automatic index dropping/sync at startup. Existing legacy databases with obsolete username indexes require a deliberate administrator migration.
- AI authentication checks that the account exists and the session version is current. Anonymous loopback AI is disabled by default; opt in with AI_ALLOW_LOCAL_ANONYMOUS=true only during development.
- Load environment before route imports; trust proxy only on Vercel by default (configure explicitly for other trusted proxy deployments).
- Scope larger JSON limits to graph/problem routes (512 KB) and AI (256 KB); keep general 10 KB and avatar 8 MB limits.
- Clear session cookies without maxAge; resolve Swagger paths independently of working directory.
- Validate circuit settings and project names; project/circuit summary queries avoid returning full graph/version data from MongoDB.
- Optional provider and integration secrets are blank in .env.example so placeholders do not enable services.
- Seed script checks the dataset before writing and validates documents.

## Missing source and verification limitations
The text export explicitly skipped the original 538.3 KB scripts/seedData/problems.json. It is replaced with an empty valid JSON array, NOT the original catalog. Restore that file from your repository before running npm run seed:problems. The seeder refuses an empty catalog; existing database content is not erased. Original documentation is retained and some historical statements may be outdated; this file describes the changes in this package.

All JavaScript syntax, JSON syntax and local static require paths were checked. Full npm integration tests could not be executed because the local npm cache lacked required packages. No live MongoDB, Groq, Pinecone, Gmail, CircuitMind or Vercel deployment was tested.
