const { createHash } = require('node:crypto');
function revocationRecord(token, decoded, now = Date.now()) {
  if (typeof token !== 'string' || !token || !Number.isSafeInteger(decoded?.exp) || decoded.exp * 1000 <= now || !Number.isFinite(new Date(decoded.exp * 1000).getTime())) return null;
  return { _id: tokenDigest(token), expiresAt: new Date(decoded.exp * 1000) };
}
function tokenDigest(token) {
  // Equivalent base64url encodings of the signature must share one digest.
  // Header/payload bytes remain unchanged because they are signed verbatim.
  const parts = token.split('.');
  if (parts.length === 3) parts[2] = Buffer.from(parts[2], 'base64url').toString('base64url');
  return createHash('sha256').update(parts.join('.')).digest('hex');
}
module.exports = { revocationRecord, tokenDigest };
