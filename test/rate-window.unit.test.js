const test = require('node:test');
const assert = require('node:assert/strict');
const { rateWindow, incrementWindow } = require('../src/utils/rateWindow');
const { validateEnvironment } = require('../src/config/environment');
const w = (namespace, key, now) => rateWindow(namespace, key, 60000, 'test-secret', now);
test('shared rate keys remain stable within a window and rotate at boundaries', () => {
  assert.equal(w('login', 'a', 1).id, w('login', 'a', 59999).id);
  assert.notEqual(w('login', 'a', 59999).id, w('login', 'a', 60000).id);
  assert.equal(w('login', 'a', 1).resetAt, 60000);
  assert.equal(w('login', 'a', 1).expiresAt.getTime(), 3660000);
});
test('namespaces and principals are separated and raw keys are not stored', () => {
  const a = w('login', 'person@example.com', 1);
  assert.match(a.id, /^[a-f0-9]{64}$/);
  assert.notEqual(a.id, w('reset', 'person@example.com', 1).id);
  assert.notEqual(a.id, w('login', 'other@example.com', 1).id);
  assert.ok(!JSON.stringify(a).includes('person@example.com'));
});
test('counter uses atomic upsert and retries duplicate-key insert race', async () => {
  const calls = [];
  const collection = { async findOneAndUpdate(...args) {
    calls.push(args);
    if (calls.length === 1) throw Object.assign(new Error('duplicate'), { code: 11000 });
    return { hits: 2 };
  } };
  const window = w('ai','user',10);
  assert.equal(await incrementWindow(collection, window), 2);
  assert.deepEqual(calls[0][0], {_id: window.id});
  assert.deepEqual(calls[0][1].$inc, {hits:1});
  assert.equal(calls[0][2].upsert,true);
  assert.equal(calls[1][2].upsert,false);
  assert.equal(calls[0][2].writeConcern.w,'majority');
});
test('counter fails closed for storage errors or invalid result', async () => {
  const window = w('ai','user',10);
  await assert.rejects(incrementWindow({findOneAndUpdate:async()=>null}, window), /Invalid rate counter/);
  await assert.rejects(incrementWindow({findOneAndUpdate:async()=>{throw Error('offline')}}, window), /offline/);
});
test('invalid rate-limit configuration is rejected', () => {
  const base = {MONGO_URI:'mongodb://localhost/db',JWT_SECRET:'secret'};
  for (const patch of [{RATE_LIMIT_STORE:'unknown'},{AI_RATE_LIMIT_WINDOW_MS:'0'},{AI_RATE_LIMIT_MAX:'2.5'},{REGISTER_RATE_LIMIT_MAX:'Infinity'}]) assert.throws(()=>validateEnvironment({...base,...patch}),/Invalid configuration/);
  assert.doesNotThrow(()=>validateEnvironment({...base,RATE_LIMIT_STORE:'mongo'}));
});
