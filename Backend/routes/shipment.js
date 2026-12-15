// Backend/routes/shipments.js
const express = require("express");
const router = express.Router();

const {
  createShipment,
  createPublicLeadShipment, // ✅ NEW
  getAllShipments,
  updateShipment,
  getOneShipment,
  getUserShipment,
  deleteShipment,
  addTrackingEvent,
  addDocument,
  uploadDocument,
  getDocumentLink,
  getDocumentPrivacy,
  makeDocumentsPrivate,
  updateChecklist,
  updateStatus,
  getDashboardStats,
  getOpsDashboard,
  getExecSnapshot,
  getFinance,
  updateFinance,
  updateCustomsDocs,
  listShippers,
  getSimilarJobs,
  changeShipmentCustomer,
  getShipmentReport,
  getShipmentReportPdf,
  respondToQuote,

  // ✅ NEW quote handlers
  saveQuote,
  sendQuoteEmail,

  // ✅ NEW charges handler
  updateCharges,

  // ✅ Booking confirmation
  sendBookingConfirmationEmail,

  // ✅ Repeat bookings
  cloneShipment,

  // ✅ Container ops + WhatsApp
  updateOps,
  getWhatsAppMessage,
} = require("../controllers/shipment");

const { requireAuth, requireRole } = require("../middleware/auth");
const spamFilter = require("../middleware/spamFilter");
const { rateLimit } = require("express-rate-limit");

const publicQuoteLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    ok: false,
    message: "Too many quote requests — please try again in 10 minutes.",
  },
});
const { handleValidation } = require("../middleware/validate");
const uploadShipmentDocument = require("../middleware/uploadShipmentDocument");
const {
  validateObjectIdParam,
  validateTrackingEvent,
  validateDocument,
  validateShipmentCreate,
} = require("../utils/validators");

const Shipment = require("../models/Shipment");
const Setting = require("../models/Setting");
const { generateQuotePdf } = require("../utils/generateQuotePdf");

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * ✅ NEW (PUBLIC)
 * @route   POST /shipments/public-request
 * @desc    Create a lead shipment from the landing page (no login)
 * @access  Public
 *
 * Notes:
 * - Creates shipment with status=request_received
 * - Sets requestor snapshot (name/email/phone)
 * - Does NOT assign customer/createdBy
 */
router.post(
  "/public-request",
  publicQuoteLimiter,
  spamFilter,
  validateShipmentCreate,
  handleValidation,
  createPublicLeadShipment,
);

/**
 * @route   POST /shipments
 * @desc    Create a new shipment
 * @access  Auth (customer or admin). Controller enforces ownership rules.
 */
router.post(
  "/",
  requireAuth,
  validateShipmentCreate,
  handleValidation,
  createShipment,
);

/**
 * @route   GET /shipments/dashboard
 * @desc    Admin dashboard analytics
 * @access  Admin
 */
router.get("/dashboard", requireAuth, requireRole("admin"), getDashboardStats);

/**
 * @route   GET /shipments/ops-dashboard
 * @desc    Needs-attention list, pipeline, next 7 days, 30-day KPIs
 * @access  Admin
 */
router.get("/ops-dashboard", requireAuth, requireRole("admin"), getOpsDashboard);

/**
 * @route   GET /shipments/exec-snapshot
 * @desc    Director's snapshot: health, revenue vs target, money owed, volume, quotes, service, customers
 * @access  Admin
 */
router.get("/exec-snapshot", requireAuth, requireRole("admin"), getExecSnapshot);

/**
 * @route   GET /shipments/report        (?month=YYYY-MM or ?from=&to=, optional &customer=)
 * @route   GET /shipments/report/pdf
 * @desc    Shipping report: jobs, booked value, costs, margin, payments (admin, internal)
 */
router.get("/report", requireAuth, requireRole("admin"), getShipmentReport);

/**
 * @route   GET /shipments/shippers?q=
 * @desc    Shippers used on past jobs, for the booking form (admin)
 */
router.get("/shippers", requireAuth, requireRole("admin"), listShippers);
router.get("/report/pdf", requireAuth, requireRole("admin"), getShipmentReportPdf);

/**
 * @route   GET /shipments/track/:ref
 * @desc    Track a shipment by reference number
 * @access  Public
 *
 * SECURITY:
 * - Do NOT return customer PII or shipper/consignee contact details publicly.
 * - Exact match, case-insensitive, with regex escaping.
 */
