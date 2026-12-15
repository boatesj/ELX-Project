// Backend/models/Shipment.js
const mongoose = require("mongoose");
const Counter = require("./Counter");
const {
  DEADLINE_TYPES,
  CUSTOMER_DEADLINE_TYPES,
  DEFAULT_BUFFER_HOURS,
  computeCustomerDueForType,
} = require("../utils/bookingOps");

// ------------------ SUBSCHEMAS ------------------

// Tracking history (status progression)
const TrackingEventSchema = new mongoose.Schema(
  {
    status: {
      type: String,
      trim: true,
      default: "update",
    },
    event: {
      type: String,
      required: true,
      trim: true,
    },
    location: {
      type: String,
      trim: true,
    },
    date: {
      type: Date,
      default: Date.now,
    },
    meta: {
      type: Object,
      default: {},
    },
  },
  { _id: false },
);

// Uploaded documents (BOL, ID, Invoice, etc.)
const DocumentSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    fileUrl: { type: String, required: true, trim: true },
    // Set on private uploads: where the file sits on Cloudinary
    publicId: { type: String, trim: true },
    resourceType: { type: String, trim: true },
    deliveryType: { type: String, trim: true }, // "authenticated" = needs a signed link
    format: { type: String, trim: true },
    uploadedAt: { type: Date, default: Date.now },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { _id: false },
);

// Charge lines (optional – for invoices / cost breakdown)
const ChargeSchema = new mongoose.Schema(
  {
    label: { type: String, required: true, trim: true }, // e.g. "Ocean Freight"
    amount: { type: Number, required: true },
    currency: { type: String, default: "GBP", trim: true },
    category: {
      type: String,
      trim: true, // e.g. "freight", "local_charges", "docs"
    },
  },
  { _id: false },
);

// Package-level details (for pallets, boxes, parcels, etc.)
const PackageSchema = new mongoose.Schema(
  {
    type: { type: String, trim: true }, // e.g. "pallet", "box", "carton"
    lengthCm: { type: Number },
    widthCm: { type: Number },
    heightCm: { type: Number },
    weightKg: { type: Number },
    quantity: { type: Number, default: 1 },
    description: { type: String, trim: true },
  },
  { _id: false },
);

// ------------------ QUOTE SUBSCHEMAS ------------------
const QuoteLineSchema = new mongoose.Schema(
  {
    code: { type: String, trim: true, default: "" }, // e.g. OCEAN_FREIGHT
    label: { type: String, required: true, trim: true }, // e.g. "Ocean freight"
    qty: { type: Number, default: 1, min: 0 },
    unitPrice: { type: Number, default: 0, min: 0 },
    amount: { type: Number, default: 0, min: 0 }, // can be computed (qty * unitPrice)
    taxRate: { type: Number, default: 0, min: 0 }, // e.g. 20 for VAT
  },
  { _id: false },
);

const QuoteSchema = new mongoose.Schema(
  {
    currency: { type: String, default: "GBP", trim: true },
    validUntil: { type: Date },
    notesToCustomer: { type: String, trim: true, default: "" },
    internalNotes: { type: String, trim: true, default: "" },

    lineItems: { type: [QuoteLineSchema], default: [] },

    subtotal: { type: Number, default: 0, min: 0 },
    taxTotal: { type: Number, default: 0, min: 0 },
    total: { type: Number, default: 0, min: 0 },

    version: { type: Number, default: 1, min: 1 },

    sentAt: { type: Date },
    acceptedAt: { type: Date },
    acceptedByEmail: { type: String, trim: true },
  },
  { _id: false },
);

// ------------------ CONTAINER OPS SUBSCHEMAS ------------------
// Deadlines from the booking agent (SI cut-off, VGM cut-off, etc.)
const DeadlineSchema = new mongoose.Schema(
  {
    type: { type: String, enum: DEADLINE_TYPES, required: true },
    location: { type: String, trim: true, default: "" },
    at: { type: Date, required: true }, // agent's deadline
    action: { type: String, trim: true, default: "" },

    // When WE need it from the customer (auto: paperwork = at - buffer with
    // weekend -> Fri 17:00; box return = at - 8h)
    customerDueAt: { type: Date },
    customerDueManual: { type: Boolean, default: false },

    completedAt: { type: Date },
  },
  { _id: true }
);

