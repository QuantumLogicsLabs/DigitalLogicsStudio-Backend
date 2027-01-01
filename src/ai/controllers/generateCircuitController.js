const MAX_PROMPT = 1000;
const TIMEOUT_MS = 50000; // CircuitMind stops at 40 s, the browser at 60 s
const UNAVAILABLE = "The circuit generator is unavailable right now. Please try again shortly.";

function circuitMindUrl() {
  const url = process.env.CIRCUITMIND_API_URL
    || (process.env.NODE_ENV === "production" ? "https://circuit-mind-two.vercel.app" : "http://127.0.0.1:8000");
  return url.trim().replace(/\/+$/, "");
}

const names = (list) => (Array.isArray(list) && list.length > 0 ? list : null);

/**
 * POST /api/ai/generate-circuit
 * All circuit generation lives in CircuitMind (generate/ in that project). This
 * only authenticates the user, forwards the request and passes the answer on.
 */
async function handleGenerateCircuit(req, res) {
  const { prompt, problem_title, problem_description, inputs, outputs, truthTable, current } = req.body || {};
  const request = [prompt, problem_description, problem_title].find((t) => typeof t === "string" && t.trim())?.trim();
  const table = names(inputs) && names(outputs) && names(truthTable) ? { inputs, outputs, truth_table: truthTable } : null;

  if (!request && !table) {
    return res.status(400).json({ error: "Describe the circuit you want, for example \"4-bit adder\"." });
  }
  if (request && request.length > MAX_PROMPT) {
    return res.status(400).json({ error: `Keep the description under ${MAX_PROMPT} characters.` });
  }

  // With a current circuit, the prompt is a change to it ("add a reset").
  const base = current && typeof current === "object" && !Array.isArray(current)
    ? { current: { title: current.title, logic: current.logic } } : null;

  const headers = { "Content-Type": "application/json" };
  if (process.env.CIRCUITMIND_API_KEY) headers["X-API-Key"] = process.env.CIRCUITMIND_API_KEY;

  let status;
  let data;
  try {
    const response = await fetch(`${circuitMindUrl()}/generate`, {
      method: "POST",
      headers,
      body: JSON.stringify({ prompt: request || "Truth table circuit", digital_only: true, ...table, ...base }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
    data = await response.json().catch(() => null);
  } catch (error) {
    console.error("[ai.handleGenerateCircuit] CircuitMind unreachable:", error?.message || error);
    return res.status(503).json({ error: UNAVAILABLE });
  }

  if (status === 429) return res.status(429).json({ error: "The circuit generator is busy. Please wait a moment and try again." });
  // CircuitMind's 422 and 503 messages are written for the user. FastAPI's own
  // validation errors put a list in "detail", so only text is passed on.
  if (status === 422 || status === 503) {
    return res.status(status).json({ error: typeof data?.detail === "string" ? data.detail : status === 422 ? "That circuit request isn't valid." : UNAVAILABLE });
  }
  const graph = data?.gate_json;
  if (status !== 200 || !Array.isArray(graph?.gates) || !graph.gates.length || !Array.isArray(graph.wires)) {
    console.error(`[ai.handleGenerateCircuit] Unexpected CircuitMind reply (HTTP ${status}). Is it deployed with digital_only support?`);
    return res.status(503).json({ error: UNAVAILABLE });
  }

  return res.status(200).json({
    status: "success",
    circuit_name: data.circuit_name || request,
    description: data.description || "",
    warning: data.warning || "",
    gates: graph.gates,
    wires: graph.wires,
    logic: data.logic || null,
    source: data.source || "circuitmind-api",
  });
}

module.exports = { handleGenerateCircuit };
