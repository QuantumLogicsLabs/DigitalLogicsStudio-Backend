const { createHmac } = require('node:crypto');

// Fixed UTC buckets allow all instances to share counters without local state.
function rateWindow(namespace, key, windowMs, secret, now = Date.now()) {
  if (!namespace || !secret || !Number.isSafeInteger(windowMs) || windowMs <= 0 || !Number.isSafeInteger(now) || now < 0) throw new Error('Invalid rate window configuration');
  const start = Math.floor(now / windowMs) * windowMs;
  const resetAt = start + windowMs;
  const id = createHmac('sha256', secret).update(JSON.stringify([namespace, String(key), windowMs, start])).digest('hex');
  return { id, resetAt, expiresAt: new Date(resetAt + 3600000) };
}

async function incrementWindow(collection, window) {
  const filter = { _id: window.id };
  const update = { $inc: { hits: 1 }, $setOnInsert: { expiresAt: window.expiresAt } };
  const options = { upsert: true, returnDocument: 'after', includeResultMetadata: false, projection: { hits: 1 }, writeConcern: { w: 'majority' } };
  let doc;
  try { doc = await collection.findOneAndUpdate(filter, update, options); }
  catch (err) {
    // Concurrent first writes can race on the unique _id index.
    if (err.code !== 11000) throw err;
    doc = await collection.findOneAndUpdate(filter, update, { ...options, upsert: false });
  }
  if (!Number.isSafeInteger(doc?.hits) || doc.hits < 1) throw new Error('Invalid rate counter');
  return doc.hits;
}
module.exports = { rateWindow, incrementWindow };
