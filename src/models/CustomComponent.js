const mongoose = require("mongoose");

const PortSchema = new mongoose.Schema(
  { label: { type: String, required: true, trim: true, maxlength: 20 } },
  { _id: false },
);

const CustomComponentSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 40 },
    description: { type: String, trim: true, maxlength: 200, default: "" },
    inputs: { type: [PortSchema], required: true, validate: (v) => v.length >= 1 && v.length <= 16 },
    outputs: { type: [PortSchema], required: true, validate: (v) => v.length >= 1 && v.length <= 16 },
    gates: { type: Array, required: true },
    wires: { type: Array, required: true },
  },
  { timestamps: true },
);

CustomComponentSchema.statics.findOwnedById = function (id, userId) {
  return this.findOne({ _id: id, userId });
};

/** Applies `update` to the user's component; null if it isn't theirs. Schema validators still run. */
CustomComponentSchema.statics.updateOwnedById = function (id, userId, update) {
  return this.findOneAndUpdate({ _id: id, userId }, { $set: update }, { new: true, runValidators: true });
};

/** Deletes the user's component and returns it; null if it isn't theirs. */
CustomComponentSchema.statics.deleteOwnedById = function (id, userId) {
  return this.findOneAndDelete({ _id: id, userId });
};

module.exports = mongoose.model("CustomComponent", CustomComponentSchema);
