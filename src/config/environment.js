function validateEnvironment(env = process.env) {
  const errors = [];
  for (const key of ['MONGO_URI', 'JWT_SECRET']) if (!env[key]?.trim()) errors.push(`${key} is required`);
  if (env.MONGO_URI && !/^mongodb(?:\+srv)?:\/\//.test(env.MONGO_URI)) errors.push('MONGO_URI must use a MongoDB scheme');
  if (env.NODE_ENV === 'production' && (env.JWT_SECRET?.length < 32 || /replace_with|change_me/i.test(env.JWT_SECRET || ''))) errors.push('JWT_SECRET must be a random secret of at least 32 characters in production');
  for (const [key, fallback, max] of [['PORT', 5000, 65535], ['COOKIE_EXPIRES_DAYS', 7, 365], ['TRUST_PROXY_HOPS', 0, 10]]) {
    const n = Number(env[key] ?? fallback);
    if (!Number.isInteger(n) || n < (key === 'TRUST_PROXY_HOPS' ? 0 : 1) || n > max) errors.push(`${key} is invalid`);
  }
  if (env.RATE_LIMIT_STORE !== undefined && !['memory', 'mongo'].includes(env.RATE_LIMIT_STORE)) errors.push('RATE_LIMIT_STORE must be memory or mongo');
  for (const [key, fallback, max] of [['AI_RATE_LIMIT_WINDOW_MS', 60000, 86400000], ['AI_RATE_LIMIT_MAX', 20, 100000], ['REGISTER_RATE_LIMIT_MAX', 20, 100000]]) {
    const n = Number(env[key] ?? fallback);
    if (!Number.isSafeInteger(n) || n < 1 || n > max) errors.push(`${key} is invalid`);
  }
  if (env.CLIENT_URL) {
    try { const u = new URL(env.CLIENT_URL); if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.pathname !== '/' || u.search || u.hash) throw Error(); }
    catch { errors.push('CLIENT_URL must be an HTTP(S) origin'); }
  }
  if (errors.length) throw new Error(`Invalid configuration: ${errors.join('; ')}`);
}
module.exports = { validateEnvironment };
