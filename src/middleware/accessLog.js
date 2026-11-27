// Opt-in structured logs. Never log query strings, headers or request bodies.
module.exports = function accessLog(req, res, next) {
  if (process.env.ACCESS_LOG !== 'true') return next();
  const start = process.hrtime.bigint();
  let logged = false;
  function log(outcome) {
    if (logged) return;
    logged = true;
    console.log(JSON.stringify({ event: 'http_request', requestId: req.id, method: req.method,
      route: req.route?.path && typeof req.route.path === 'string' ? req.baseUrl + req.route.path : 'unmatched',
      status: res.statusCode, outcome, durationMs: Number(process.hrtime.bigint() - start) / 1e6 }));
  }
  res.once('finish', () => log('finished'));
  res.once('close', () => log(res.writableFinished ? 'finished' : 'aborted'));
  next();
};
