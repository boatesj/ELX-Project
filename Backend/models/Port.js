const mongoose = require("mongoose");

const PortSchema = new mongoose.Schema(
  {
    code: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    country: {
      type: String,
      required: true,
      trim: true,
    },
    type: {
      type: String,
      enum: ["origin", "destination", "both"],
      default: "both",
    },
    // Seaport or airport – lets booking forms show the right list per mode
    kind: {
      type: String,
      enum: ["seaport", "airport", "both"],
      default: "both",
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Port", PortSchema);
