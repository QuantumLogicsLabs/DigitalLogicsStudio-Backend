const { getGroqClient, GROQ_DEFAULTS } = require("../config/groq");
const { buildSystemPrompt, normalizeCourse } = require("../prompts/systemPrompt");
const { retrieveContext } = require("../services/retrieval");

const MAX_MESSAGE_CHARS = 4000;
// Conversation memory is supplied by the client on every request (the backend
// is stateless serverless), so bound it tightly.
const MAX_HISTORY_MESSAGES = 12; // six exchanges
const MAX_HISTORY_MESSAGE_CHARS = 2000;
const MAX_HISTORY_TOTAL_CHARS = 12000;
// Short messages are usually follow-ups ("why?", "show the truth table") whose
// meaning lives in the previous question, so search the books with both.
const FOLLOW_UP_MAX_WORDS = 12;
const FOLLOW_UP_CONTEXT_CHARS = 500;

const NOT_CONFIGURED_ERROR =
  "AI assistant is not configured. Add GROQ_API_KEY to the backend Vercel project (Production), then redeploy.";
const UNAVAILABLE_ERROR = "The AI assistant is temporarily unavailable. Please try again shortly.";
const EMPTY_REPLY_ERROR = "Received an empty response from the AI provider. Please try again.";

/**
 * Keeps only well-formed user/assistant turns, newest last, within the
 * per-message, per-conversation and total-size budgets. The result always
 * starts with a user turn.
 */
function sanitizeHistory(raw) {
  if (!Array.isArray(raw)) return [];

  const turns = raw
    .filter(
      (m) =>
        m &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.trim(),
    )
    .map((m) => ({ role: m.role, content: m.content.trim().slice(0, MAX_HISTORY_MESSAGE_CHARS) }))
    .slice(-MAX_HISTORY_MESSAGES);

  const kept = [];
  let total = 0;
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    total += turns[i].content.length;
    if (total > MAX_HISTORY_TOTAL_CHARS) break;
    kept.unshift(turns[i]);
  }

  while (kept.length && kept[0].role !== "user") kept.shift();
  return kept;
}

function buildRetrievalQuery(message, history) {
  const wordCount = message.split(/\s+/).filter(Boolean).length;
  if (wordCount > FOLLOW_UP_MAX_WORDS) return message;

  const previousQuestion = [...history].reverse().find((m) => m.role === "user");
  if (!previousQuestion) return message;
  return `${previousQuestion.content.slice(0, FOLLOW_UP_CONTEXT_CHARS)}\n${message}`;
}

function withBookContext(systemPrompt, bookContext) {
  if (!bookContext) return systemPrompt;

  return `${systemPrompt}

---
REFERENCE MATERIAL (excerpts from the course textbooks, retrieved for this question):
- When an excerpt directly answers the question, prefer it over general knowledge and stay consistent with its notation.
- Ignore excerpts that are off-topic, and never invent content that isn't there.
- Don't mention excerpt numbers, file names, or that you were given excerpts. You may name a textbook if it helps the student.

${bookContext}
---`;
}

function validateBody(req, res) {
  const { message, context, history } = req.body || {};

  if (!message || typeof message !== "string" || !message.trim()) {
    res.status(400).json({ error: '"message" is required and must be a non-empty string.' });
    return null;
  }

  if (message.length > MAX_MESSAGE_CHARS) {
    res.status(400).json({ error: `"message" is too long (max ${MAX_MESSAGE_CHARS} characters).` });
    return null;
  }

  return {
    message: message.trim(),
    context: context && typeof context === "object" && !Array.isArray(context) ? context : {},
    history: sanitizeHistory(history),
  };
}

/**
 * Shared request preparation for both endpoints. Sends the error response
 * itself and returns null when the request can't proceed.
 */
async function prepareCompletion(req, res) {
  const validated = validateBody(req, res);
  if (!validated) return null;

  const groqClient = getGroqClient();
  if (!groqClient) {
    res.status(503).json({ error: NOT_CONFIGURED_ERROR });
    return null;
  }

  const { message, context, history } = validated;
  const course = normalizeCourse(context.currentCourse) === "COAL" ? "COAL" : "DLD";
  const bookContext = await retrieveContext(buildRetrievalQuery(message, history), { course });
  const systemPrompt = withBookContext(buildSystemPrompt({ user: req.user, context }), bookContext);

  return {
    groqClient,
    params: {
      model: GROQ_DEFAULTS.model,
      max_tokens: GROQ_DEFAULTS.maxTokens,
      temperature: GROQ_DEFAULTS.temperature,
      messages: [{ role: "system", content: systemPrompt }, ...history, { role: "user", content: message }],
    },
  };
}

async function handleChat(req, res) {
  const prepared = await prepareCompletion(req, res);
  if (!prepared) return;

  try {
    const completion = await prepared.groqClient.chat.completions.create(prepared.params);
    const choice = completion?.choices?.[0];
    const reply = choice?.message?.content?.trim();

    if (!reply) {
      return res.status(502).json({ error: EMPTY_REPLY_ERROR });
    }

    return res.status(200).json({
      reply,
      model: GROQ_DEFAULTS.model,
      tokensUsed: completion?.usage?.total_tokens ?? null,
      truncated: choice?.finish_reason === "length",
    });
  } catch (err) {
    console.error("[ai.handleChat] Groq request failed:", err?.message || err);
    return res.status(503).json({ error: UNAVAILABLE_ERROR });
  }
}

async function handleChatStream(req, res) {
  const prepared = await prepareCompletion(req, res);
  if (!prepared) return;

  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    // no-transform stops the app-wide compression() middleware from buffering
    // the stream until it ends (which would defeat streaming entirely).
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  if (typeof res.flushHeaders === "function") res.flushHeaders();

  // `res` (not `req`) is the reliable disconnect signal: on Node >= 16 the
  // request's own "close" fires as soon as its body has been read.
  const upstream = new AbortController();
  let clientGone = false;
  res.on("close", () => {
    if (!res.writableFinished) {
      clientGone = true;
      upstream.abort();
    }
  });

  const sendEvent = (data) => {
    if (!clientGone) res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  try {
    const stream = await prepared.groqClient.chat.completions.create(
      { ...prepared.params, stream: true },
      { signal: upstream.signal },
    );

    let finishReason = null;
    let sentAnyToken = false;
    for await (const chunk of stream) {
      if (clientGone) break;
      const choice = chunk?.choices?.[0];
      const token = choice?.delta?.content;
      if (token) {
        sentAnyToken = true;
        sendEvent({ token });
      }
      if (choice?.finish_reason) finishReason = choice.finish_reason;
    }

    if (clientGone) return;
    if (!sentAnyToken) {
      sendEvent({ error: EMPTY_REPLY_ERROR });
    } else {
      sendEvent({ done: true, truncated: finishReason === "length" });
    }
    res.end();
  } catch (err) {
    if (clientGone) return; // the client stopped the answer; aborting upstream is expected
    console.error("[ai.handleChatStream] Groq stream failed:", err?.message || err);
    if (!closed) {
      sendEvent({ error: "The AI assistant is temporarily unavailable. Please try again shortly." });
      res.end();
    }
  }
}

module.exports = { handleChat, handleChatStream };
