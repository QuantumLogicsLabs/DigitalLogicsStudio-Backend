const test = require('node:test');
const assert = require('node:assert/strict');
const { revocationRecord, tokenDigest } = require('../src/utils/sessionIdentity');
test('revocation retains only digest and expiry', () => {
  const record = revocationRecord('secret-token', { exp: 20 }, 1000);
  assert.equal(record._id, tokenDigest('secret-token'));
  assert.match(record._id, /^[a-f0-9]{64}$/);
  assert.equal(record.expiresAt.getTime(), 20000);
  assert.notEqual(record._id, 'secret-token');
});
test('expired or malformed credentials cannot create revocation records', () => {
  for (const exp of [undefined, 1, NaN, Infinity, '20', 1.5, Number.MAX_SAFE_INTEGER]) assert.equal(revocationRecord('token', { exp }, 1000), null);
  assert.equal(revocationRecord('', { exp: 20 }, 1000), null);
});
test('different credentials have different digests', () => {
  assert.notEqual(tokenDigest('a'), tokenDigest('b'));
});
test('equivalent signature encodings share a revocation identity', () => {
  assert.equal(tokenDigest('header.payload.YQ'), tokenDigest('header.payload.YR'));
});