// After-booking checklist (utils/containerChecklist.js): one row per step ticked
const ChecklistStepSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, trim: true },
    doneAt: { type: Date },
    by: { type: String, trim: true, default: "" },
    note: { type: String, trim: true, default: "" },
  },
  { _id: false }
);

// Questions from the booking agent that we owe an answer to
const AgentQuerySchema = new mongoose.Schema(
  {
    text: { type: String, required: true, trim: true },
    raisedAt: { type: Date, default: Date.now },
    answeredAt: { type: Date },
    answer: { type: String, trim: true, default: "" },
    by: { type: String, trim: true, default: "" },
  },
  { _id: true }
);

const OpsSchema = new mongoose.Schema(
  {
    agentBookingRef: { type: String, trim: true, default: "" }, // e.g. S00125773
    agent: { type: mongoose.Schema.Types.ObjectId, ref: "Supplier" }, // booking agent
    carrier: { type: String, trim: true, default: "" }, // e.g. Hapag Lloyd
    boxOnly: { type: Boolean }, // true = box only, false = haulage, unset = unknown
    requestedAt: { type: Date }, // when the empty box is delivered
    blNumber: { type: String, trim: true, default: "" },
    ucr: { type: String, trim: true, default: "" }, // export UCR sent to the agent
    checklist: { type: [ChecklistStepSchema], default: [] },
    agentQueries: { type: [AgentQuerySchema], default: [] },
    customerBufferHours: { type: Number, default: DEFAULT_BUFFER_HOURS, min: 0 },
    deadlines: { type: [DeadlineSchema], default: [] },
  },
  { _id: false }
);

// ------------------ JOB MONEY (costs we pay, payments we receive) ------------------
const { COST_CATEGORY_VALUES, PAYMENT_METHODS } = require("../utils/jobMoney");

const CostLineSchema = new mongoose.Schema(
  {
    category: { type: String, enum: COST_CATEGORY_VALUES, default: "other" },
    supplier: { type: String, trim: true, default: "" }, // e.g. airfreight company, Ghana customs agent
    supplierId: { type: mongoose.Schema.Types.ObjectId, ref: "Supplier" }, // when picked from Suppliers
    description: { type: String, trim: true, default: "" },
    quotedGBP: { type: Number, min: 0 }, // supplier's quote
    amountGBP: { type: Number, min: 0 }, // what was actually charged
    // Reference only: amount in another currency and the rate typed in on the day
    foreignCurrency: { type: String, trim: true, default: "" }, // e.g. GHS
    foreignAmount: { type: Number, min: 0 },
    fxRate: { type: Number, min: 0 }, // units of foreign currency per £1
    invoiceRef: { type: String, trim: true, default: "" },
    paidAt: { type: Date }, // set when we have paid the supplier
  },
  { _id: true },
);

const PaymentSchema = new mongoose.Schema(
  {
    amountGBP: { type: Number, required: true, min: 0 },
    receivedAt: { type: Date, required: true },
    method: { type: String, enum: PAYMENT_METHODS, default: "bank_transfer" },
    reference: { type: String, trim: true, default: "" },
  },
  { _id: true },
);

const FinanceSchema = new mongoose.Schema(
  {
    priceGBP: { type: Number, min: 0 }, // what we charge; falls back to the quote total
    costs: { type: [CostLineSchema], default: [] },
    payments: { type: [PaymentSchema], default: [] },
    notes: { type: String, trim: true, default: "" },
  },
  { _id: false },
);

// ------------------ CUSTOMS DOCUMENTS (commercial invoice vs packing list) ------------------
const { INCOTERMS } = require("../utils/customsDocs");

