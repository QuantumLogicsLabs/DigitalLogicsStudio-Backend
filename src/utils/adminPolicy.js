const { createHttpError } = require('./httpError');
function pageSize(value) {
  if (value === undefined) return 25;
  if (typeof value !== 'string' || !/^\d{1,3}$/.test(value) || Number(value) < 1 || Number(value) > 100) throw createHttpError(400, 'limit must be an integer from 1 to 100.');
  return Number(value);
}
function roleChange(actor, target, role) {
  if (String(actor._id) === String(target._id) || target.role === 'admin') throw createHttpError(403, 'Administrator roles cannot be modified through this endpoint.');
  if (!['student', 'instructor'].includes(role)) throw createHttpError(400, 'role must be student or instructor.');
  return target.role !== role;
}
module.exports = { pageSize, roleChange };
