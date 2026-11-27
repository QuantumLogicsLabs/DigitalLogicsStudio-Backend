const rateLimit = require('express-rate-limit');
const mongoose = require('mongoose');
const { rateWindow, incrementWindow } = require('../utils/rateWindow');
const { createHttpError } = require('../utils/httpError');
const indexes = new WeakMap();

async function getCollection() {
  const db = mongoose.connection.db;
  if (mongoose.connection.readyState !== 1 || !db) throw new Error('Rate limit database unavailable');
  const collection = db.collection('api_rate_windows');
  if (!indexes.has(db)) {
    const pending = collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'rate_window_ttl' });
    indexes.set(db, pending);
    pending.catch(() => { if (indexes.get(db) === pending) indexes.delete(db); });
  }
  await indexes.get(db);
  return collection;
}

function createRateLimiter(namespace, options) {
  const mode = process.env.RATE_LIMIT_STORE || 'memory';
  if (mode === 'memory') return rateLimit(options);
  if (mode !== 'mongo') throw new Error('RATE_LIMIT_STORE must be memory or mongo');
  const { windowMs, max, keyGenerator = req => req.ip, message, handler } = options;
  if (!Number.isSafeInteger(max) || max < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1) throw new Error('Invalid rate limit configuration');
  // Distributed mode intentionally counts every request, including successful
  // logins. A late response must never decrement a subsequent time bucket.
  return async function distributedRateLimit(req, res, next) {
    let hits, resetAt;
    try {
      const key = await keyGenerator(req, res);
      const window = rateWindow(namespace, key, windowMs, process.env.JWT_SECRET);
      resetAt = window.resetAt;
      hits = await incrementWindow(await getCollection(), window);
    } catch {
      // Fail closed rather than silently disabling protection during outages.
      return next(createHttpError(503, 'Rate limiting temporarily unavailable.'));
    }
    const seconds = Math.max(1, Math.ceil((resetAt - Date.now()) / 1000));
    res.setHeader('RateLimit-Policy', `${max};w=${Math.ceil(windowMs / 1000)}`);
    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, max - hits)));
    res.setHeader('RateLimit-Reset', String(seconds));
    if (hits <= max) return next();
    res.setHeader('Retry-After', String(seconds));
    if (handler) return handler(req, res, next, options);
    return res.status(429).json(message || { success: false, message: 'Too many requests. Please try again later.' });
  };
}
module.exports = { createRateLimiter };