const CommercialInvoiceSchema = new mongoose.Schema(
  {
    number: { type: String, trim: true, default: "" },
    date: { type: Date },
    valueAmount: { type: Number, min: 0 }, // value of goods
    currency: { type: String, trim: true, uppercase: true, default: "GBP" },
    incoterm: { type: String, trim: true, uppercase: true, enum: [...INCOTERMS, ""], default: "" },
    incotermPlace: { type: String, trim: true, default: "" }, // e.g. Kumasi
    commodityCode: { type: String, trim: true, default: "" }, // e.g. 4907 00 90 00
    description: { type: String, trim: true, default: "" },
    originCountry: { type: String, trim: true, default: "" },
    exporterEori: { type: String, trim: true, uppercase: true, default: "" },
    packageCount: { type: Number, min: 0 },
    grossWeightKg: { type: Number, min: 0 },
    netWeightKg: { type: Number, min: 0 },
    dimensions: { type: String, trim: true, default: "" }, // "80 x 60 x 87 cm"
    documentUrl: { type: String, trim: true, default: "" }, // one of shipment.documents
  },
  { _id: false },
);

const PackingListSchema = new mongoose.Schema(
  {
    number: { type: String, trim: true, default: "" },
    date: { type: Date },
    invoiceRef: { type: String, trim: true, default: "" }, // invoice no. printed on the packing list
    packageCount: { type: Number, min: 0 },
    grossWeightKg: { type: Number, min: 0 },
    netWeightKg: { type: Number, min: 0 },
    dimensions: { type: String, trim: true, default: "" },
    contents: { type: String, trim: true, default: "" }, // e.g. "1,000 blank certificates"
    documentUrl: { type: String, trim: true, default: "" },
  },
  { _id: false },
);

const CustomsDocsSchema = new mongoose.Schema(
  {
    invoice: { type: CommercialInvoiceSchema, default: undefined },
    packingList: { type: PackingListSchema, default: undefined },
    // Staff decision to go ahead despite differences (cleared on any edit)
    review: {
      acceptedAt: { type: Date },
      acceptedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      note: { type: String, trim: true, default: "" },
    },
    updatedAt: { type: Date },
  },
  { _id: false },
);

// ------------------ MAIN SCHEMA ------------------

