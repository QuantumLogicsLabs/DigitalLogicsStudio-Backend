const test = require("node:test");
const assert = require("node:assert/strict");
const { startTestServer, stopTestServer, resetDb, signUp, mongoose } = require("./helpers");

let base;
test.before(async () => { base = await startTestServer(); });
test.after(stopTestServer);
test.beforeEach(resetDb);

const component = { name: "half adder", inputs: [{ label: "A" }, { label: "B" }], outputs: [{ label: "S" }], gates: [], wires: [] };

test("custom components: full CRUD, scoped to the owner", async () => {
  const { client } = await signUp(base);
  const other = await signUp(base);

  const created = await client.post("/api/custom-components", component);
  assert.equal(created.status, 201);
  const id = created.body.component.id;

  assert.equal((await client.get(`/api/custom-components/${id}`)).status, 200);
  const updated = await client.put(`/api/custom-components/${id}`, { name: "full adder", inputs: [{ label: "A" }, { label: "B" }, { label: "Cin" }] });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.component.name, "full adder");
  assert.equal(updated.body.component.inputs.length, 3);
  assert.equal(updated.body.component.outputs.length, 1, "fields not sent are kept");

  const bad = await client.put(`/api/custom-components/${id}`, { inputs: [] });
  assert.equal(bad.status, 400, "validators run on update");

  assert.equal((await other.client.get(`/api/custom-components/${id}`)).status, 404);
  assert.equal((await other.client.put(`/api/custom-components/${id}`, { name: "x" })).status, 404);
  assert.equal((await other.client.delete(`/api/custom-components/${id}`)).status, 404);

  assert.equal((await client.delete(`/api/custom-components/${id}`)).status, 200);
  assert.equal((await client.get(`/api/custom-components/${id}`)).status, 404);
});

test("malformed ids are a 404, not a 500", async () => {
  const { client } = await signUp(base);
  for (const path of [
    "/api/custom-components/not-an-id",
    "/api/trainer-board/circuits/not-an-id",
    "/api/boolforge-projects/not-an-id",
  ]) {
    assert.equal((await client.get(path)).status, 404, path);
  }
  assert.equal((await client.patch("/api/boolforge-comments/not-an-id", { text: "x" })).status, 404);
});

test("saving the same project name concurrently keeps one project with every version", async () => {
  const { client } = await signUp(base);
  const results = await Promise.all(
    [1, 2, 3, 4].map((n) => client.post("/api/boolforge-projects", { name: "Adder", sheets: [{ n }] })),
  );
  assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 200]);
  const list = await client.get("/api/boolforge-projects");
  assert.equal(list.body.projects.length, 1);
  assert.equal(list.body.projects[0].versionCount, 4);
});

test("project versions are capped at 10, newest first", async () => {
  const { client } = await signUp(base);
  for (let n = 1; n <= 12; n += 1) {
    await client.post("/api/boolforge-projects", { name: "Counter", sheets: [{ n }] });
  }
  const { body } = await client.get("/api/boolforge-projects");
  const full = await client.get(`/api/boolforge-projects/${body.projects[0].id}`);
  assert.equal(full.body.project.versions.length, 10);
  assert.deepEqual(full.body.project.versions[0].sheets, [{ n: 12 }]);
});

test("board comments: oversized avatars are left out of the list, small ones kept", async () => {
  const small = await signUp(base);
  const big = await signUp(base);
  const smallAvatar = `data:image/png;base64,${"A".repeat(1000)}`;
  await small.client.patch("/api/auth/profile", { avatarDataUrl: smallAvatar });
  await mongoose.model("User").updateOne(
    { _id: big.user.id },
    { avatarUrl: `data:image/png;base64,${"A".repeat(2 * 1024 * 1024)}` },
  );

  await small.client.post("/api/boolforge-comments", { boardKey: "b", text: "first" });
  await big.client.post("/api/boolforge-comments", { boardKey: "b", text: "second" });

  const res = await small.client.get("/api/boolforge-comments?boardKey=b");
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.comments.map((c) => c.text), ["first", "second"]);
  assert.equal(res.body.comments[0].author.avatarUrl, smallAvatar);
  assert.equal(res.body.comments[1].author.avatarUrl, null);
  assert.equal(res.body.comments[0].isOwner, true);
  assert.equal(res.body.comments[1].isOwner, false);
});

