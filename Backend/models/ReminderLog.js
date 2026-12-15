const mongoose = require("mongoose");

// What staff did with a reminder (sent / done / snoozed), so it doesn't come back.
const ReminderLogSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true }, // e.g. "<shipmentId>:cutoff:<deadlineId>:24h"
    shipment: { type: mongoose.Schema.Types.ObjectId, ref: "Shipment", index: true },
    kind: { type: String, enum: ["cutoff", "payment", "quote", "supplier", "checklist", "sailing"], required: true },
    action: { type: String, enum: ["sent", "done", "snoozed"], required: true },
    snoozeUntil: { type: Date },
    by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    at: { type: Date, default: Date.now },
  },
  { timestamps: false },
);

// Old entries clear themselves after 120 days
ReminderLogSchema.index({ at: 1 }, { expireAfterSeconds: 120 * 24 * 60 * 60 });

module.exports = mongoose.models.ReminderLog || mongoose.model("ReminderLog", ReminderLogSchema);