const ShipmentSchema = new mongoose.Schema(
  {
    // Owner / creator (registered user) — OPTIONAL for web quote requests
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: function () {
        // Allow anonymous lead stage (request/quote workflow) without forcing an account
        const leadStatuses = [
          "request_received",
          "under_review",
          "quoted",
          "customer_requested_changes",
          "customer_approved",
        ];
        return !leadStatuses.includes(this.status);
      },
    },

    // Who keyed in the booking (often an Ellcworth admin)
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },

    // Unique business reference number
    referenceNo: {
      type: String,
      required: true,
      trim: true,
    },

    // ✅ Quote / request classification (used by your QuoteSection payload)
    serviceType: {
      type: String,
      enum: ["sea_freight", "air_freight"],
      trim: true,
    },
    cargoType: {
      type: String,
      // sea: vehicle / container / lcl; air: secure_documents / boxes / pallets / general
      enum: ["vehicle", "container", "lcl", "secure_documents", "boxes", "pallets", "general"],
      trim: true,
    },

    // ✅ Value-added services (used by your UI)
    services: {
      repacking: {
        required: { type: Boolean, default: false },
        notes: { type: String, trim: true, default: "" },
      },
    },

    // ✅ meta/audit bucket (web_quote intake etc.)
    meta: {
      type: Object,
      default: {},
    },

    // ✅ Quote object (admin pricing + customer-facing quote)
    quote: {
      type: QuoteSchema,
      default: undefined,
    },

    // Basic classification
    shipmentType: {
      type: String,
      enum: ["export", "import", "cross_trade"],
      default: "export",
    },

    serviceLevel: {
      type: String,
      enum: ["door_to_port", "port_to_port", "door_to_door", "port_to_door"],
      default: "port_to_port",
    },

    // Shipper / Exporter
    shipper: {
      name: { type: String, required: true, trim: true },
      address: { type: String, required: true, trim: true },
      phone: { type: String, trim: true },
      email: { type: String, required: true, trim: true },
      eori: { type: String, trim: true, uppercase: true }, // UK exporter EORI (optional)
    },

    // Consignee / Receiver
    consignee: {
      name: { type: String, required: true, trim: true },
      address: { type: String, required: true, trim: true },
      phone: { type: String, trim: true },
      email: { type: String, trim: true }, // optional at request stage
      tin: { type: String, trim: true, uppercase: true }, // e.g. Ghana TIN (copied from the customer when they are the consignee)
    },

    // Notify party (optional)
    notify: {
      name: { type: String, trim: true },
      address: { type: String, trim: true },
      phone: { type: String, trim: true },
      email: { type: String, trim: true },
    },

    // Collection from the shipper (air jobs: producer's premises)
    pickup: {
      date: { type: Date },
      address: { type: String, trim: true },
      contactName: { type: String, trim: true },
      contactPhone: { type: String, trim: true },
    },

    // Extra origin/destination detail for door moves
    originAddress: {
      type: String,
      trim: true,
    },
    destinationAddress: {
      type: String,
      trim: true,
    },

    // Commercial / terms
    incoterm: {
      type: String,
      trim: true, // e.g. "FOB", "CIF", "DAP"
    },
    cargoValue: {
      amount: { type: Number },
      currency: { type: String, default: "GBP", trim: true },
    },
    paymentStatus: {
      type: String,
      enum: ["unpaid", "part_paid", "paid", "on_account"],
      default: "unpaid",
    },

    // Transport mode – extended for future, keep existing values to avoid breaking old data
    mode: {
      type: String,
      enum: [
        "RoRo",
        "Container",
        "Air",
        "LCL",
        "Documents",
        "Pallets",
        "Parcels",
      ],
      default: "RoRo",
      index: true,
    },

    // Cargo / Goods information
    cargo: {
      description: { type: String, trim: true },
      hsCode: { type: String, trim: true },
      weight: { type: String, trim: true }, // keep string to accept "1300 kg" style for now
      volumeCbm: { type: Number },
      packageCount: { type: Number },

      // Vehicles (RoRo)
      vehicle: {
        make: { type: String, trim: true },
        model: { type: String, trim: true },
        year: { type: String, trim: true },
        vin: { type: String, trim: true },
        registrationNo: { type: String, trim: true },
      },

      // Containers (FCL / LCL)
      container: {
        containerNo: { type: String, trim: true },
        size: { type: String, trim: true }, // e.g. "20GP", "40HC"
        sealNo: { type: String, trim: true },
      },

      // Pallets / boxes / parcels
      packages: [PackageSchema],

      // Secure documents (certificates, transcripts, cheques, etc.)
      documentsShipment: {
        count: { type: Number },
        docTypes: { type: [String], default: [] }, // e.g. ["certificates", "cheques"]
        secure: { type: Boolean, default: false },
      },
    },

    // Origin and Destination ports
    ports: {
      originPort: { type: String, required: true, trim: true },
      destinationPort: { type: String, required: true, trim: true },
    },

    // Vessel / flight info (optional)
    vessel: {
      name: { type: String, trim: true },
      voyage: { type: String, trim: true },
    },

    // Shipping & arrival estimates
    shippingDate: { type: Date },
    eta: { type: Date },

    // ✅ Shipment lifecycle status (now includes request/quote workflow)
    status: {
      type: String,
      enum: [
        // Request → Quote workflow
        "request_received",
        "under_review",
        "quoted",
        "customer_requested_changes",
        "customer_approved",

        // Operational
        "pending",
        "booked",
        "at_origin_yard",
        "loaded",
        "sailed",
        "arrived",
        "cleared",
        "delivered",
        "cancelled",
      ],
      default: "pending",
      index: true,
    },

    // BackgroundService notifications
    notifications: {
      pending: { type: Boolean, default: false },
      delivered: { type: Boolean, default: false },
    },

    // Tracking history
    trackingEvents: [TrackingEventSchema],

    // Uploaded docs (BOL, IDs, invoices, etc.)
    documents: [DocumentSchema],

    // Financial lines (optional, for later invoices)
    charges: [ChargeSchema],

    // Notes
    customerNotes: { type: String, trim: true },
    internalNotes: { type: String, trim: true },

    // Booking channel
    channel: {
      type: String,
      enum: [
        "web_portal",
        "admin_panel",
        "api",
        "phone",
        "whatsapp",
        "rebook_link",
      ],
      default: "admin_panel",
    },

    // When the customer actually booked (admin can back-date old orders).
    // Reports and the dashboard use this, falling back to createdAt.
    bookedAt: { type: Date, index: true },

    // Repeat bookings: the shipment this one was cloned from
    clonedFrom: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Shipment",
      index: true,
    },

    // Container booking operations (agent ref, carrier, deadlines)
    ops: {
      type: OpsSchema,
      default: undefined,
    },

    // Moves between customer accounts (admin "Change customer"), newest last
    customerChanges: [
      {
        from: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        fromName: { type: String, trim: true },
        to: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        toName: { type: String, trim: true },
        reason: { type: String, trim: true },
        by: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        at: { type: Date, default: Date.now },
        _id: false,
      },
    ],

    // Commercial invoice + packing list figures and their cross-check (admin)
    customsDocs: { type: CustomsDocsSchema, default: undefined },

    // Job money: price, supplier costs, customer payments (admin only)
    finance: {
      type: FinanceSchema,
      default: undefined,
      select: false, // never sent anywhere unless asked for with "+finance"
    },

    // Logical deletion (for soft deletes)
    isDeleted: { type: Boolean, default: false },
  },
  { timestamps: true },
);

