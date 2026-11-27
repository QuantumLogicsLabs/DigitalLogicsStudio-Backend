const test = require('node:test');
const assert = require('node:assert/strict');
const requestContext = require('../src/middleware/requestContext');
const { errorHandler } = require('../src/middleware/errorMiddleware');
test('request context generates distinct IDs and prevents API caching', () => {
  const run = () => {
    const req = { path: '/api/auth/me' }, headers = {};
    let called = false;
    requestContext(req, { setHeader(k, v) { headers[k] = v; } }, () => { called = true; });
    assert.ok(called);
    assert.equal(headers['X-Request-ID'], req.id);
    assert.equal(headers['Cache-Control'], 'no-store');
    return req.id;
  };
  assert.notEqual(run(), run());
});
test('invalid status is normalized and request ID is included', t => {
  t.mock.method(console, 'error', () => {});
  const res = { statusCode: 200, status(n) { this.code = n; return this; }, json(body) { this.body = body; } };
  errorHandler(Object.assign(new Error('failure'), { status: 999 }), { id: 'test-id' }, res, () => {});
  assert.equal(res.code, 500);
  assert.equal(res.body.requestId, 'test-id');
});
