const mongoose = require("mongoose");

// One sailing from a carrier's published schedule (DCSA Commercial Schedules),
// e.g. Hapag-Lloyd, London Gateway -> Tema. Filled by utils/schedules/sync.js.
// Not the same as Sailing.js, which is the hand-entered list on the public site.

const CutOffSchema = new mongoose.Schema(
  {
    code: { type: String, trim: true }, // DCO, VCO, FCO, PCO, ...
    at: { type: Date },
  },
  { _id: false },
);

const ChangeSchema = new mongoose.Schema(
  {
    at: { type: Date, default: Date.now },
    field: { type: String, trim: true }, // departure | arrival | removed | back
    from: { type: Date },
    to: { type: Date },
  },
  { _id: false },
);

const CarrierSailingSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true }, // carrier|vessel|voyage|from|to
    carrier: { type: String, required: true, trim: true }, // HLAG, MAEU, MSCU, CMDU
    carrierName: { type: String, trim: true },
    from: { type: String, required: true, trim: true }, // UN/LOCODE, e.g. GBLGP
    to: { type: String, required: true, trim: true }, // e.g. GHTEM
    fromName: { type: String, trim: true },
    toName: { type: String, trim: true },
    vesselName: { type: String, trim: true },
    vesselIMO: { type: String, trim: true },
    voyage: { type: String, trim: true },
    serviceCode: { type: String, trim: true },
    serviceName: { type: String, trim: true },
    departure: { type: Date, required: true }, // ETD at the load port
    arrival: { type: Date }, // ETA at the destination
    transitDays: { type: Number },
    transhipments: { type: Number, default: 0 },
    transhipPorts: { type: [String], default: [] },
    cutOffs: { type: [CutOffSchema], default: [] },
    status: { type: String, enum: ["active", "removed"], default: "active" },
    firstSeenAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
    changes: { type: [ChangeSchema], default: [] },
    lastChangeAt: { type: Date },
  },
  { timestamps: true },
);

CarrierSailingSchema.index({ departure: 1 });
CarrierSailingSchema.index({ carrier: 1, from: 1, to: 1, departure: 1 });

module.exports = mongoose.models.CarrierSailing || mongoose.model("CarrierSailing", CarrierSailingSchema);