router.get("/track/:ref", async (req, res) => {
  try {
    const ref = String(req.params.ref || "").trim();
    if (!ref) {
      return res
        .status(400)
        .json({ ok: false, message: "Reference is required" });
    }

    const safeRef = escapeRegExp(ref);

    const shipment = await Shipment.findOne({
      referenceNo: { $regex: `^${safeRef}$`, $options: "i" },
      isDeleted: false,
    })
      .select(
        [
          "referenceNo",
          "status",
          "mode",
          "serviceType",
          "shippingDate",
          "eta",
          "ports.originPort",
          "ports.destinationPort",
          "trackingEvents.status",
          "trackingEvents.event",
          "trackingEvents.location",
          "trackingEvents.date",
          "trackingEvents.meta",
          "createdAt",
          "updatedAt",
        ].join(" "),
      )
      .lean();

    if (!shipment) {
      return res.status(404).json({ ok: false, message: "Shipment not found" });
    }

    return res.status(200).json({ ok: true, data: shipment });
  } catch (err) {
    console.error("Error retrieving shipment by reference:", err);
    return res.status(500).json({
      ok: false,
      message: "Error retrieving shipment",
      error: err.message,
    });
  }
});

/**
 * @route   GET /shipments/me/list
 * @desc    Get logged-in user's shipments
 * @access  Auth
 */
router.get("/me/list", requireAuth, getUserShipment);

/**
 * @route   GET /shipments
 * @desc    Get all shipments (admin) (optionally filter by ?customer=<userId>)
 * @access  Admin
 */
router.get("/", requireAuth, requireRole("admin"), getAllShipments);

/**
 * @route   GET /shipments/documents/privacy  |  POST /shipments/documents/make-private
 * @desc    Count / move older public uploads to private storage
 * @access  Admin only
 */
router.get("/documents/privacy", requireAuth, requireRole("admin"), getDocumentPrivacy);
router.post("/documents/make-private", requireAuth, requireRole("admin"), makeDocumentsPrivate);

/**
 * @route   GET /shipments/:id/documents/link?url=&download=1
 * @desc    Short-lived link to open one document
 * @access  Admin, or the customer the shipment belongs to (controller checks)
 */
router.get(
  "/:id/documents/link",
  requireAuth,
  validateObjectIdParam("id"),
  handleValidation,
  getDocumentLink,
);

/**
 * @route   GET /shipments/:id
 * @desc    Get shipment by ID
 * @access  Auth (controller enforces access; route validates id)
 */
router.get(
  "/:id",
  requireAuth,
  validateObjectIdParam("id"),
  handleValidation,
  getOneShipment,
);

/**
 * ✅ NEW
 * @route   PATCH /shipments/:id/charges
 * @desc    Overwrite shipment charges[] (admin only)
 * @access  Admin
 */
router.patch(
  "/:id/charges",
  requireAuth,
  requireRole("admin"),
  validateObjectIdParam("id"),
  handleValidation,
  updateCharges,
);

/**
 * ✅ NEW
 * @route   PATCH /shipments/:id/quote
 * @desc    Save/update quote draft on a shipment (admin only)
 * @access  Admin
 */
router.patch(
  "/:id/quote",
  requireAuth,
  requireRole("admin"),
  validateObjectIdParam("id"),
  handleValidation,
  saveQuote,
);

/**
 * ✅ NEW
 * @route   POST /shipments/:id/quote/send
 * @desc    Email the quote to the shipper email and set status = quoted (admin only)
 * @access  Admin
 */
router.post(
  "/:id/quote/send",
  requireAuth,
  requireRole("admin"),
  validateObjectIdParam("id"),
  handleValidation,
  sendQuoteEmail,
);

/**
 * ✅ NEW
 * @route   PATCH /shipments/:id/quote/respond
 * @desc    Customer approves quote or requests changes
 * @access  Auth
 */
router.patch(
  "/:id/quote/respond",
  requireAuth,
  validateObjectIdParam("id"),
  handleValidation,
  respondToQuote,
);

/**
 * ✅ NEW
 * @route   POST /shipments/:id/booking/confirm
 * @desc    Email booking confirmation and mark booking_confirmed (admin only)
 * @access  Admin
 */
router.post(
  "/:id/booking/confirm",
  requireAuth,
  requireRole("admin"),
  validateObjectIdParam("id"),
  handleValidation,
  sendBookingConfirmationEmail,
);

/**
 * ✅ NEW
 * @route   POST /shipments/:id/clone
 * @desc    Create a repeat booking from an existing shipment (admin only)
 * @access  Admin
 */
router.post(
  "/:id/clone",
  requireAuth,
  requireRole("admin"),
  validateObjectIdParam("id"),
  handleValidation,
  cloneShipment,
);

/**
 * ✅ NEW
 * @route   PATCH /shipments/:id/ops
 * @desc    Update container ops: agent ref, carrier, box/haulage, BL, deadlines (admin only)
 * @access  Admin
 */
/**
 * @route   GET|PUT /shipments/:id/finance
 * @desc    Job money: price, supplier costs, customer payments (admin only)
 */