test("board comments: only the author can edit or delete", async () => {
  const author = await signUp(base);
  const other = await signUp(base);
  const { body } = await author.client.post("/api/boolforge-comments", { boardKey: "b", text: "hello" });
  const id = body.comment.id;
  assert.equal((await other.client.patch(`/api/boolforge-comments/${id}`, { text: "hacked" })).status, 404);
  assert.equal((await other.client.delete(`/api/boolforge-comments/${id}`)).status, 404);
  assert.equal((await author.client.patch(`/api/boolforge-comments/${id}`, { text: "edited" })).body.comment.text, "edited");
});

test("trainer-board circuits round trip and stay private", async () => {
  const { client } = await signUp(base);
  const other = await signUp(base);
  const saved = await client.post("/api/trainer-board/circuits", {
    name: "7400 test",
    wires: [{ from: "a", to: "b" }],
    placedICs: [{ ic: 7400, x: 1, y: 2 }],
    switches: [1, 0, 1],
  });
  assert.equal(saved.status, 201);
  const id = saved.body.circuit.id;
  assert.equal((await client.get(`/api/trainer-board/circuits/${id}`)).body.circuit.wires.length, 1);
  assert.equal((await other.client.get(`/api/trainer-board/circuits/${id}`)).status, 404);
  const list = await client.get("/api/trainer-board/circuits");
  assert.deepEqual(list.body.circuits.map((c) => [c.name, c.wireCount, c.icCount]), [["7400 test", 1, 1]]);
});

test("problems API is mounted: students read, instructors write", async () => {
  const student = await signUp(base);
  const instructor = await signUp(base);
  await mongoose.model("User").updateOne({ _id: instructor.user.id }, { role: "instructor" });

  const problem = {
    id: 9001,
    course: "dld",
    title: "XOR from NANDs",
    difficulty: "Medium",
    description: "Build XOR",
    inputs: ["A", "B"],
    outputs: ["Y"],
    truthTable: [
      { A: 0, B: 0, Y: 0 }, { A: 0, B: 1, Y: 1 }, { A: 1, B: 0, Y: 1 }, { A: 1, B: 1, Y: 0 },
    ],
  };

  assert.equal((await student.client.post("/api/problems", problem)).status, 403);
  const created = await instructor.client.post("/api/problems", problem);
  assert.equal(created.status, 201);
  assert.equal(created.body.problem.listId, "DLD-9001");
  assert.equal((await instructor.client.post("/api/problems", problem)).status, 409);

  const list = await student.client.get("/api/problems");
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.problems.map((p) => p.id), [9001]);
  assert.equal((await student.client.get("/api/problems/9001")).body.problem.title, "XOR from NANDs");
  assert.equal((await student.client.get("/api/problems/abc")).status, 404);

  const badId = await instructor.client.post("/api/problems", { ...problem, id: -4 });
  assert.equal(badId.status, 400);
});

test("component descriptions persist on create and partial update", async () => {
  const { client } = await signUp(base);
  const created = await client.post("/api/custom-components", { ...component, description: "A reusable adder" });
  assert.equal(created.status, 201);
  const url = `/api/custom-components/${created.body.component.id}`;
  assert.equal((await client.get(url)).body.component.description, "A reusable adder");
  assert.equal((await client.put(url, { description: "Updated" })).body.component.description, "Updated");
  assert.equal((await client.put(url, { description: {} })).status, 400);
});

test("trainer board pads short switch arrays", async () => {
  const { client } = await signUp(base);
  const result = await client.post("/api/trainer-board/circuits", { switches: [1, 0, true] });
  assert.equal(result.status, 201);
  assert.deepEqual(result.body.circuit.switches, [1, 0, 1, 0, 0, 0, 0, 0]);
});

test("queue claims prevent simultaneous retries and cancel opted-out mail", async () => {
  const { user } = await signUp(base);
  const Queue = mongoose.model("EmailQueue");
  const { enqueueEmail, processQueueItem } = require("../src/services/emailQueueService");
  const payload = { userId: user.id, recipient: user.email, type: "milestone", subject: "Test", html: "Test", dedupeKey: `${user.id}:test` };
  const docs = await Promise.all([enqueueEmail(payload), enqueueEmail(payload)]);
  assert.equal(String(docs[0]._id), String(docs[1]._id));
  const outcomes = await Promise.all([processQueueItem(docs[0]), processQueueItem(docs[1])]);
  assert.equal(outcomes.filter(Boolean).length, 1);
  assert.equal((await Queue.findById(docs[0]._id)).attempts, 1);
  await mongoose.model("User").updateOne({ _id: user.id }, { $set: { "notifications.optedOut": true } });
  const next = await enqueueEmail({ ...payload, dedupeKey: `${user.id}:optout` });
  assert.equal((await processQueueItem(next)).status, "cancelled");
  assert.equal((await Queue.findById(next._id)).attempts, 0);
});
