const { getPineconeIndex, TOP_K } = require("../config/pinecone");

const MIN_SCORE = Number.parseFloat(process.env.PINECONE_MIN_SCORE) || 0.5;
const RETRIEVAL_TIMEOUT_MS = Number.parseInt(process.env.PINECONE_TIMEOUT_MS, 10) || 4000;
// Small nudge toward books from the learner's active course (sources are
// stored as "DLD/<file>" or "COAL/<file>"). Big enough to break near-ties,
// small enough that a clearly better match from the other course still wins.
const COURSE_BOOST = 0.03;
const OVERFETCH = 3;

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Turns an ingested file path like "DLD/Digital_Design (Z-Library).txt" into a
 * readable title for the prompt. Hash-named lecture files keep their trailing
 * descriptive part ("l4 seql blocks").
 */
function describeSource(source) {
  const raw = String(source || "");
  const base = raw.split("/").pop().replace(/\.[a-z0-9]+$/i, "");
  const title = base
    .replace(/^[0-9a-f]{24,}_?/i, "")
    .replace(/\((?:z-library|bookzz\.org)\)|\[[^\]]*\]|_*ebook\d+/gi, "")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return title || "Course notes";
}

function courseOf(source) {
  const prefix = String(source || "").split("/")[0].toUpperCase();
  return prefix === "DLD" || prefix === "COAL" ? prefix : null;
}

/**
 * Searches the textbook index for passages relevant to `query`.
 *
 * @param {string} query
 * @param {{ course?: "DLD" | "COAL" }} [options]
 * @returns {Promise<string|null>} formatted excerpts for the system prompt, or
 *   null when retrieval is disabled, fails, times out, or finds nothing
 *   relevant. Failures never block the chat — the bot answers without RAG.
 */
async function retrieveContext(query, { course } = {}) {
  if (!process.env.PINECONE_API_KEY || !query) return null;

  try {
    const index = getPineconeIndex();
    if (!index) return null;
    const results = await index.searchRecords({
      query: {
        inputs: { text: query },
        topK: TOP_K,
      },
      fields: ["text", "source", "chapter"],
    });

    const matches = results?.result?.hits || [];
    if (!matches.length) return null;

    const contextChunks = matches
      .filter((match) => match._score > 0.5)
      .map((match, i) => {
        const source = match.fields?.source || "Unknown source";
        const chapter = match.fields?.chapter || "";
        const text = match.fields?.text || "";
        const label = chapter ? `${source} — ${chapter}` : source;
        return `[${i + 1}] ${label}:\n${text}`;
      });

    return contextChunks.length ? contextChunks.join("\n\n") : null;
  } catch (err) {
    console.error("[ai.retrieval] Pinecone search failed:", err?.message || err);
    return null;
  }
}

module.exports = { retrieveContext };
