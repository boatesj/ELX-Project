const mongoose = require("mongoose");

// Companies ELX pays: sea booking agents, airfreight companies, customs/clearing
// agents in Ghana, hauliers. Cost lines in Job money and the booking agent on
// a shipment point here.

const SUPPLIER_TYPES = ["booking_agent", "airfreight", "customs_agent", "haulier", "other"];

// When the supplier must be paid. Drives the "pay supplier" reminders.
const PAYMENT_TERMS = [
  "before_action", // before they act (e.g. airfreight pickup/airlift)
  "before_bl_release", // before the final Bill of Lading is released (sea)
  "before_goods_release", // before goods are released at destination (customs)
  "none", // no reminders
];

const DEFAULT_TERM = {
  booking_agent: "before_bl_release",
  airfreight: "before_action",
  customs_agent: "before_goods_release",
  haulier: "before_action",
  other: "none",
};

const SupplierSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    nameKey: { type: String, required: true, unique: true }, // lower-case, for matching typed names
    type: { type: String, enum: SUPPLIER_TYPES, default: "other", index: true },
    contactName: { type: String, trim: true, default: "" },
    email: { type: String, trim: true, default: "" },
    phone: { type: String, trim: true, default: "" },
    country: { type: String, trim: true, default: "" },
    paymentTerm: { type: String, enum: PAYMENT_TERMS },
    // Booking agents: hours before the agent's cut-off that we need things from the customer
    cutoffBufferHours: { type: Number, min: 0, max: 240 },
    // The one used by "+ Standard air/sea lines" for this type
    isDefault: { type: Boolean, default: false },
    notes: { type: String, trim: true, default: "" },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);

SupplierSchema.statics.keyFor = (name) => String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
SupplierSchema.statics.TYPES = SUPPLIER_TYPES;
SupplierSchema.statics.TERMS = PAYMENT_TERMS;
SupplierSchema.statics.DEFAULT_TERM = DEFAULT_TERM;

SupplierSchema.pre("validate", function setKey(next) {
  this.nameKey = String(this.name || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!this.paymentTerm) this.paymentTerm = DEFAULT_TERM[this.type] || "none";
  next();
});

module.exports = mongoose.models.Supplier || mongoose.model("Supplier", SupplierSchema);
