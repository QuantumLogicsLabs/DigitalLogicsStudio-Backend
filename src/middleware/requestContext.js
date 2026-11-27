const { randomUUID } = require("node:crypto");
module.exports = function requestContext(req, res, next) {
  req.id = randomUUID();
  res.setHeader("X-Request-ID", req.id);
  if (req.path.startsWith("/api/")) res.setHeader("Cache-Control", "no-store");
  next();
};