router.get(
  "/:id/finance",
  requireAuth,
  requireRole("admin"),
  validateObjectIdParam("id"),
  handleValidation,
  getFinance,
);
/**
 * @route   PATCH /shipments/:id/customer
 * @desc    Move a shipment to another customer account, with a reason (admin only)
 */
router.patch(
  "/:id/customer",
  requireAuth,
  requireRole("admin"),
  validateObjectIdParam("id"),
  handleValidation,
  changeShipmentCustomer,
);

/**
 * @route   GET /shipments/:id/similar
 * @desc    Quote estimator: similar past jobs, prices and costs (admin only)
 */
router.get(
  "/:id/similar",
  requireAuth,
  requireRole("admin"),
  validateObjectIdParam("id"),
  handleValidation,
  getSimilarJobs,
);

/**
 * @route   PUT /shipments/:id/customs-docs
 * @desc    Commercial invoice + packing list figures and cross-check (admin only)
 */
router.put(
  "/:id/customs-docs",
  requireAuth,
  requireRole("admin"),
  validateObjectIdParam("id"),
  handleValidation,
  updateCustomsDocs,
);

router.put(
  "/:id/finance",
  requireAuth,
  requireRole("admin"),
  validateObjectIdParam("id"),
  handleValidation,
  updateFinance,
);

router.patch(
  "/:id/checklist",
  requireAuth,
  requireRole("admin"),
  validateObjectIdParam("id"),
  handleValidation,
  updateChecklist,
);

router.patch(
  "/:id/ops",
  requireAuth,
  requireRole("admin"),
  validateObjectIdParam("id"),
  handleValidation,
  updateOps,
);

/**
 * ✅ NEW
 * @route   GET /shipments/:id/whatsapp
 * @desc    Build the customer WhatsApp message + wa.me link (admin only)
 * @access  Admin
 */
router.get(
  "/:id/whatsapp",
  requireAuth,
  requireRole("admin"),
  validateObjectIdParam("id"),
  handleValidation,
  getWhatsAppMessage,
);

/**
 * @route   PUT /shipments/:id
 * @desc    Update shipment
 * @access  Auth (controller enforces access; route validates id)
 */
router.put(
  "/:id",
  requireAuth,
  validateObjectIdParam("id"),
  handleValidation,
  updateShipment,
);

/**
 * @route   DELETE /shipments/:id
 * @desc    Soft-delete shipment
 * @access  Auth (controller enforces access; route validates id)
 */
router.delete(
  "/:id",
  requireAuth,
  validateObjectIdParam("id"),
  handleValidation,
  deleteShipment,
);

/**
 * @route   POST /shipments/:id/tracking
 * @desc    Add tracking event
 * @access  Admin only
 */
router.post(
  "/:id/tracking",
  requireAuth,
  requireRole("admin"),
  validateObjectIdParam("id"),
  validateTrackingEvent,
  handleValidation,
  addTrackingEvent,
);

/**
 * @route   POST /shipments/:id/documents
 * @desc    Add document to shipment by public URL
 * @access  Admin only
 */
router.post(
  "/:id/documents",
  requireAuth,
  requireRole("admin"),
  validateObjectIdParam("id"),
  validateDocument,
  handleValidation,
  addDocument,
);

/**
 * @route   POST /shipments/:id/documents/upload
 * @desc    Upload document file to shipment
 * @access  Admin only
 */
router.post(
  "/:id/documents/upload",
  requireAuth,
  requireRole("admin"),
  validateObjectIdParam("id"),
  handleValidation,
  uploadShipmentDocument.single("file"),
  uploadDocument,
);

/**
 * @route   PATCH /shipments/:id/status
 * @desc    Update shipment status
 * @access  Admin only
 */
router.patch(
  "/:id/status",
  requireAuth,
  requireRole("admin"),
  validateObjectIdParam("id"),
  handleValidation,
  updateStatus,
);

async function downloadQuotePdf(req, res) {
  try {
    const shipment = await Shipment.findById(req.params.id)
      .populate("customer", "fullname email contactPerson")
      .lean();
    if (!shipment)
      return res.status(404).json({ ok: false, message: "Shipment not found" });
    let settings = await Setting.findOne().lean();
    if (!settings) settings = {};
    const pdfBuffer = await generateQuotePdf(shipment, settings);
    const ref = shipment.referenceNo || shipment._id;
    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="ELX-Quote-${ref}.pdf"`,
      "Content-Length": pdfBuffer.length,
    });
    return res.end(pdfBuffer);
  } catch (err) {
    console.error("PDF generation error:", err);
    return res
      .status(500)
      .json({
        ok: false,
        message: "Failed to generate PDF",
        error: err.message,
      });
  }
}

router.get(
  "/:id/quote/pdf",
  requireAuth,
  requireRole("admin"),
  validateObjectIdParam("id"),
  handleValidation,
  downloadQuotePdf,
);

module.exports = router;
