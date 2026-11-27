const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  actorId: {type: mongoose.Schema.Types.ObjectId, required: true},
  targetId: {type: mongoose.Schema.Types.ObjectId, required: true},
  action: {type: String, enum: ['role.change'], required: true},
  previousRole: {type: String, required: true},
  nextRole: {type: String, required: true},
  requestId: String,
  outcome: {type: String, enum: ['pending','applied','conflict'], default: 'pending'}
}, {timestamps: true});
module.exports = mongoose.model('AdminAudit', schema);
