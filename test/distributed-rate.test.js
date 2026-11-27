// Integration test: run with npm test after installing dependencies and mongod.
const test = require('node:test');
const assert = require('node:assert/strict');
const { MongoMemoryServer } = require('mongodb-memory-server-core');
const mongoose = require('mongoose');
const express = require('express');
const { createRateLimiter } = require('../src/middleware/rateLimiter');
test('independent middleware instances share MongoDB quota', async t => {
  const prior = { RATE_LIMIT_STORE: process.env.RATE_LIMIT_STORE, JWT_SECRET: process.env.JWT_SECRET };
  Object.assign(process.env, { RATE_LIMIT_STORE:'mongo', JWT_SECRET:'integration-secret' });
  t.after(async () => { for (const [k,v] of Object.entries(prior)) { if (v === undefined) delete process.env[k]; else process.env[k]=v; } });
  const mongod = await MongoMemoryServer.create();
  t.after(async()=>{await mongoose.disconnect(); await mongod.stop();});
  await mongoose.connect(mongod.getUri());
  const app = express();
  // Large window avoids a UTC boundary during the test.
  const opts = { windowMs: 86400000, max: 2, keyGenerator: ()=>'shared-user' };
  for (const path of ['/a','/b']) app.get(path, createRateLimiter('test-shared', opts), (req,res)=>res.json({ok:true}));
  const server = await new Promise(resolve => {const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const results = await Promise.all(['/a','/b','/a','/b'].map(async path=>{const r=await fetch(base+path); await r.text(); return r.status;}));
  assert.deepEqual(results.sort(),[200,200,429,429]);
  const indexes=await mongoose.connection.db.collection('api_rate_windows').indexes();
  assert.ok(indexes.some(x=>x.name==='rate_window_ttl' && x.expireAfterSeconds===0));
});