// ------------------ INDEXES ------------------
ShipmentSchema.index({ referenceNo: 1 }, { unique: true });
ShipmentSchema.index({ "cargo.vehicle.vin": 1 }, { sparse: true });
ShipmentSchema.index({ "cargo.container.containerNo": 1 }, { sparse: true });
ShipmentSchema.index({ customer: 1, createdAt: -1 });
ShipmentSchema.index({
  status: 1,
  mode: 1,
  "ports.originPort": 1,
  "ports.destinationPort": 1,
});

// ------------------ PRE-VALIDATE LOGIC ------------------
// Fill in customer due dates for deadlines the customer must act on
ShipmentSchema.pre("validate", function () {
  const deadlines = this.ops?.deadlines;
  if (Array.isArray(deadlines) && deadlines.length) {
    const buffer = this.ops.customerBufferHours;
    for (const dl of deadlines) {
      if (!CUSTOMER_DEADLINE_TYPES.includes(dl.type)) {
        dl.customerDueAt = undefined;
        continue;
      }
      if (!dl.customerDueManual || !dl.customerDueAt) {
        dl.customerDueAt = computeCustomerDueForType(dl.type, dl.at, buffer);
      }
    }
  }
});

// Generate a unique business reference number before validation if not provided
ShipmentSchema.pre("validate", async function () {
  try {
    // Only generate on NEW docs with no referenceNo explicitly set
    if (this.isNew && !this.referenceNo) {
      const modeCodeMap = {
        RoRo: "RORO",
        Container: "FCL",
        Air: "AIR",
        LCL: "LCL",
        Documents: "DOC",
        Parcels: "PAR",
        Pallets: "PAL",
      };

      const modeCode = modeCodeMap[this.mode] || "GEN";

      const now = new Date();
      const YY = String(now.getFullYear()).slice(-2);
      const MM = String(now.getMonth() + 1).padStart(2, "0");
      const DD = String(now.getDate()).padStart(2, "0");

      // Counter key: per mode per day
      const key = `${modeCode}-${YY}${MM}${DD}`;

      const counter = await Counter.findOneAndUpdate(
        { key },
        { $inc: { seq: 1 } },
        { new: true, upsert: true },
      );

      const seq = String(counter.seq).padStart(4, "0");

      this.referenceNo = `ELX-${modeCode}-${YY}${MM}${DD}-${seq}`;
    }
  } catch (err) {
    console.error("Error generating referenceNo (pre-validate):", err);
    throw err;
  }
});

// New shipments are booked "now" unless an admin gave another date
ShipmentSchema.pre("validate", function setBookedAt() {
  if (this.isNew && !this.bookedAt) this.bookedAt = new Date();
});

module.exports = mongoose.model("Shipment", ShipmentSchema);
