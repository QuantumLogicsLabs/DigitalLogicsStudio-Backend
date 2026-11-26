const test = require("node:test");
const assert = require("node:assert/strict");
const { startTestServer, stopTestServer, resetDb, signUp, mongoose } = require("./helpers");

let base;
test.before(async () => { base = await startTestServer(); });
test.after(stopTestServer);
test.beforeEach(resetDb);

test("the first progress requests arriving together don't collide", async () => {
  const { client } = await signUp(base);
  const results = await Promise.all([
    client.get("/api/progress/snapshot"),
    client.get("/api/progress/snapshot"),
    client.post("/api/progress/problems/3/attempt", {}),
    client.post("/api/progress/topics/boolean-algebra/open", { totalSubtopics: 4 }),
  ]);
  assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 200]);
  assert.equal(await mongoose.model("UserProgress").countDocuments(), 1);
});

test("subtopics marked in quick succession are all kept (no lost updates)", async () => {
  const { client } = await signUp(base);
  await client.post("/api/progress/topics/boolean-algebra/open", { totalSubtopics: 6 });

  const ids = ["s1", "s2", "s3", "s4", "s5", "s6"];
  const results = await Promise.all(
    ids.map((id) => client.post(`/api/progress/topics/boolean-algebra/subtopics/${id}`, { totalSubtopics: 6 })),
  );
  assert.deepEqual(results.map((r) => r.status), Array(6).fill(200));

  const { body } = await client.get("/api/progress/snapshot");
  const topic = body.state.topics["boolean-algebra"];
  assert.deepEqual([...topic.completedSubtopics].sort(), ids);
  assert.equal(topic.status, "completed");
  assert.equal(topic.completionPercentage, 100);
});

test("attempts recorded concurrently are all counted", async () => {
  const { client } = await signUp(base);
  await client.post("/api/progress/problems/7/attempt", {});
  await Promise.all(Array.from({ length: 5 }, () => client.post("/api/progress/problems/7/attempt", {})));
  const { body } = await client.get("/api/progress/snapshot");
  assert.equal(body.state.problems[7].attempts, 6);
});

test("completing and un-completing a problem updates progress and the solved list", async () => {
  const { client } = await signUp(base);
  const done = await client.post("/api/progress/problems/12/complete", { title: "Mux", tags: ["mux"], subject: "dld" });
  assert.equal(done.status, 200);
  assert.deepEqual(done.body.user.solvedProblems, [12]);

  const again = await client.post("/api/progress/problems/12/complete", {});
  assert.deepEqual(again.body.user.solvedProblems, [12], "idempotent");

  const snapshot = await client.get("/api/progress/snapshot");
  assert.equal(snapshot.body.state.problems[12].status, "solved");
  assert.equal(Object.values(snapshot.body.state.activity)[0].solved, 1);

  const undone = await client.post("/api/progress/problems/12/uncomplete", {});
  assert.deepEqual(undone.body.user.solvedProblems, []);
  assert.deepEqual((await client.get("/api/auth/me")).body.user.solvedProblems, []);
});

test("bad progress payloads are a 400, never a 500", async () => {
  const { client } = await signUp(base);
  const cases = [
    ["/api/progress/problems/1/attempt", { tags: { $gt: "" } }],
    ["/api/progress/problems/1/complete", { title: { a: 1 } }],
    ["/api/progress/topics/t/open", { totalSubtopics: "lots" }],
    ["/api/progress/topics/t/open", { totalSubtopics: -3 }],
    ["/api/progress/topics/t/subtopics/s", { equivalentSubtopicIds: { a: 1 } }],
    [`/api/progress/topics/${"x".repeat(300)}/open`, {}],
    ["/api/progress/problems/0/attempt", {}],
    ["/api/progress/problems/abc/attempt", {}],
  ];
  for (const [path, body] of cases) {
    const res = await client.post(path, body);
    assert.equal(res.status, 400, `${path} ${JSON.stringify(body)} → ${res.status} ${JSON.stringify(res.body)}`);
  }
});

test("a string of equivalent ids is not split into characters", async () => {
  const { client } = await signUp(base);
  await client.post("/api/progress/topics/t/subtopics/abc", { totalSubtopics: 3 });
  const res = await client.post("/api/progress/topics/t/subtopics/s2", { totalSubtopics: 3, equivalentSubtopicIds: ["s2-alias"] });
  assert.equal(res.status, 200);
  assert.deepEqual([...res.body.topicProgress.completedSubtopics].sort(), ["abc", "s2"]);
});
