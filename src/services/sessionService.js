const RevokedToken = require('../models/RevokedToken');
const { revocationRecord, tokenDigest } = require('../utils/sessionIdentity');
async function revokeToken(token, decoded) {
  const record = revocationRecord(token, decoded);
  if (!record) return;
  try {
    await RevokedToken.updateOne({ _id: record._id }, { $setOnInsert: { expiresAt: record.expiresAt } }, { upsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
}
async function isRevoked(token) {
  return Boolean(await RevokedToken.exists({ _id: tokenDigest(token) }));
}
module.exports = { revokeToken, isRevoked };
