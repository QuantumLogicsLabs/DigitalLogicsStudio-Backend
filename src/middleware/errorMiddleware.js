const { createHttpError } = require("../utils/httpError");

const GENERIC_SERVER_ERROR = "Something went wrong. Please try again.";

function notFound(req, res, next) {
  next(createHttpError(404, `Route not found: ${req.originalUrl}`));
}

/**
 * Maps an error to { status, message }. Errors raised on purpose carry a
 * statusCode (createHttpError, body-parser); Mongoose errors are translated so
 * bad input is a 4xx instead of an unexplained 500.
 */
function classify(error, res) {
  const explicit = error.statusCode || error.status;
  if (Number.isInteger(explicit) && explicit >= 400 && explicit <= 599) return { status: explicit, message: error.message };

  switch (error.name) {
    case "CastError":
      // A malformed id in the URL (or a filter) can't match anything.
      return error.path === "_id" || error.kind === "ObjectId"
        ? { status: 404, message: "Not found." }
        : { status: 400, message: `Invalid value for ${error.path}.` };
    case "ValidationError": {
      const details = Object.values(error.errors || {}).map((e) => e.message);
      return { status: 400, message: details.join(" ") || error.message };
    }
    case "VersionError":
      return { status: 409, message: "This was changed somewhere else at the same time. Please try again." };
    default:
      break;
  }

  if (error.code === 11000) {
    return { status: 409, message: "A record with these details already exists." };
  }

  const fallback = res.statusCode >= 400 && res.statusCode <= 599 ? res.statusCode : 500;
  return { status: fallback, message: error.message };
}

function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);

  const { status, message } = classify(error, res);
  const isProduction = process.env.NODE_ENV === "production";

  if (status >= 500) {
    // Server faults are logged with their detail and returned without it.
    console.error(`[error] ${req.id || "unknown"} ${req.method} ${req.path || ""} → ${status}: ${error.name || "Error"}`);
  }

  res.status(status).json({
    success: false,
    ...(req.id && { requestId: req.id }),
    message: status >= 500 && isProduction ? GENERIC_SERVER_ERROR : message || GENERIC_SERVER_ERROR,
    ...(!isProduction && { stack: error.stack }),
  });
}

module.exports = {
  notFound,
  errorHandler,
};
