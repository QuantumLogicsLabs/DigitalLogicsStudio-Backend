const mongoose = require('mongoose');
const User = require('../models/User');
const AdminAudit = require('../models/AdminAudit');
const {pageSize, roleChange} = require('../utils/adminPolicy');
const {createHttpError} = require('../utils/httpError');
const fields = '_id name email role createdAt';
function page(req) {
  const limit = pageSize(req.query.limit);
  const cursor = req.query.cursor;
  if (cursor !== undefined && (typeof cursor !== 'string' || !mongoose.isObjectIdOrHexString(cursor))) throw createHttpError(400, 'Invalid cursor.');
  return {limit, filter: cursor ? {_id: {$lt: new mongoose.Types.ObjectId(cursor)}} : {}};
}
function listing(rows, limit) {
  const items = rows.slice(0, limit);
  return {success: true, items, nextCursor: rows.length > limit ? String(items[items.length-1]._id) : null};
}
async function listUsers(req,res,next) {
  try {
    const {limit,filter} = page(req);
    if (req.query.role !== undefined) {
      if (!['student','instructor','admin'].includes(req.query.role)) throw createHttpError(400,'Invalid role.');
      filter.role = req.query.role;
    }
    res.json(listing(await User.find(filter).select(fields).sort({_id:-1}).limit(limit+1).lean(),limit));
  } catch(e) {next(e);}
}
async function listAudit(req,res,next) {
  try {
    const {limit,filter} = page(req);
    res.json(listing(await AdminAudit.find(filter).select('-__v').sort({_id:-1}).limit(limit+1).lean(),limit));
  } catch(e) {next(e);}
}
async function changeRole(req,res,next) {
  try {
    if (!mongoose.isObjectIdOrHexString(req.params.id)) throw createHttpError(404,'User not found.');
    const target = await User.findById(req.params.id).select(fields);
    if (!target) throw createHttpError(404,'User not found.');
    const role = req.body?.role;
    if (!roleChange(req.user,target,role)) return res.json({success:true,user:target});
    // Persist intent before mutation; a pending record after a crash requires review.
    const audit = await AdminAudit.create({actorId:req.user._id,targetId:target._id,action:'role.change',previousRole:target.role,nextRole:role,requestId:req.id});
    const updated = await User.findOneAndUpdate({_id:target._id,role:target.role},{$set:{role},$inc:{sessionVersion:1}},{new:true,runValidators:true}).select(fields);
    await AdminAudit.updateOne({_id:audit._id},{$set:{outcome:updated?'applied':'conflict'}});
    if (!updated) throw createHttpError(409,'Role changed concurrently. Refresh and retry.');
    res.json({success:true,user:updated});
  } catch(e) {next(e);}
}
module.exports = {listUsers,listAudit,changeRole};
