const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { validateEnvironment } = require('../src/config/environment');
const accessLog = require('../src/middleware/accessLog');
const base = { MONGO_URI: 'mongodb://localhost/db', JWT_SECRET: 'a'.repeat(64), NODE_ENV: 'production' };
test('valid production configuration passes', () => assert.doesNotThrow(() => validateEnvironment(base)));
test('weak or placeholder production secrets fail', () => {
  for (const secret of ['short', 'replace_with_a_long_random_secret']) assert.throws(() => validateEnvironment({...base, JWT_SECRET: secret}), /JWT_SECRET/);
});
test('bad ports, origins and mongo schemes fail', () => {
  for (const patch of [{PORT:'abc'}, {PORT:'0'}, {CLIENT_URL:'https://example.com/path'}, {MONGO_URI:'https://example.com'}, {TRUST_PROXY_HOPS:'-1'}, {COOKIE_EXPIRES_DAYS:'Infinity'}]) assert.throws(() => validateEnvironment({...base,...patch}), /Invalid configuration/);
});
test('access log emits once without sensitive data', t => {
  const prior = process.env.ACCESS_LOG; process.env.ACCESS_LOG = 'true';
  t.after(() => { if (prior === undefined) delete process.env.ACCESS_LOG; else process.env.ACCESS_LOG = prior; });
  const logs = []; t.mock.method(console,'log',line=>logs.push(JSON.parse(line)));
  const req = {id:'test',method:'POST',baseUrl:'/api/auth',route:{path:'/login'},originalUrl:'/login?secret=bad',body:{password:'bad'}};
  const res = Object.assign(new EventEmitter(), {statusCode:200,writableFinished:true});
  accessLog(req,res,()=>{}); res.emit('finish'); res.emit('close');
  assert.equal(logs.length,1); assert.equal(logs[0].route,'/api/auth/login'); assert.ok(!JSON.stringify(logs).includes('bad'));
});
