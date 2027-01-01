const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { handleGenerateCircuit } = require("../src/ai/controllers/generateCircuitController");

async function post(body) {
  const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  await handleGenerateCircuit({ body }, res);
  return res;
}

test("generate-circuit forwards to CircuitMind and passes its answer on", async (t) => {
  let reply;
  const seen = [];
  const server = http.createServer((req, res) => {
    let text = "";
    req.on("data", (c) => { text += c; }).on("end", () => {
      seen.push({ url: req.url, key: req.headers["x-api-key"], body: JSON.parse(text) });
      res.writeHead(reply[0], { "Content-Type": "application/json" }).end(JSON.stringify(reply[1]));
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const saved = { ...process.env };
  process.env.CIRCUITMIND_API_URL = `http://127.0.0.1:${server.address().port}/`;
  process.env.CIRCUITMIND_API_KEY = "k";
  t.after(() => {
    server.closeAllConnections();
    server.close();
    for (const name of ["CIRCUITMIND_API_URL", "CIRCUITMIND_API_KEY"]) {
      if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name];
    }
  });

  const graph = { gates: [{ id: 0, type: "INPUT" }], wires: [] };
  reply = [200, { circuit_name: "Adder", warning: "check", source: "llm", gate_json: graph }];
  const ok = await post({ prompt: " adder " });
  assert.equal(ok.code, 200);
  assert.deepEqual([ok.body.gates, ok.body.warning, ok.body.circuit_name], [graph.gates, "check", "Adder"]);
  assert.deepEqual(seen[0], { url: "/generate", key: "k", body: { prompt: "adder", digital_only: true } });

  await post({ prompt: "t", inputs: ["A"], outputs: ["Y"], truthTable: [{ A: 0, Y: 1 }] });
  assert.deepEqual(seen[1].body.truth_table, [{ A: 0, Y: 1 }]);

  const logic = { inputs: ["A"], outputs: [{ name: "Y", expr: "A" }] };
  reply = [200, { circuit_name: "Adder", gate_json: graph, logic }];
  const changed = await post({ prompt: "add an enable", current: { title: "T", logic, extra: 1 } });
  assert.deepEqual(seen[2].body.current, { title: "T", logic });
  assert.deepEqual(changed.body.logic, logic);

  for (const [status, body, code, message] of [
    [422, { detail: "Too big" }, 422, /^Too big$/],
    [422, { detail: [{ msg: "x" }] }, 422, /isn't valid/],
    [503, { detail: "AI is off" }, 503, /^AI is off$/],
    [429, { error: "x" }, 429, /busy/],
    [401, { detail: "Invalid or missing API key" }, 503, /unavailable/],
    [200, { components: ["battery"] }, 503, /unavailable/],
  ]) {
    reply = [status, body];
    const res = await post({ prompt: "x" });
    assert.equal(res.code, code);
    assert.match(res.body.error, message);
  }

  const before = seen.length;
  for (const body of [undefined, {}, { prompt: { a: 1 } }, { prompt: "x".repeat(1001) }]) assert.equal((await post(body)).code, 400);
  assert.equal(seen.length, before);
  process.env.CIRCUITMIND_API_URL = "http://127.0.0.1:9";
  assert.equal((await post({ prompt: "x" })).code, 503);
});
