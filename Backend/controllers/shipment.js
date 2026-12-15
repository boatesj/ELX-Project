// Backend/controllers/shipment.js
const mongoose = require("mongoose");
const Shipment = require("../models/Shipment");
const Prospect = require("../models/Prospect");
const User = require("../models/User");
const { statusBlockReason } = require("../utils/customsDocs");
const { checkEori } = require("../utils/taxIds");
const path = require("path");
const { Readable } = require("stream");
const cloudinary = require("../config/cloudinary");
const privateDocs = require("../utils/privateDocs");
const containerChecklist = require("../utils/containerChecklist");

// ✅ Mail dispatcher (local util abstraction)
// Controllers should not depend on BackgroundServices folder structure.
const { dispatchMail } = require("../utils/dispatchMail");
const { createLog } = require("../utils/createLog");
const {
  normaliseWhatsAppPhone,
  buildCustomerWhatsAppText,
} = require("../utils/bookingOps");

// ---------------- BRAND + COPY (Corporate Standards) ----------------
//
// Keep these values consistent across all outbound customer emails.
// If brand colours change, update here only.
//
const BRAND = {
  name: "Ellcworth Express",
  tagline: "UK → Africa Logistics",
  colours: {
    navy: "#1A2930",
    accent: "#FFA500",
    bg: "#f8fafc",
    cardBorder: "#e5e7eb",
    text: "#0f172a",
    muted: "#64748b",
  },
};

// ---------------- QUOTE HELPERS (Option A sync + totals) ----------------
// (Added near top as requested)

function toNumber(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function round2(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.round(x * 100) / 100;
}

/**
 * Line-items totals helper (NEW)
 * Input: lineItems[]
 * Output: { clean, subtotal, taxTotal, total }
 */
function computeQuoteTotals(lineItems = []) {
  const items = Array.isArray(lineItems) ? lineItems : [];

  const clean = items.map((li) => {
    const qty = toNumber(li.qty, 1);
    const unitPrice = toNumber(li.unitPrice, 0);

    // amount can be explicitly set, otherwise derived
    const amountRaw =
      li.amount !== undefined && li.amount !== null && li.amount !== ""
        ? toNumber(li.amount, qty * unitPrice)
        : qty * unitPrice;

    const taxRate = toNumber(li.taxRate, 0);
    const tax = (amountRaw * taxRate) / 100;

    return {
      ...li,
      qty,
      unitPrice: round2(unitPrice),
      amount: round2(amountRaw),
      taxRate,
      _tax: round2(tax),
    };
  });

  const subtotal = round2(clean.reduce((s, x) => s + toNumber(x.amount, 0), 0));
  const taxTotal = round2(clean.reduce((s, x) => s + toNumber(x._tax, 0), 0));
  const total = round2(subtotal + taxTotal);

  return { clean, subtotal, taxTotal, total };
}

/**
 * Convert quote lineItems to charges[] (NEW)
 * NOTE: charges schema may vary; we include currency/category for safety.
 */
function quoteLineItemsToCharges(lineItems = [], currency = "GBP") {
  const items = Array.isArray(lineItems) ? lineItems : [];
  return items
    .filter((li) => String(li?.label || "").trim())
    .map((li) => {
      const qty = toNumber(li.qty, 1);
      const unitPrice = toNumber(li.unitPrice, 0);

      const amount =
        li.amount !== undefined && li.amount !== null && li.amount !== ""
          ? toNumber(li.amount, qty * unitPrice)
          : qty * unitPrice;

      const taxRate = toNumber(li.taxRate, 0);

      return {
        code: String(li.code || "").trim(),
        label: String(li.label || "").trim(),
        qty,
        unitPrice: round2(unitPrice),
        amount: round2(amount),
        taxRate,
        currency: String(currency || "GBP").trim() || "GBP",
        category: "quote",
      };
    });
}

// ---------------- ROLE HELPERS ----------------

/**
 * Role helpers (requireAuth normalizes role to lower-case)
 * Admin in token may be "admin"; in DB enum you also have "Admin".
 */
function isAdmin(req) {
  const role = String(req?.user?.role || "").toLowerCase();
  return role === "admin";
}

function requireUserId(req) {
  const id = req?.user?.id;
  return id ? String(id) : null;
}

// ---------------- QUERY HELPERS ----------------

/**
 * Helper: normalise filters from query string (ADMIN USE)
 */
function buildShipmentFilter(query = {}) {
  const {
    customer,
    status,
    mode,
    originPort,
    destinationPort,
    fromDate,
    toDate,
    search,
  } = query;

  const filter = { isDeleted: false };

  if (customer) filter.customer = customer; // expects ObjectId string
  if (status) filter.status = status;
  if (mode) filter.mode = mode;
  if (originPort) filter["ports.originPort"] = originPort;
  if (destinationPort) filter["ports.destinationPort"] = destinationPort;

  if (fromDate || toDate) {
    filter.shippingDate = {};
    if (fromDate) filter.shippingDate.$gte = new Date(fromDate);
    if (toDate) filter.shippingDate.$lte = new Date(toDate);
  }

  if (search) {
    const regex = new RegExp(String(search).trim(), "i");
    filter.$or = [
      { referenceNo: regex },
      { "shipper.name": regex },
      { "consignee.name": regex },
      { "ports.originPort": regex },
      { "ports.destinationPort": regex },
      { "cargo.description": regex },
    ];
  }

  return filter;
}

/**
 * Helper: ensure shipment exists and caller can access it
 * - Admin: can access any non-deleted shipment
 * - Customer: only their own (customer == req.user.id)
 */
async function findAccessibleShipmentById(req, id, opts = {}) {
  const { lean = false, populateCustomer = true } = opts;

  if (!mongoose.isValidObjectId(id)) return { error: "Invalid shipment id" };

  const base = { _id: id, isDeleted: false };
  const userId = requireUserId(req);

  if (!isAdmin(req)) {
    if (!userId) return { error: "Unauthorized" };
    base.customer = userId;
  }

  let q = Shipment.findOne(base);
  if (populateCustomer) q = q.populate("customer", "fullname email country contactPerson");
  if (lean) q = q.lean();

  const shipment = await q;
  if (!shipment) return { error: "Shipment not found" };

  return { shipment };
}

/**
 * Helper: remove staff-only fields before a shipment goes to a customer.
 * Works on lean objects (plain JS).
 */
function stripInternalForCustomer(shipment) {
  if (!shipment || typeof shipment !== "object") return shipment;
  const clean = { ...shipment };
  delete clean.internalNotes;
  delete clean.meta;
  delete clean.createdBy;
  if (clean.quote && typeof clean.quote === "object") {
    clean.quote = { ...clean.quote };
    delete clean.quote.internalNotes;
  }
  if (clean.ops && typeof clean.ops === "object") {
    clean.ops = { ...clean.ops };
    delete clean.ops.agentInvoice; // our costs, never the customer's business
    delete clean.ops.checklist; // our to-do list
    delete clean.ops.agentQueries; // between us and the agent
  }
  delete clean.finance; // our costs and margin, never the customer's business
  delete clean.customsDocs; // internal paperwork check
  delete clean.customerChanges; // internal audit trail
  return clean;
}

/**
 * Helper: restrict update fields for customers
 * Admin can update anything except protected internal fields.
 */
function sanitizeUpdatesForRole(req, updates) {
  const clean = { ...updates };

  // Always protected, regardless of role:
  delete clean.isDeleted; // never directly
  delete clean.__v;

  // Reference number should not be mutated via update route
  delete clean.referenceNo;

  // These should never be client-controlled:
  delete clean.createdBy;

  // 🚫 Ownership reassignment via update route is risky; keep createShipment as the place to set customer.
  delete clean.customer;

  if (!isAdmin(req)) {
    // Customers can never change admin-only / audit / financial areas
    delete clean.trackingEvents;
    delete clean.documents;
    delete clean.charges;
    delete clean.notifications;
    delete clean.paymentStatus;
    delete clean.status; // admin-only via PATCH status route anyway

    // ✅ Quote is admin-only
    delete clean.quote;

    // ✅ Container ops (agent ref, deadlines) are admin-only
    delete clean.ops;

    // Booking date is set by staff only
    delete clean.bookedAt;
  } else if (clean.bookedAt === "" || clean.bookedAt === null) {
    delete clean.bookedAt; // blank = leave as it is
  }

  // Job money and customs documents have their own admin routes
  delete clean.finance;
  delete clean.customsDocs;
  delete clean.customerChanges;

  return clean;
}

// ---------------- QUOTE HELPERS (email formatting, etc.) ----------------

function toMoney(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.round(x * 100) / 100;
}

/**
 * Existing quote-object normalizer (kept for email builder / sendQuoteEmail)
 * (Renamed to avoid clashing with new computeQuoteTotals(lineItems))
 */
function computeQuoteObjectTotals(rawQuote = {}) {
  const currency = String(rawQuote.currency || "GBP").trim() || "GBP";
  const lineItems = Array.isArray(rawQuote.lineItems) ? rawQuote.lineItems : [];

  const normalizedItems = lineItems
    .filter((li) => li && String(li.label || "").trim())
    .map((li) => {
      const qty = Number(li.qty ?? 1);
      const unitPrice = Number(li.unitPrice ?? 0);

      const safeQty = Number.isFinite(qty) ? qty : 1;
      const safeUnit = Number.isFinite(unitPrice) ? unitPrice : 0;

      const computedAmount = toMoney(safeQty * safeUnit);
      const amount = toMoney(li.amount ?? computedAmount);

      const taxRate = Number(li.taxRate ?? 0);
      const safeTaxRate = Number.isFinite(taxRate) ? taxRate : 0;

      const tax = toMoney((amount * safeTaxRate) / 100);

      return {
        code: String(li.code || "").trim(),
        label: String(li.label || "").trim(),
        qty: safeQty,
        unitPrice: toMoney(safeUnit),
        amount: toMoney(amount),
        taxRate: safeTaxRate,
        _tax: tax, // internal compute only
      };
    });

  const subtotal = toMoney(
    normalizedItems.reduce((sum, li) => sum + (Number(li.amount) || 0), 0),
  );

  const taxTotal = toMoney(
    normalizedItems.reduce((sum, li) => sum + (Number(li._tax) || 0), 0),
  );

  const total = toMoney(subtotal + taxTotal);

  // Strip internal field
  const finalItems = normalizedItems.map(({ _tax, ...rest }) => rest);

  return {
    currency,
    validUntil: rawQuote.validUntil ? new Date(rawQuote.validUntil) : undefined,
    notesToCustomer: String(rawQuote.notesToCustomer || "").trim(),
    internalNotes: String(rawQuote.internalNotes || "").trim(),
    lineItems: finalItems,
    subtotal,
    taxTotal,
    total,
  };
}

function formatCurrency(amount, currency = "GBP") {
  const n = Number(amount || 0);
  try {
    return new Intl.NumberFormat("en-GB", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
    }).format(n);
  } catch {
    return `${currency} ${toMoney(n).toFixed(2)}`;
  }
}

function escapeHtml(str) {
  return String(str || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function formatUkDateMaybe(dateLike) {
  if (!dateLike) return "";
  try {
    const d = new Date(dateLike);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString("en-GB");
  } catch {
    return "";
  }
}

function brandHeaderHtml({ title, reference }) {
  const ref = escapeHtml(reference || "");
  return `
    <div style="padding:18px 22px;background:${BRAND.colours.navy};color:#fff;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
        <div>
          <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;opacity:.92;">${escapeHtml(
            BRAND.name,
          )}</div>
          <div style="margin-top:6px;font-size:18px;font-weight:800;">${escapeHtml(
            title,
          )}</div>
          <div style="margin-top:6px;font-size:12px;opacity:.92;">
            Reference: <span style="font-family:monospace;">${ref}</span>
          </div>
        </div>
        <div style="width:10px;min-height:54px;background:${
          BRAND.colours.accent
        };border-radius:999px;"></div>
      </div>
    </div>
  `;
}

/**
 * ✅ CORPORATE Quote Email HTML
 */
function buildQuoteEmailHtml({ shipment, quote, approveInstruction, recipientName }) {
  const refRaw = shipment.referenceNo || "";
  // Greeting goes to the payer (e.g. university procurement), not the UK shipper
  const shipperName = escapeHtml(recipientName || "Customer");
  const origin = escapeHtml(shipment.ports?.originPort || "");
  const dest = escapeHtml(shipment.ports?.destinationPort || "");
  const serviceType = escapeHtml(shipment.serviceType || "");
  const mode = escapeHtml(shipment.mode || "");
  const validUntil = quote?.validUntil
    ? formatUkDateMaybe(quote.validUntil)
    : "";

  const rows = (quote.lineItems || [])
    .map((li) => {
      const label = escapeHtml(li.label);
      const qty = escapeHtml(li.qty);
      const unit = formatCurrency(li.unitPrice, quote.currency);
      const amt = formatCurrency(li.amount, quote.currency);
      return `
        <tr>
          <td style="padding:10px 8px;border-bottom:1px solid #eee;">${label}</td>
          <td style="padding:10px 8px;border-bottom:1px solid #eee;text-align:right;">${qty}</td>
          <td style="padding:10px 8px;border-bottom:1px solid #eee;text-align:right;">${escapeHtml(
            unit,
          )}</td>
          <td style="padding:10px 8px;border-bottom:1px solid #eee;text-align:right;font-weight:700;">${escapeHtml(
            amt,
          )}</td>
        </tr>
      `;
    })
    .join("");

  const notes = quote.notesToCustomer
    ? `<div style="margin-top:12px;color:#334155;font-size:14px;line-height:1.6;">
         <strong>Notes:</strong><br/>${escapeHtml(
           quote.notesToCustomer,
         ).replaceAll("\n", "<br/>")}
       </div>`
    : "";

  const approveText =
    approveInstruction || `I approve the quote – Reference ${refRaw}.`;

  const requestChangesText = `Request changes – Reference ${refRaw}.`;

  return `
  <div style="font-family:Arial,Helvetica,sans-serif;background:${
    BRAND.colours.bg
  };padding:24px;">
    <div style="max-width:720px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid ${
      BRAND.colours.cardBorder
    };">
      ${brandHeaderHtml({ title: "Freight Quote", reference: refRaw })}

      <div style="padding:18px 22px;">
        <p style="margin:0 0 10px 0;font-size:14px;color:${
          BRAND.colours.text
        };">Dear ${shipperName},</p>

        <p style="margin:0 0 14px 0;font-size:14px;color:#334155;line-height:1.7;">
          Thank you for requesting a quote from <strong>${escapeHtml(
            BRAND.name,
          )}</strong>.
          Please find below our quotation for the shipment detailed in your request.
        </p>

        <div style="margin:0 0 14px 0;font-size:13px;color:${
          BRAND.colours.text
        };line-height:1.7;">
          <div><strong>Route:</strong> ${origin} → ${dest}</div>
          ${mode ? `<div><strong>Mode:</strong> ${mode}</div>` : ""}
          ${
            serviceType
              ? `<div><strong>Service:</strong> ${serviceType}</div>`
              : ""
          }
          ${
            validUntil
              ? `<div><strong>Quote valid until:</strong> ${escapeHtml(
                  validUntil,
                )}</div>`
              : ""
          }
        </div>

        <table style="width:100%;border-collapse:collapse;font-size:14px;color:${
          BRAND.colours.text
        };">
          <thead>
            <tr>
              <th style="text-align:left;padding:10px 8px;border-bottom:2px solid ${
                BRAND.colours.cardBorder
              };">Charge</th>
              <th style="text-align:right;padding:10px 8px;border-bottom:2px solid ${
                BRAND.colours.cardBorder
              };">Qty</th>
              <th style="text-align:right;padding:10px 8px;border-bottom:2px solid ${
                BRAND.colours.cardBorder
              };">Unit</th>
              <th style="text-align:right;padding:10px 8px;border-bottom:2px solid ${
                BRAND.colours.cardBorder
              };">Amount</th>
            </tr>
          </thead>
          <tbody>
            ${rows || ""}
          </tbody>
        </table>

        <div style="margin-top:14px;border-top:1px solid ${
          BRAND.colours.cardBorder
        };padding-top:12px;">
          <div style="display:flex;justify-content:flex-end;gap:24px;font-size:14px;color:${
            BRAND.colours.text
          };">
            <div style="text-align:right;">
              <div style="color:${BRAND.colours.muted};">Subtotal</div>
              <div style="font-weight:800;">${escapeHtml(
                formatCurrency(quote.subtotal, quote.currency),
              )}</div>
            </div>
            <div style="text-align:right;">
              <div style="color:${BRAND.colours.muted};">Tax</div>
              <div style="font-weight:800;">${escapeHtml(
                formatCurrency(quote.taxTotal, quote.currency),
              )}</div>
            </div>
            <div style="text-align:right;">
              <div style="color:${BRAND.colours.muted};">Total</div>
              <div style="font-weight:900;font-size:16px;">${escapeHtml(
                formatCurrency(quote.total, quote.currency),
              )}</div>
            </div>
          </div>
        </div>

        ${notes}

        <div style="margin-top:18px;padding:14px;border:1px solid ${
          BRAND.colours.cardBorder
        };border-radius:10px;background:#f9fafb;">
          <div style="font-size:13px;color:${
            BRAND.colours.text
          };font-weight:800;margin-bottom:6px;">
            Next step — approve your quote
          </div>
          <div style="font-size:13px;color:#334155;line-height:1.7;">
            To proceed, reply to this email confirming your approval. For clarity, you may copy/paste:
            <div style="margin:10px 0;padding:10px 12px;background:#fff;border:1px solid ${
              BRAND.colours.cardBorder
            };border-radius:8px;font-family:monospace;">
              ${escapeHtml(approveText)}
            </div>

            If you need adjustments before approving, reply with:
            <div style="margin:10px 0 0 0;padding:10px 12px;background:#fff;border:1px solid ${
              BRAND.colours.cardBorder
            };border-radius:8px;font-family:monospace;">
              ${escapeHtml(requestChangesText)}
            </div>
          </div>
        </div>

        <div style="margin-top:14px;color:#334155;font-size:14px;line-height:1.7;">
          Once approved, our operations team will confirm collection/drop-off arrangements and issue a formal
          <strong>Booking Confirmation</strong> with timelines and required documents.
        </div>

        <div style="margin-top:10px;color:${
          BRAND.colours.muted
        };font-size:12px;line-height:1.6;">
          No payment or documentation is required at this stage. Please wait for our Booking Confirmation.
        </div>

        <div style="margin-top:18px;color:${
          BRAND.colours.muted
        };font-size:12px;line-height:1.6;">
          Kind regards,<br/>
          <strong>${escapeHtml(BRAND.name)} Operations</strong><br/>
          ${escapeHtml(BRAND.tagline)}
        </div>
      </div>
    </div>
  </div>
  `;
}

/**
 * ✅ Booking Confirmation Email builders
 */
function buildBookingConfirmationEmailHtml({ shipment, recipientName }) {
  const refRaw = shipment.referenceNo || "";
  // Greeting goes to the payer (e.g. university procurement), not the UK shipper
  const shipperName = escapeHtml(recipientName || "Customer");
  const origin = escapeHtml(shipment.ports?.originPort || "");
  const dest = escapeHtml(shipment.ports?.destinationPort || "");
  const serviceType = escapeHtml(shipment.serviceType || "");
  const mode = escapeHtml(shipment.mode || "");

  return `
  <div style="font-family:Arial,Helvetica,sans-serif;background:${
    BRAND.colours.bg
  };padding:24px;">
    <div style="max-width:720px;margin:0 auto;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid ${
      BRAND.colours.cardBorder
    };">
      ${brandHeaderHtml({ title: "Booking Confirmed", reference: refRaw })}

      <div style="padding:18px 22px;">
        <p style="margin:0 0 10px 0;font-size:14px;color:${
          BRAND.colours.text
        };">Dear ${shipperName},</p>

        <p style="margin:0 0 14px 0;font-size:14px;color:#334155;line-height:1.7;">
          Thank you for approving our quotation. We are pleased to confirm that your shipment has now been
          <strong>formally booked</strong> with ${escapeHtml(BRAND.name)}.
        </p>

        <div style="margin:0 0 14px 0;font-size:13px;color:${
          BRAND.colours.text
        };line-height:1.7;">
          <div><strong>Booking Reference:</strong> ${escapeHtml(refRaw)}</div>
          <div><strong>Route:</strong> ${origin} → ${dest}</div>
          ${mode ? `<div><strong>Mode:</strong> ${mode}</div>` : ""}
          ${
            serviceType
              ? `<div><strong>Service:</strong> ${serviceType}</div>`
              : ""
          }
        </div>

        <div style="margin-top:14px;padding:14px;border:1px solid ${
          BRAND.colours.cardBorder
        };border-radius:10px;background:#f9fafb;">
          <div style="font-size:13px;color:${
            BRAND.colours.text
          };font-weight:800;margin-bottom:6px;">What happens next</div>
          <div style="font-size:13px;color:#334155;line-height:1.7;">
            Our operations team will now coordinate the next stages of your shipment. We will contact you regarding:
            <ul style="margin:10px 0 0 18px;color:#334155;">
              <li>Collection or drop-off arrangements</li>
              <li>Required shipping documents</li>
              <li>Estimated timelines and key dates</li>
              <li>Payment instructions (where applicable)</li>
            </ul>
            Please do not send documents or payment until requested by our team.
          </div>
        </div>

        <div style="margin-top:16px;color:#334155;font-size:14px;line-height:1.7;">
          If you have any immediate questions, reply to this email and quote your reference above.
        </div>

        <div style="margin-top:18px;color:${
          BRAND.colours.muted
        };font-size:12px;line-height:1.6;">
          Kind regards,<br/>
          <strong>${escapeHtml(BRAND.name)} Operations</strong><br/>
          ${escapeHtml(BRAND.tagline)}
        </div>
      </div>
    </div>
  </div>
  `;
}

function buildBookingConfirmationText({ shipment }) {
  const ref = shipment.referenceNo || "";
  const origin = shipment?.ports?.originPort || "";
  const destination = shipment?.ports?.destinationPort || "";
  const mode = shipment?.mode || "";
  const serviceType = shipment?.serviceType || "";

  return [
    `${BRAND.name} — Booking Confirmed`,
    `Reference: ${ref}`,
    "",
    `Route: ${origin} -> ${destination}`,
    mode ? `Mode: ${mode}` : "",
    serviceType ? `Service: ${serviceType}` : "",
    "",
    "Thank you for approving our quotation.",
    `Your shipment has now been formally booked with ${BRAND.name}.`,
    "",
    "What happens next:",
    "- Collection or drop-off arrangements",
    "- Required shipping documents",
    "- Estimated timelines and key dates",
    "- Payment instructions (where applicable)",
    "",
    "Please do not send documents or payment until requested by our team.",
    "",
    `${BRAND.tagline}`,
  ]
    .filter(Boolean)
    .join("\n");
}

// ---------------- CHARGES HELPERS ----------------

function normalizeCharges(rawCharges) {
  const list = Array.isArray(rawCharges) ? rawCharges : [];

  return list
    .filter((c) => c && String(c.label || "").trim())
    .map((c) => {
      const label = String(c.label || "").trim();
      const amountNum = Number(c.amount);
      const amount = Number.isFinite(amountNum) ? toMoney(amountNum) : 0;

      return {
        label,
        amount,
        currency: String(c.currency || "GBP").trim() || "GBP",
        category: String(c.category || "").trim(),
      };
    });
}

function sumCharges(charges) {
  const list = Array.isArray(charges) ? charges : [];
  return toMoney(list.reduce((sum, c) => sum + (Number(c.amount) || 0), 0));
}

// ---------------- CONTROLLERS ----------------

/**
 * ✅ NEW (PUBLIC): create lead shipment from landing page
 * POST /api/v1/shipments/public-request
 */
async function createPublicLeadShipment(req, res) {
  try {
    const payload = { ...req.body };

    // Force-safe invariants for lead stage
    payload.isDeleted = false;
    payload.channel = "web_portal";
    payload.status = payload.status || "request_received";
    payload.paymentStatus = payload.paymentStatus || "unpaid";

    // Public leads should not set createdBy
    delete payload.customer;
    delete payload.createdBy;

    // Ensure requestor snapshot exists (fallback from shipper)
    const shipperName = String(payload?.shipper?.name || "").trim();
    const shipperEmail = String(payload?.shipper?.email || "").trim();
    const shipperPhone = String(payload?.shipper?.phone || "").trim();

    if (!payload.requestor) payload.requestor = {};
    if (!payload.requestor.name && shipperName) {
      payload.requestor.name = shipperName;
    }
    if (!payload.requestor.email && shipperEmail) {
      payload.requestor.email = shipperEmail;
    }
    if (!payload.requestor.phone && shipperPhone) {
      payload.requestor.phone = shipperPhone;
    }

    // Defensive: mark meta lead stage
    payload.meta = payload.meta || {};
    payload.meta.leadStage = true;
    payload.meta.source = payload.meta.source || "web_quote";

    const requestorName = String(
      payload?.requestor?.name || payload?.shipper?.name || "",
    ).trim();

    const requestorEmail = String(
      payload?.requestor?.email || payload?.shipper?.email || "",
    )
      .trim()
      .toLowerCase();

    const requestorPhone = String(
      payload?.requestor?.phone || payload?.shipper?.phone || "",
    ).trim();

    const requestorAddress = String(
      payload?.shipper?.address || "To be confirmed",
    ).trim();

    const requestorCountry = "United Kingdom";

    console.log("🧪 derived pending-user fields:", {
      requestorName,
      requestorEmail,
      requestorPhone,
      requestorAddress,
      requestorCountry,
    });

    let linkedUser = null;

    if (requestorEmail) {
      const existingUser = await User.findOne({ email: requestorEmail });
      console.log("🧪 existing user lookup:", {
        requestorEmail,
        found: !!existingUser,
        existingUserId: existingUser?._id || null,
        existingUserStatus: existingUser?.status || null,
      });

      if (existingUser) {
        linkedUser = existingUser;
      } else {
        linkedUser = await User.create({
          fullname: requestorName || "Customer",
          email: requestorEmail,
          phone: requestorPhone || "To be confirmed",
          country: requestorCountry,
          address: requestorAddress || "To be confirmed",
          status: "pending",
          welcomeMailSent: false,
        });

        console.log("✅ pending user created from public lead:", {
          userId: linkedUser._id,
          email: linkedUser.email,
          status: linkedUser.status,
        });
      }

      payload.customer = linkedUser._id;
    } else {
      console.log(
        "⚠️ skipped pending-user creation: no requestorEmail derived",
      );
    }

    const shipment = await Shipment.create(payload);

    console.log("🧪 public lead requestor snapshot:", {
      requestor: payload?.requestor,
      shipper: payload?.shipper,
      linkedCustomerId: payload?.customer || null,
    });

    // Auto-create prospect from quote form submission
    try {
      const sectorMap = {
        container: "commercial_vendors",
        roro: "vehicle_exporters",
        air: "secure_print",
        documents: "secure_print",
        parcels: "commercial_vendors",
        pallets: "commercial_vendors",
      };
      const modeRaw = String(
        payload?.mode || payload?.meta?.serviceTab || "",
      ).toLowerCase();
      const sector = sectorMap[modeRaw] || "commercial_vendors";
      const existingProspect = requestorEmail
        ? await Prospect.findOne({ email: requestorEmail })
        : null;
      if (!existingProspect && (requestorName || requestorEmail)) {
        await Prospect.create({
          name: requestorName || requestorEmail || "Quote enquiry",
          email: requestorEmail || "",
          phone: requestorPhone || "",
          company: "",
          sector,
          channel: "email",
          stage: "responded",
          playbookDay: 0,
          nextActionDate: new Date(Date.now() + 24 * 60 * 60 * 1000),
          nextActionNote: `Quote submitted via website — follow up with rate. Shipment ref: ${shipment.referenceNo || "pending"}`,
          notes: [
            {
              text: `Auto-created from quote form. Mode: ${payload?.mode || "unknown"}. Ref: ${shipment.referenceNo || "pending"}.`,
              createdAt: new Date(),
            },
          ],
        });
        console.log(
          "\u2705 prospect auto-created from quote form:",
          requestorEmail,
        );
      } else {
        console.log(
          "\u23ed prospect skipped — already exists or no contact info",
        );
      }
    } catch (prospectErr) {
      console.error(
        "\u26a0\ufe0f prospect auto-create failed (non-fatal):",
        prospectErr.message,
      );
    }

    // Notify admin of new quote request — non-fatal, never blocks the response
    try {
      const adminAlertEmail =
        process.env.ADMIN_ALERT_EMAIL || "cs@ellcworth.com";
      const ref = shipment.referenceNo || shipment._id;
      const modeLabel = String(
        payload?.mode || payload?.meta?.serviceTab || "Not specified",
      );
      const adminUrl = `${process.env.ADMIN_CLIENT_URL || "https://admin.ellcworth.com"}/shipments/${shipment._id}`;

      await dispatchMail({
        to: adminAlertEmail,
        subject: `New Quote Request [${ref}] — Action Required`,
        html: `
          <p>A new quote request has come in via the website.</p>
          <p>
            <strong>Name:</strong> ${requestorName || "Not provided"}<br/>
            <strong>Email:</strong> ${requestorEmail || "Not provided"}<br/>
            <strong>Phone:</strong> ${requestorPhone || "Not provided"}<br/>
            <strong>Service:</strong> ${modeLabel}<br/>
            <strong>Reference:</strong> ${ref}
          </p>
          <p><a href="${adminUrl}">View and action this request in the admin panel</a></p>
        `,
        text: `New quote request via the website.\n\nName: ${requestorName || "Not provided"}\nEmail: ${requestorEmail || "Not provided"}\nPhone: ${requestorPhone || "Not provided"}\nService: ${modeLabel}\nReference: ${ref}\n\nView in admin: ${adminUrl}`,
      });

      console.log("✅ admin notification sent for new lead:", ref);
    } catch (adminMailErr) {
      console.error(
        "⚠️ admin notification failed (non-fatal):",
        adminMailErr.message,
      );
    }

    return res.status(201).json({
      message: "Lead request created successfully.",
      shipment,
    });
  } catch (err) {
    console.error("Error creating public lead shipment:", {
      message: err.message,
      stack: err.stack,
      name: err.name,
    });
    return res.status(500).json({
      message: "Failed to create lead request",
      error: err.message,
    });
  }
}
/** Booking date must be a real date and not in the future (a day's grace for time zones). */
function checkBookedAt(value) {
  if (value === "" || value === null || value === undefined) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "Booking date is not a valid date";
  if (d.getTime() > Date.now() + 24 * 60 * 60 * 1000) return "Booking date can't be in the future";
  if (d.getFullYear() < 2000) return "Booking date looks wrong";
  return "";
}

async function createShipment(req, res) {
  try {
    const payload = { ...req.body };

    payload.isDeleted = false;

    if (!req.query.keepRef) {
      delete payload.referenceNo;
    }

    const userId = requireUserId(req);
    const admin = isAdmin(req);

    if (!admin) {
      if (!userId) {
        return res.status(401).json({ message: "Unauthorized" });
      }
      payload.customer = userId;
    } else if (!payload.customer) {
      // Staff must say who is paying - never file a job under the admin's own account
      return res.status(400).json({ message: "Choose the customer who is paying for this shipment." });
    }

    if (userId) payload.createdBy = userId;

    // Money and staff-only fields have their own admin routes
    delete payload.finance;
    // Staff can set the price we're charging when they create the job
    const startPrice = admin ? Number(payload.priceGBP) : NaN;
    delete payload.priceGBP;
    if (Number.isFinite(startPrice) && startPrice > 0) {
      payload.finance = { priceGBP: Math.round(startPrice * 100) / 100, costs: [], payments: [] };
    }
    if (payload.shipper?.eori) {
      const e = checkEori(payload.shipper.eori);
      if (!e.ok) return res.status(400).json({ message: `Shipper EORI: ${e.message}` });
      payload.shipper.eori = e.value;
    }
    if (!admin) {
      delete payload.bookedAt;
      delete payload.paymentStatus;
    } else if (payload.bookedAt !== undefined) {
      const bad = checkBookedAt(payload.bookedAt);
      if (bad) return res.status(400).json({ message: bad });
      if (payload.bookedAt === "" || payload.bookedAt === null) delete payload.bookedAt;
    }

    const shipment = await Shipment.create(payload);

    return res.status(201).json({
      message: "Shipment created successfully.",
      shipment,
    });
  } catch (err) {
    console.error("Error creating shipment:", err);
    return res.status(500).json({
      message: "Failed to create shipment",
      error: err.message,
    });
  }
}

async function getAllShipments(req, res) {
  try {
    if (!isAdmin(req)) {
      return res.status(403).json({ message: "Forbidden" });
    }

    const filter = buildShipmentFilter(req.query);

    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(
      Math.max(parseInt(req.query.limit, 10) || 200, 1),
      500,
    );
    const skip = (page - 1) * limit;

    const shipments = await Shipment.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate("customer", "fullname email country")
      .lean();

    return res.status(200).json(shipments);
  } catch (err) {
    console.error("Error fetching shipments:", err);
    return res.status(500).json({
      message: "Failed to fetch shipments",
      error: err.message,
    });
  }
}

async function getOneShipment(req, res) {
  try {
    const { id } = req.params;

    const { shipment, error } = await findAccessibleShipmentById(req, id, {
      lean: true,
      populateCustomer: true,
    });

    if (error === "Invalid shipment id")
      return res.status(400).json({ message: error });
    if (error === "Unauthorized")
      return res.status(401).json({ message: error });
    if (error === "Shipment not found")
      return res.status(404).json({ message: error });

    if (isAdmin(req)) {
      const { checkCustomsDocs } = require("../utils/customsDocs");
      return res.status(200).json({ ...shipment, customsDocsCheck: checkCustomsDocs(shipment.customsDocs) });
    }
    return res.status(200).json(stripInternalForCustomer(shipment));
  } catch (err) {
    console.error("Error fetching shipment:", err);
    return res.status(500).json({
      message: "Failed to fetch shipment",
      error: err.message,
    });
  }
}

async function getUserShipment(req, res) {
  try {
    const userId = requireUserId(req);

    if (!userId) {
      return res
        .status(401)
        .json({ message: "User context missing from request." });
    }

    const shipments = await Shipment.find({
      customer: userId,
      isDeleted: false,
    })
      .sort({ createdAt: -1 })
      .limit(100)
      .populate("customer", "fullname email country")
      .lean();

    // Customers never see staff-only notes
    return res.status(200).json(shipments.map(stripInternalForCustomer));
  } catch (err) {
    console.error("Error fetching user's shipments:", err);
    return res.status(500).json({
      message: "Failed to fetch user shipments",
      error: err.message,
    });
  }
}

/**
 * Who receives customer-facing emails (quotes, booking confirmations, status
 * updates): the paying customer - the account the shipment belongs to, e.g.
 * the university - never the shipper (UK producer) or consignee.
 * For an institution with a named contact person (e.g. procurement), the email
 * goes to that person and the account's main email is copied in.
 * Returns { email, cc, name, organisation } - email is "" when there is none.
 */
async function resolvePayerContact(shipment) {
  const none = { email: "", cc: "", name: "Customer", organisation: "" };
  const cust = shipment?.customer;
  if (!cust) return none;

  let user = cust;
  if (typeof cust !== "object" || !cust.email || cust.contactPerson === undefined) {
    const id = cust._id || cust;
    if (!mongoose.isValidObjectId(id)) return none;
    user = await User.findById(id).select("fullname email contactPerson").lean();
    if (!user) return none;
  }

  const account = String(user.email || "").trim();
  const contactEmail = String(user.contactPerson?.email || "").trim();
  const contactName = String(user.contactPerson?.name || "").trim();
  const email = contactEmail || account;
  return {
    email,
    cc: contactEmail && account && contactEmail.toLowerCase() !== account.toLowerCase() ? account : "",
    name: (contactEmail && contactName) || user.fullname || "Customer",
    organisation: user.fullname || "",
  };
}

async function updateShipment(req, res) {
  try {
    const { id } = req.params;

    const { shipment, error } = await findAccessibleShipmentById(req, id, {
      lean: false,
      populateCustomer: false,
    });

    if (error === "Invalid shipment id")
      return res.status(400).json({ message: error });
    if (error === "Unauthorized")
      return res.status(401).json({ message: error });
    if (error === "Shipment not found")
      return res.status(404).json({ message: error });

    const updates = sanitizeUpdatesForRole(req, req.body || {});
    if (updates.bookedAt !== undefined) {
      const bad = checkBookedAt(updates.bookedAt);
      if (bad) return res.status(400).json({ message: bad });
    }
    const prevStatus = shipment.status;
    if (updates.status && updates.status !== prevStatus) {
      const blocked = statusBlockReason(shipment.customsDocs, updates.status);
      if (blocked) return res.status(409).json({ message: blocked, code: "CUSTOMS_DOCS_MISMATCH" });
    }
    Object.assign(shipment, updates);

    await shipment.save();

    // Fire status-change email — non-blocking
    if (updates.status && updates.status !== prevStatus) {
      const STATUS_LABELS = {
        booked: "Booking Confirmed",
        at_origin_yard: "Cargo Received at Origin Yard",
        loaded: "Cargo Loaded",
        sailed: "Vessel Sailed",
        arrived: "Shipment Arrived at Destination",
        cleared: "Customs Cleared",
        delivered: "Shipment Delivered",
        cancelled: "Shipment Cancelled",
      };
      // Air shipments: no vessels or yards
      const AIR_STATUS_LABELS = {
        at_origin_yard: "Cargo Received at Origin Airport",
        loaded: "Cargo Loaded on Aircraft",
        sailed: "Flight Departed",
        arrived: "Shipment Landed at Destination",
      };
      const isAir =
        shipment.serviceType === "air_freight" || /air/i.test(String(shipment.mode || ""));
      const label =
        (isAir && AIR_STATUS_LABELS[updates.status]) || STATUS_LABELS[updates.status];
      const payer = await resolvePayerContact(shipment);
      const toEmail = payer.email;
      const ccEmail = payer.cc;
      if (label && !toEmail) {
        console.warn(`Status email skipped for ${shipment.referenceNo || shipment._id}: customer has no email`);
      }
      if (label && toEmail) {
        const ref = shipment.referenceNo || shipment._id;
        const shipperName = payer.name;
        dispatchMail({
          to: toEmail,
          cc: ccEmail || undefined,
          subject: `Shipment Update — ${label} [${ref}]`,
          html: `
            <p>Dear ${shipperName},</p>
            <p>Your shipment <strong>${ref}</strong> has been updated:</p>
            <p style="font-size:18px;font-weight:bold;">${label}</p>
            <p>Log in to your Ellcworth account to view full tracking details.</p>
            <p>If you have any questions, reply to this email.</p>
            <br/>
            <p>Ellcworth Logistics</p>
          `,
          text: `Dear ${shipperName},

Your shipment ${ref} has been updated: ${label}.

Log in to your Ellcworth account to view full tracking details.

Ellcworth Logistics`,
        }).catch((err) =>
          console.error("Shipment status email failed:", err.message),
        );
      }
    }

    return res.status(200).json({
      message: "Shipment updated successfully.",
      shipment,
    });
  } catch (err) {
    console.error("Error updating shipment:", err);
    return res.status(500).json({
      message: "Failed to update shipment",
      error: err.message,
    });
  }
}

async function updateCharges(req, res) {
  try {
    if (!isAdmin(req)) return res.status(403).json({ message: "Forbidden" });

    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid shipment id" });
    }

    const shipment = await Shipment.findOne({ _id: id, isDeleted: false });
    if (!shipment) {
      return res.status(404).json({ message: "Shipment not found" });
    }

    const incoming = Array.isArray(req.body)
      ? req.body
      : Array.isArray(req.body?.charges)
        ? req.body.charges
        : [];

    const charges = normalizeCharges(incoming);

    shipment.charges = charges;

    shipment.trackingEvents.push({
      status: "update",
      event: `Charges updated (${charges.length} line${
        charges.length === 1 ? "" : "s"
      })`,
      location: "",
      date: new Date(),
      meta: {
        updatedBy: req?.user?.id || null,
        source: "admin_charges_update",
        lineCount: charges.length,
        total: sumCharges(charges),
        currency: charges.find((c) => c?.currency)?.currency || "GBP",
      },
    });

    await shipment.save();

    return res.status(200).json({
      message: "Charges updated successfully.",
      shipment,
    });
  } catch (err) {
    console.error("Error updating charges:", err);
    return res.status(500).json({
      message: "Failed to update charges",
      error: err.message,
    });
  }
}

async function deleteShipment(req, res) {
  try {
    const { id } = req.params;

    const { shipment, error } = await findAccessibleShipmentById(req, id, {
      lean: false,
      populateCustomer: false,
    });

    if (error === "Invalid shipment id")
      return res.status(400).json({ message: error });
    if (error === "Unauthorized")
      return res.status(401).json({ message: error });
    if (error === "Shipment not found")
      return res.status(404).json({ message: error });

    shipment.isDeleted = true;
    await shipment.save();

    return res.status(200).json({
      message: "Shipment deleted successfully (soft delete).",
    });
  } catch (err) {
    console.error("Error deleting shipment:", err);
    return res.status(500).json({
      message: "Failed to delete shipment",
      error: err.message,
    });
  }
}

async function addTrackingEvent(req, res) {
  try {
    const { id } = req.params;
    const { status, event, location, date, meta } = req.body;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid shipment id" });
    }

    const shipment = await Shipment.findOne({ _id: id, isDeleted: false });

    if (!shipment) {
      return res.status(404).json({ message: "Shipment not found" });
    }

    const trackingEvent = {
      status: status || "update",
      event,
      location,
      date: date ? new Date(date) : new Date(),
      meta: meta || {},
    };

    shipment.trackingEvents.push(trackingEvent);

    const allowedStatuses = [
      "pending",
      "booked",
      "at_origin_yard",
      "loaded",
      "sailed",
      "arrived",
      "cleared",
      "delivered",
      "cancelled",
    ];
    if (status && allowedStatuses.includes(status)) {
      shipment.status = status;
    }

    await shipment.save();

    return res.status(200).json({
      message: "Tracking event added successfully.",
      shipment,
    });
  } catch (err) {
    console.error("Error adding tracking event:", err);
    return res.status(500).json({
      message: "Failed to add tracking event",
      error: err.message,
    });
  }
}

async function addDocument(req, res) {
  try {
    const { id } = req.params;
    const { name, fileUrl } = req.body;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid shipment id" });
    }

    const shipment = await Shipment.findOne({ _id: id, isDeleted: false });

    if (!shipment) {
      return res.status(404).json({ message: "Shipment not found" });
    }

    const docEntry = {
      name,
      fileUrl,
      uploadedAt: new Date(),
      uploadedBy: req?.user?.id || undefined,
    };

    shipment.documents.push(docEntry);
    await shipment.save();

    return res.status(200).json({
      message: "Document added to shipment successfully.",
      data: shipment.documents,
    });
  } catch (err) {
    console.error("Error adding document to shipment:", err);
    return res.status(500).json({
      message: "Failed to add document",
      error: err.message,
    });
  }
}

function getCloudinaryResourceType(file) {
  const mime = String(file?.mimetype || "").toLowerCase();

  if (
    mime === "image/jpeg" ||
    mime === "image/png" ||
    mime === "image/webp" ||
    mime === "image/jpg"
  ) {
    return "image";
  }

  return "raw";
}

// Raw files (PDF, Word, Excel) keep their extension in the public id,
// otherwise they download without ".pdf". Images get theirs from Cloudinary.
function buildSafePublicId(originalName = "document", keepExt = false) {
  const ext = path.extname(originalName);
  const base = path.basename(originalName, ext) || "document";
  const safe = (s) => s.replace(/\s+/g, "-").replace(/[^a-zA-Z0-9._-]/g, "");

  return safe(`${Date.now()}-${base}`) + (keepExt ? safe(ext.toLowerCase()) : "");
}

function uploadBufferToCloudinary(fileBuffer, options = {}) {
  return new Promise((resolve, reject) => {
    const uploadStream = cloudinary.uploader.upload_stream(
      {
        folder: "ellcworth/shipment-docs",
        ...options,
      },
      (error, result) => {
        if (error) return reject(error);
        resolve(result);
      },
    );

    Readable.from(fileBuffer).pipe(uploadStream);
  });
}

async function uploadDocument(req, res) {
  try {
    const { id } = req.params;
    const name = String(req.body?.name || "").trim();
    const file = req.file;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid shipment id" });
    }

    if (!file) {
      return res.status(400).json({ message: "No file uploaded." });
    }

    const shipment = await Shipment.findOne({ _id: id, isDeleted: false });

    if (!shipment) {
      return res.status(404).json({ message: "Shipment not found" });
    }

    const docName = name || file.originalname || "Uploaded document";

    // "authenticated": the stored address won't open on its own -
    // View/Download ask the server for a short-lived signed link.
    const uploadedFile = await uploadBufferToCloudinary(file.buffer, {
      public_id: buildSafePublicId(file.originalname || "document", getCloudinaryResourceType(file) === "raw"),
      resource_type: getCloudinaryResourceType(file),
      type: "authenticated",
    });

    const docEntry = {
      name: docName,
      ...privateDocs.fieldsFromUpload(uploadedFile),
      uploadedAt: new Date(),
      uploadedBy: req?.user?.id || undefined,
    };

    shipment.documents.push(docEntry);
    await shipment.save();

    return res.status(200).json({
      message: "Document uploaded to shipment successfully.",
      data: shipment.documents,
      document: docEntry,
    });
  } catch (err) {
    console.error("Error uploading document to shipment:", err);
    return res.status(500).json({
      message: "Failed to upload document",
      error: err.message,
    });
  }
}

/**
 * GET /shipments/:id/documents/link?url=<fileUrl>&download=1
 * Admin, or the customer the shipment belongs to. Private files get a signed
 * link that expires in a few minutes; older public files come back as stored.
 */
async function getDocumentLink(req, res) {
  try {
    const url = String(req.query.url || "").trim();
    if (!url) return res.status(400).json({ message: "Which document?" });

    const { shipment, error } = await findAccessibleShipmentById(req, req.params.id, {
      lean: true,
      populateCustomer: false,
    });
    if (error) {
      const code = error === "Invalid shipment id" ? 400 : error === "Unauthorized" ? 401 : 404;
      return res.status(code).json({ message: error });
    }

    const doc = (shipment.documents || []).find((d) => d.fileUrl === url);
    if (!doc) return res.status(404).json({ message: "Document not found on this shipment" });

    const link = privateDocs.openLink(doc, { download: req.query.download === "1" });
    if (!link.url) return res.status(404).json({ message: "This document has no file yet" });
    return res.status(200).json(link);
  } catch (err) {
    console.error("Document link error:", err);
    return res.status(500).json({ message: "Couldn't open the document" });
  }
}

/** Shipments holding shipment-docs uploads that are still public. */
async function findPublicUploads() {
  const shipments = await Shipment.find({ "documents.fileUrl": /res\.cloudinary\.com\/.+\/shipment-docs\// })
    .select("referenceNo documents customsDocs")
    .lean();
  const found = [];
  for (const s of shipments) {
    (s.documents || []).forEach((d, i) => {
      if (privateDocs.isPublicShipmentUpload(d)) found.push({ shipment: s, index: i, doc: d });
    });
  }
  return found;
}

/** GET /shipments/documents/privacy - how many uploads anyone can still open */
async function getDocumentPrivacy(req, res) {
  try {
    const found = await findPublicUploads();
    return res.status(200).json({
      publicCount: found.length,
      shipments: new Set(found.map((f) => String(f.shipment._id))).size,
    });
  } catch (err) {
    console.error("Document privacy check error:", err);
    return res.status(500).json({ message: "Couldn't check documents" });
  }
}

/**
 * POST /shipments/documents/make-private
 * Moves older public uploads to authenticated, one by one. Safe to run again:
 * anything already private is skipped, and a file that fails stays as it was.
 */
async function makeDocumentsPrivate(req, res) {
  try {
    const found = await findPublicUploads();
    let moved = 0;
    const failed = [];
    for (const { shipment, index, doc } of found) {
      try {
        const fields = await privateDocs.makeUploadPrivate(doc);
        if (!fields) continue;
        const set = {};
        for (const [k, v] of Object.entries(fields)) set[`documents.${index}.${k}`] = v;
        // Customs check points at files by address - keep those in step
        if (shipment.customsDocs?.invoice?.documentUrl === doc.fileUrl) set["customsDocs.invoice.documentUrl"] = fields.fileUrl;
        if (shipment.customsDocs?.packingList?.documentUrl === doc.fileUrl) set["customsDocs.packingList.documentUrl"] = fields.fileUrl;
        await Shipment.updateOne({ _id: shipment._id, [`documents.${index}.fileUrl`]: doc.fileUrl }, { $set: set });
        moved += 1;
      } catch (e) {
        console.error(`Make private failed for ${doc.fileUrl}:`, e?.message || e);
        failed.push({ referenceNo: shipment.referenceNo, name: doc.name, reason: e?.error?.message || e?.message || "error" });
      }
    }
    return res.status(200).json({ moved, failed, remaining: failed.length });
  } catch (err) {
    console.error("Make documents private error:", err);
    return res.status(500).json({ message: "Couldn't update documents" });
  }
}

async function updateStatus(req, res) {
  try {
    const { id } = req.params;
    const { status, event, location } = req.body;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid shipment id" });
    }

    const allowedStatuses = [
      "pending",
      "booked",
      "at_origin_yard",
      "loaded",
      "sailed",
      "arrived",
      "cleared",
      "delivered",
      "cancelled",
    ];

    if (!status || !allowedStatuses.includes(status)) {
      return res.status(400).json({ message: "Invalid or missing status" });
    }

    const shipment = await Shipment.findOne({ _id: id, isDeleted: false });

    if (!shipment) {
      return res.status(404).json({ message: "Shipment not found" });
    }

    if (status !== shipment.status) {
      const blocked = statusBlockReason(shipment.customsDocs, status);
      if (blocked) return res.status(409).json({ message: blocked, code: "CUSTOMS_DOCS_MISMATCH" });
    }

    shipment.status = status;

    if (!shipment.notifications) shipment.notifications = {};
    shipment.notifications[status] = false;

    shipment.trackingEvents.push({
      status,
      event:
        event ||
        `Status updated to "${status.replace(/_/g, " ")}" from admin panel`,
      location: location || "",
      date: new Date(),
      meta: {
        updatedBy: req?.user?.id || null,
        source: "admin_panel_status_update",
      },
    });

    await shipment.save();

    return res.status(200).json({
      message: "Shipment status updated successfully.",
      shipment,
    });
  } catch (err) {
    console.error("Error updating shipment status:", err);
    return res.status(500).json({
      message: "Failed to update shipment status",
      error: err.message,
    });
  }
}

/**
 * ✅ Admin: Save/update quote draft on shipment
 * Route: PATCH /shipments/:id/quote
 *
 * ALSO syncs: shipment.charges[] derived from quote.lineItems
 */
async function saveQuote(req, res) {
  try {
    const { id } = req.params;

    // Admin only (route already enforces), but keep defensive:
    const role = String(req?.user?.role || "").toLowerCase();
    if (role !== "admin") {
      return res.status(403).json({ ok: false, message: "Forbidden" });
    }

    if (!mongoose.isValidObjectId(id)) {
      return res
        .status(400)
        .json({ ok: false, message: "Invalid shipment id" });
    }

    const shipment = await Shipment.findOne({ _id: id, isDeleted: false });
    if (!shipment) {
      return res.status(404).json({ ok: false, message: "Shipment not found" });
    }

    const incoming = req.body?.quote || {};
    const currency =
      String(incoming.currency || shipment?.quote?.currency || "GBP").trim() ||
      "GBP";

    const incomingLineItems = Array.isArray(incoming.lineItems)
      ? incoming.lineItems
      : [];

    // Must have at least one labelled line
    const hasAnyLabel = incomingLineItems.some((li) =>
      String(li?.label || "").trim(),
    );
    if (!hasAnyLabel) {
      return res.status(400).json({
        ok: false,
        message: "Quote must contain at least one line item label.",
      });
    }

    // Totals + cleaned items
    const { clean, subtotal, taxTotal, total } =
      computeQuoteTotals(incomingLineItems);

    // Update quote object
    const prevVersion = toNumber(shipment?.quote?.version, 0);
    shipment.quote = {
      ...(shipment.quote || {}),
      currency,
      validUntil: incoming.validUntil
        ? new Date(incoming.validUntil)
        : shipment?.quote?.validUntil,
      notesToCustomer: String(incoming.notesToCustomer || ""),
      internalNotes: String(incoming.internalNotes || ""),
      lineItems: clean.map((li) => ({
        code: String(li.code || "").trim(),
        label: String(li.label || "").trim(),
        qty: toNumber(li.qty, 1),
        unitPrice: toNumber(li.unitPrice, 0),
        amount: toNumber(
          li.amount,
          toNumber(li.qty, 1) * toNumber(li.unitPrice, 0),
        ),
        taxRate: toNumber(li.taxRate, 0),
      })),
      subtotal,
      // keep both names for compatibility with existing email template (taxTotal) and any older fields (tax)
      taxTotal,
      tax: taxTotal,
      total,
      version: prevVersion + 1,
      // Do NOT set sentAt here; send endpoint handles sentAt
    };

    // ✅ Sync charges[] from quote lineItems (Option A)
    shipment.charges = quoteLineItemsToCharges(
      shipment.quote.lineItems,
      currency,
    );

    // Optional: bump status from request_received -> under_review on first draft save
    if (shipment.status === "request_received") {
      shipment.status = "under_review";
    }

    await shipment.save();

    return res.status(200).json({
      ok: true,
      data: shipment,
      shipment,
    });
  } catch (err) {
    console.error("❌ saveQuote error:", err);
    return res.status(500).json({
      ok: false,
      message: "Failed to save quote draft",
      error: err.message,
    });
  }
}

async function sendQuoteEmail(req, res) {
  try {
    if (!isAdmin(req)) return res.status(403).json({ message: "Forbidden" });

    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid shipment id" });
    }

    const shipment = await Shipment.findOne({ _id: id, isDeleted: false });
    if (!shipment)
      return res.status(404).json({ message: "Shipment not found" });

    if (
      !shipment.quote ||
      !Array.isArray(shipment.quote.lineItems) ||
      shipment.quote.lineItems.length === 0
    ) {
      return res
        .status(400)
        .json({ message: "No saved quote found. Save the quote first." });
    }

    // Recompute totals for safety (using quote-object helper)
    const computed = computeQuoteObjectTotals(shipment.quote);
    shipment.quote.subtotal = computed.subtotal;
    shipment.quote.taxTotal = computed.taxTotal;
    shipment.quote.tax = computed.taxTotal;
    shipment.quote.total = computed.total;

    const payer = await resolvePayerContact(shipment);
    const customerEmail = String(req.body?.toEmail || payer.email || "").trim();
    const ccEmail = req.body?.toEmail ? "" : payer.cc;

    if (!customerEmail) {
      return res.status(400).json({
        message: "No recipient email found (the customer account has no email).",
      });
    }

    const origin = shipment?.ports?.originPort || "";
    const destination = shipment?.ports?.destinationPort || "";
    const validUntil = shipment.quote?.validUntil
      ? new Date(shipment.quote.validUntil).toLocaleDateString("en-GB")
      : "";

    const approveText = `I approve the quote – Reference ${
      shipment.referenceNo || ""
    }.`;
    const requestChangesText = `Request changes – Reference ${
      shipment.referenceNo || ""
    }.`;

    const htmlBody = buildQuoteEmailHtml({
      shipment,
      quote: shipment.quote,
      approveInstruction: approveText,
      recipientName: payer.name,
    });

    const textBody = [
      `${BRAND.name} — Freight Quote`,
      `Reference: ${shipment.referenceNo || ""}`,
      "",
      `Route: ${origin} -> ${destination}`,
      `Total: ${shipment.quote?.currency || "GBP"} ${toMoney(
        shipment.quote?.total || 0,
      ).toFixed(2)}`,
      validUntil ? `Quote valid until: ${validUntil}` : "",
      "",
      "NEXT STEP — approve your quote:",
      `Reply confirming approval. You may copy/paste: "${approveText}"`,
      `If you need changes first, reply with: "${requestChangesText}"`,
      "",
      "No payment or documentation is required at this stage. Please wait for our Booking Confirmation.",
      BRAND.tagline,
    ]
      .filter(Boolean)
      .join("\n");

    const mail = await dispatchMail({
      to: customerEmail,
      cc: ccEmail || undefined,
      subject: `${BRAND.name} — Freight Quote | Ref: ${shipment.referenceNo}`,
      html: htmlBody,
      text: textBody,
    });

    if (mail && String(mail.mode).toLowerCase() === "console") {
      shipment.trackingEvents.push({
        status: "update",
        event: `Quote email simulated (MAIL_TRANSPORT=console) to (${customerEmail})`,
        location: "",
        date: new Date(),
        meta: {
          updatedBy: req?.user?.id || null,
          source: "admin_quote_send",
          toEmail: customerEmail,
          quoteVersion: shipment.quote.version || 1,
          total: shipment.quote.total,
          currency: shipment.quote.currency,
          mailMode: "console",
          messageId: mail.messageId || null,
        },
      });

      await shipment.save();

      return res.status(200).json({
        message:
          "MAIL_TRANSPORT=console: email simulated (not delivered). Quote not marked as sent.",
        mail,
        shipment,
      });
    }

    const msgId = mail?.messageId;
    if (!msgId) {
      return res.status(500).json({
        message:
          "SMTP send did not return a messageId. Quote not marked as sent.",
        mail,
      });
    }

    shipment.quote.sentAt = new Date();
    shipment.status = "quoted";

    shipment.trackingEvents.push({
      status: "update",
      event: `Quote sent to customer (${customerEmail})`,
      location: "",
      date: new Date(),
      meta: {
        updatedBy: req?.user?.id || null,
        source: "admin_quote_send",
        toEmail: customerEmail,
        quoteVersion: shipment.quote.version || 1,
        total: shipment.quote.total,
        currency: shipment.quote.currency,
        mailMode: "smtp",
        messageId: msgId,
        accepted: mail?.accepted,
      },
    });

    await shipment.save();

    return res.status(200).json({
      message: "Quote emailed successfully.",
      mail,
      shipment,
    });
  } catch (err) {
    console.error("Error sending quote email:", err);
    return res.status(500).json({
      message: "Failed to send quote email",
      error: err.message,
    });
  }
}

/**
 * ✅ ADMIN: Send Booking Confirmation email + mark booking_confirmed (truth rules)
 * --------------------------------------------------
 * @route   POST /api/v1/shipments/:id/booking/confirm
 * Optional body: { toEmail } // defaults to the paying customer's email
 *
 * LOCKED RULE:
 * - Only mark booking_confirmed after SMTP confirms send (messageId present).
 * - If MAIL_TRANSPORT=console, simulate but DO NOT change status.
 */
async function sendBookingConfirmationEmail(req, res) {
  try {
    if (!isAdmin(req)) return res.status(403).json({ message: "Forbidden" });

    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid shipment id" });
    }

    const shipment = await Shipment.findOne({ _id: id, isDeleted: false });
    if (!shipment) {
      return res.status(404).json({ message: "Shipment not found" });
    }

    // Require that a quote exists (booking confirmation assumes quote stage happened)
    if (
      !shipment.quote ||
      !Array.isArray(shipment.quote.lineItems) ||
      shipment.quote.lineItems.length === 0
    ) {
      return res.status(400).json({
        message:
          "Cannot confirm booking: no saved quote found on this shipment.",
      });
    }

    // Soft guard on lifecycle (do not hard-refactor status system here)
    const allowedPrior = new Set(["quoted", "customer_approved"]);
    if (shipment.status && !allowedPrior.has(String(shipment.status))) {
      return res.status(400).json({
        message: `Cannot confirm booking from current status "${shipment.status}". Expected quoted or customer_approved.`,
      });
    }

    const payer = await resolvePayerContact(shipment);
    const customerEmail = String(req.body?.toEmail || payer.email || "").trim();
    const ccEmail = req.body?.toEmail ? "" : payer.cc;

    if (!customerEmail) {
      return res.status(400).json({
        message: "No recipient email found (the customer account has no email).",
      });
    }

    const htmlBody = buildBookingConfirmationEmailHtml({ shipment, recipientName: payer.name });
    const textBody = buildBookingConfirmationText({ shipment });

    const mail = await dispatchMail({
      to: customerEmail,
      cc: ccEmail || undefined,
      subject: `${BRAND.name} — Booking Confirmed | Ref: ${shipment.referenceNo}`,
      html: htmlBody,
      text: textBody,
    });

    // Console mode: simulate only
    if (mail && String(mail.mode).toLowerCase() === "console") {
      shipment.trackingEvents.push({
        status: "update",
        event: `Booking confirmation simulated (MAIL_TRANSPORT=console) to (${customerEmail})`,
        location: "",
        date: new Date(),
        meta: {
          updatedBy: req?.user?.id || null,
          source: "admin_booking_confirm_send",
          toEmail: customerEmail,
          mailMode: "console",
          messageId: mail.messageId || null,
        },
      });

      await shipment.save();

      return res.status(200).json({
        message:
          "MAIL_TRANSPORT=console: email simulated (not delivered). Booking not marked as confirmed.",
        mail,
        shipment,
      });
    }

    // SMTP mode: require messageId
    const msgId = mail?.messageId;
    if (!msgId) {
      return res.status(500).json({
        message:
          "SMTP send did not return a messageId. Booking not marked as confirmed.",
        mail,
      });
    }

    // ✅ Now (and only now) mark booking confirmed
    shipment.status = "booking_confirmed";

    shipment.trackingEvents.push({
      status: "update",
      event: `Booking confirmed and emailed to customer (${customerEmail})`,
      location: "",
      date: new Date(),
      meta: {
        updatedBy: req?.user?.id || null,
        source: "admin_booking_confirm_send",
        toEmail: customerEmail,
        mailMode: "smtp",
        messageId: msgId,
        accepted: mail?.accepted,
      },
    });

    await shipment.save();

    return res.status(200).json({
      message: "Booking confirmation emailed successfully.",
      mail,
      shipment,
    });
  } catch (err) {
    console.error("Error sending booking confirmation email:", err);
    return res.status(500).json({
      message: "Failed to send booking confirmation email",
      error: err.message,
    });
  }
}

async function getDashboardStats(req, res) {
  try {
    const baseFilter = { isDeleted: false };

    const start6Months = new Date();
    start6Months.setMonth(start6Months.getMonth() - 5);
    start6Months.setDate(1);
    start6Months.setHours(0, 0, 0, 0);

    const [
      totalShipments,
      groupedByStatus,
      groupedByMode,
      latestShipments,
      last30DaysShipments,
      routesAgg,
      monthlyAgg,
      exportRowsRaw,
    ] = await Promise.all([
      Shipment.countDocuments(baseFilter),

      Shipment.aggregate([
        { $match: baseFilter },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),

      Shipment.aggregate([
        { $match: baseFilter },
        { $group: { _id: "$mode", count: { $sum: 1 } } },
      ]),

      Shipment.find(baseFilter)
        .sort({ createdAt: -1 })
        .limit(5)
        .select(
          "referenceNo status mode ports.originPort ports.destinationPort createdAt",
        )
        .lean(),

      Shipment.find({
        ...baseFilter,
        createdAt: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
      })
        .select("createdAt")
        .lean(),

      Shipment.aggregate([
        { $match: baseFilter },
        {
          $group: {
            _id: {
              origin: "$ports.originPort",
              destination: "$ports.destinationPort",
            },
            count: { $sum: 1 },
          },
        },
        { $sort: { count: -1 } },
        { $limit: 5 },
      ]),

      Shipment.aggregate([
        { $match: { ...baseFilter, createdAt: { $gte: start6Months } } },
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ]),

      Shipment.find(baseFilter)
        .sort({ createdAt: -1 })
        .limit(500)
        .select(
          "referenceNo status mode createdAt ports.originPort ports.destinationPort consignee.name shipper.name charges",
        )
        .lean(),
    ]);

    const byStatus = groupedByStatus.reduce((acc, cur) => {
      acc[cur._id || "unknown"] = cur.count;
      return acc;
    }, {});

    const byMode = groupedByMode.reduce((acc, cur) => {
      acc[cur._id || "unknown"] = cur.count;
      return acc;
    }, {});

    const delivered = byStatus.delivered || 0;
    const cancelled = byStatus.cancelled || 0;
    const pending = (byStatus.pending || 0) + (byStatus.request_received || 0);
    if (byStatus.request_received) {
      byStatus.pending = pending;
      delete byStatus.request_received;
    }

    const active =
      totalShipments - delivered - cancelled - pending >= 0
        ? totalShipments - delivered - cancelled - pending
        : 0;

    const totals = {
      totalShipments,
      active,
      pending,
      delivered,
      cancelled,
      last30DaysCount: last30DaysShipments.length,
    };

    const topRoutes = routesAgg.map((r) => ({
      route: `${r._id.origin} \u2192 ${r._id.destination}`,
      count: r.count,
    }));

    const monthlyBookings = monthlyAgg.map((m) => ({
      month: m._id,
      count: m.count,
    }));

    const rows = exportRowsRaw.map((s) => {
      const chargesArr = Array.isArray(s.charges) ? s.charges : [];
      const amountTotal = chargesArr.reduce(
        (sum, c) => sum + (Number(c.amount) || 0),
        0,
      );
      const currency = chargesArr.find((c) => c?.currency)?.currency || "GBP";

      return {
        referenceNo: s.referenceNo || "",
        status: s.status || "unknown",
        mode: s.mode || "",
        createdAt: s.createdAt || null,
        origin: s?.ports?.originPort || "",
        destination: s?.ports?.destinationPort || "",
        shipperName: s?.shipper?.name || "",
        consigneeName: s?.consignee?.name || "",
        amount: Number(amountTotal.toFixed(2)),
        currency,
      };
    });

    return res.status(200).json({
      data: {
        totals,
        byStatus,
        byMode,
        topRoutes,
        recent: latestShipments,
        statusCounts: byStatus,
        monthlyBookings,
        rows,
      },
    });
  } catch (err) {
    console.error("Error calculating dashboard stats:", err);
    return res.status(500).json({
      message: "Failed to fetch dashboard stats",
      error: err.message,
    });
  }
}

async function respondToQuote(req, res) {
  try {
    const { id } = req.params;
    const decision = String(req.body?.decision || "")
      .trim()
      .toLowerCase();
    const message = String(req.body?.message || "").trim();

    if (!["approved", "requested_changes"].includes(decision)) {
      return res.status(400).json({
        message: 'Invalid decision. Use "approved" or "requested_changes".',
      });
    }

    const { shipment, error } = await findAccessibleShipmentById(req, id, {
      lean: false,
      populateCustomer: true,
    });

    if (error) {
      return res.status(404).json({ message: error });
    }

    if (String(shipment.status || "").toLowerCase() !== "quoted") {
      return res.status(400).json({
        message: `Quote response is only allowed when shipment status is "quoted". Current status is "${shipment.status}".`,
      });
    }

    if (decision === "approved") {
      shipment.status = "customer_approved";

      shipment.trackingEvents.push({
        status: "customer_approved",
        event: "Customer approved quote",
        location: "",
        date: new Date(),
        meta: {
          source: "customer_quote_response",
          decision: "approved",
          actorRole: String(req?.user?.role || "").toLowerCase() || "user",
          actorId: requireUserId(req),
        },
      });
    }

    if (decision === "requested_changes") {
      shipment.status = "customer_requested_changes";

      shipment.trackingEvents.push({
        status: "customer_requested_changes",
        event: "Customer requested quote changes",
        location: "",
        date: new Date(),
        meta: {
          source: "customer_quote_response",
          decision: "requested_changes",
          actorRole: String(req?.user?.role || "").toLowerCase() || "user",
          actorId: requireUserId(req),
          message,
        },
      });
    }

    await shipment.save();

    return res.status(200).json({
      ok: true,
      message:
        decision === "approved"
          ? "Quote approved successfully."
          : "Quote change request submitted successfully.",
      shipment,
    });
  } catch (err) {
    console.error("Error responding to quote:", err);
    return res.status(500).json({
      ok: false,
      message: "Failed to respond to quote",
      error: err.message,
    });
  }
}

// ---------------- REPEAT BOOKINGS (clone) ----------------

const CLONE_CHANNELS = [
  "admin_panel",
  "phone",
  "whatsapp",
  "rebook_link",
  "web_portal",
  "api",
];

/**
 * POST /shipments/:id/clone  (admin)
 * Body (all optional):
 *   shippingDate   ISO date string
 *   channel        one of CLONE_CHANNELS (default "admin_panel")
 *   containerSize  e.g. "20GP", "40HC" — override the previous size
 *   customerNotes  string
 *   internalNotes  string
 */
async function cloneShipment(req, res) {
  try {
    const { id } = req.params;
    const body = req.body || {};

    const source = await Shipment.findOne({
      _id: id,
      isDeleted: { $ne: true },
    }).lean();

    if (!source) {
      return res.status(404).json({ message: "Shipment not found" });
    }

    if (!source.customer) {
      return res.status(400).json({
        message:
          "This shipment has no customer attached. Convert the lead to a customer before cloning.",
      });
    }

    let shippingDate;
    if (body.shippingDate) {
      const d = new Date(body.shippingDate);
      if (Number.isNaN(d.getTime())) {
        return res.status(400).json({ message: "Invalid shippingDate" });
      }
      shippingDate = d;
    }

    const channel = CLONE_CHANNELS.includes(body.channel)
      ? body.channel
      : "admin_panel";

    // Copy cargo, but drop anything unique to the previous physical shipment
    const cargo = JSON.parse(JSON.stringify(source.cargo || {}));
    if (cargo.container) {
      delete cargo.container.containerNo;
      delete cargo.container.sealNo;
      if (typeof body.containerSize === "string" && body.containerSize.trim()) {
        cargo.container.size = body.containerSize.trim();
      }
    } else if (
      typeof body.containerSize === "string" &&
      body.containerSize.trim()
    ) {
      cargo.container = { size: body.containerSize.trim() };
    }
    if (cargo.vehicle) {
      delete cargo.vehicle.vin;
      delete cargo.vehicle.registrationNo;
    }

    const userId = requireUserId(req);

    const payload = {
      // Ownership + provenance
      customer: source.customer,
      createdBy: userId || undefined,
      clonedFrom: source._id,
      channel,
      status: "booked",
      isDeleted: false,

      // Classification
      serviceType: source.serviceType,
      cargoType: source.cargoType,
      services: source.services,
      shipmentType: source.shipmentType,
      serviceLevel: source.serviceLevel,
      mode: source.mode,
      incoterm: source.incoterm,

      // Parties + routing
      shipper: source.shipper,
      consignee: source.consignee,
      notify: source.notify,
      originAddress: source.originAddress,
      destinationAddress: source.destinationAddress,
      ports: source.ports,
      cargo,

      // Ops: keep carrier + box/haulage choice; refs, BL and deadlines start fresh
      ops: source.ops
        ? {
            carrier: source.ops.carrier || "",
            boxOnly: source.ops.boxOnly,
            customerBufferHours: source.ops.customerBufferHours,
            deadlines: [],
          }
        : undefined,

      // New for this booking
      shippingDate,
      customerNotes:
        typeof body.customerNotes === "string" ? body.customerNotes : undefined,
      internalNotes:
        typeof body.internalNotes === "string" ? body.internalNotes : undefined,

      trackingEvents: [
        {
          status: "booked",
          event: `Repeat booking created from ${source.referenceNo}`,
          meta: { clonedFrom: String(source._id), channel },
        },
      ],
      // referenceNo, quote, charges, documents, paymentStatus, vessel, eta,
      // notifications and meta are deliberately NOT copied: they start fresh.
    };

    const shipment = await Shipment.create(payload);

    await createLog(req, {
      type: "shipment",
      action: "Cloned shipment (repeat booking)",
      ref: shipment._id.toString(),
      meta: {
        referenceNo: shipment.referenceNo,
        clonedFrom: String(source._id),
        clonedFromRef: source.referenceNo,
        channel,
      },
    });

    return res.status(201).json({
      message: `Repeat booking ${shipment.referenceNo} created from ${source.referenceNo}.`,
      shipment,
    });
  } catch (err) {
    console.error("Error cloning shipment:", err);
    return res.status(500).json({
      message: "Failed to clone shipment",
      error: err.message,
    });
  }
}

// ---------------- CONTAINER OPS (agent ref, carrier, deadlines) ----------------

const OPS_STRING_FIELDS = ["agentBookingRef", "carrier", "blNumber"];

function parseOptionalDate(val) {
  if (val === null || val === "") return null;
  if (val === undefined) return undefined;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? "invalid" : d;
}

/**
 * PATCH /shipments/:id/ops  (admin)
 * Body: any of { agentBookingRef, carrier, boxOnly, requestedAt, blNumber,
 *                customerBufferHours, deadlines: [{ _id?, type, location, at,
 *                action, customerDueAt?, customerDueManual?, completedAt? }] }
 * Fields you send are replaced; fields you omit are kept.
 * deadlines, if sent, replaces the whole list.
 */
async function updateOps(req, res) {
  try {
    const { id } = req.params;
    const body = req.body || {};

    const shipment = await Shipment.findOne({ _id: id, isDeleted: false });
    if (!shipment) {
      return res.status(404).json({ message: "Shipment not found" });
    }

    const current =
      shipment.ops && typeof shipment.ops.toObject === "function"
        ? shipment.ops.toObject()
        : shipment.ops || {};
    const next = { ...current };

    for (const f of OPS_STRING_FIELDS) {
      if (body[f] !== undefined) next[f] = String(body[f] ?? "").trim();
    }

    if (body.agentId !== undefined) {
      if (body.agentId === null || body.agentId === "") next.agent = undefined;
      else if (!mongoose.isValidObjectId(body.agentId)) return res.status(400).json({ message: "Invalid booking agent" });
      else next.agent = body.agentId;
    }

    if (body.boxOnly !== undefined) {
      next.boxOnly =
        body.boxOnly === null || body.boxOnly === ""
          ? undefined
          : Boolean(body.boxOnly);
    }

    if (body.requestedAt !== undefined) {
      const d = parseOptionalDate(body.requestedAt);
      if (d === "invalid") {
        return res.status(400).json({ message: "Invalid requestedAt" });
      }
      next.requestedAt = d || undefined;
    }

    if (body.customerBufferHours !== undefined) {
      const n = Number(body.customerBufferHours);
      if (!Number.isFinite(n) || n < 0) {
        return res.status(400).json({ message: "Invalid customerBufferHours" });
      }
      next.customerBufferHours = n;
    }

    if (body.deadlines !== undefined) {
      if (!Array.isArray(body.deadlines)) {
        return res.status(400).json({ message: "deadlines must be an array" });
      }
      const cleaned = [];
      for (const [i, dl] of body.deadlines.entries()) {
        const at = parseOptionalDate(dl?.at);
        if (!at || at === "invalid") {
          return res
            .status(400)
            .json({ message: `Deadline ${i + 1}: a valid date/time is required` });
        }
        const completedAt = parseOptionalDate(dl.completedAt);
        const customerDueAt = parseOptionalDate(dl.customerDueAt);
        if (completedAt === "invalid" || customerDueAt === "invalid") {
          return res
            .status(400)
            .json({ message: `Deadline ${i + 1}: invalid date` });
        }
        const item = {
          type: dl.type,
          location: String(dl.location ?? "").trim(),
          at,
          action: String(dl.action ?? "").trim(),
          customerDueManual: Boolean(dl.customerDueManual),
          customerDueAt: dl.customerDueManual ? customerDueAt || undefined : undefined,
          completedAt: completedAt || undefined,
        };
        if (dl._id && mongoose.isValidObjectId(dl._id)) item._id = dl._id;
        cleaned.push(item);
      }
      next.deadlines = cleaned.sort((a, b) => a.at - b.at);
    }

    shipment.ops = next;
    await shipment.save(); // pre-validate fills customerDueAt

    await createLog(req, {
      type: "shipment",
      action: "Updated container ops",
      ref: shipment._id.toString(),
      meta: {
        referenceNo: shipment.referenceNo,
        fields: Object.keys(body),
      },
    });

    return res.status(200).json({
      message: "Booking details updated.",
      shipment,
    });
  } catch (err) {
    if (err?.name === "ValidationError") {
      return res.status(400).json({ message: err.message });
    }
    console.error("Error updating ops:", err);
    return res.status(500).json({
      message: "Failed to update booking details",
      error: err.message,
    });
  }
}

/**
 * PATCH /shipments/:id/checklist  (admin)
 * After-booking checklist for container jobs.
 * Body (one of):
 *   { step, done: true|false, note?, values?: { containerNo, sealNo, ucr, blNumber }, releaseReason? }
 *   { addQuery: "text" }
 *   { answerQuery: { id, answer? } }   { reopenQuery: id }
 * Sending the final B/L while money is owed needs releaseReason (409 otherwise).
 */
async function updateChecklist(req, res) {
  try {
    const body = req.body || {};
    const shipment = await Shipment.findOne({ _id: req.params.id, isDeleted: false }).select("+finance");
    if (!shipment) return res.status(404).json({ message: "Shipment not found" });
    if (shipment.mode !== "Container") return res.status(400).json({ message: "The checklist is for container bookings" });

    const me = req.user?.id ? await User.findById(req.user.id).select("fullname email").lean() : null;
    const by = me?.fullname || me?.email || "admin";
    const now = new Date();
    if (!shipment.ops) shipment.ops = {};
    let action = "";

    if (body.addQuery !== undefined) {
      const text = String(body.addQuery || "").trim();
      if (!text) return res.status(400).json({ message: "What did the agent ask?" });
      shipment.ops.agentQueries.push({ text: text.slice(0, 500), raisedAt: now, by });
      action = "Agent query added";
    } else if (body.answerQuery || body.reopenQuery) {
      const id = String(body.answerQuery?.id || body.reopenQuery || "");
      const q = shipment.ops.agentQueries.id(id);
      if (!q) return res.status(404).json({ message: "Query not found" });
      if (body.answerQuery) {
        q.answeredAt = now;
        q.answer = String(body.answerQuery.answer || "").trim().slice(0, 500);
        q.by = by;
        action = "Agent query answered";
      } else {
        q.answeredAt = undefined;
        action = "Agent query reopened";
      }
    } else {
      const step = containerChecklist.STEPS.find((s) => s.key === body.step);
      if (!step) return res.status(400).json({ message: "Unknown checklist step" });

      // Values the step records, stored where the rest of the system reads them
      const v = body.values || {};
      const clean = (x) => String(x ?? "").trim().slice(0, 60);
      if (v.containerNo !== undefined || v.sealNo !== undefined) {
        if (!shipment.cargo) shipment.cargo = {};
        if (!shipment.cargo.container) shipment.cargo.container = {};
        if (v.containerNo !== undefined) shipment.cargo.container.containerNo = clean(v.containerNo).toUpperCase();
        if (v.sealNo !== undefined) shipment.cargo.container.sealNo = clean(v.sealNo).toUpperCase();
        shipment.markModified("cargo");
      }
      if (v.ucr !== undefined) shipment.ops.ucr = clean(v.ucr);
      if (v.blNumber !== undefined) shipment.ops.blNumber = clean(v.blNumber);

      const done = body.done !== false;
      let note = String(body.note || "").trim().slice(0, 300);

      if (done && step.key === "container_seal") {
        const c = shipment.cargo?.container || {};
        if (!c.containerNo || !c.sealNo) return res.status(400).json({ message: "Enter the container and seal numbers first" });
      }
      if (done && step.key === "ucr_sent" && !shipment.ops.ucr) {
        return res.status(400).json({ message: "Enter the UCR first" });
      }
      if (done && step.key === "bl_released") {
        const { jobMoney } = require("../utils/jobMoney");
        const { outstandingGBP } = jobMoney(shipment.toObject());
        if (outstandingGBP > 0) {
          const why = String(body.releaseReason || "").trim();
          if (!why) {
            return res.status(409).json({
              code: "BALANCE_OUTSTANDING",
              outstandingGBP: Math.round(outstandingGBP * 100) / 100,
              message: `£${outstandingGBP.toLocaleString("en-GB", { maximumFractionDigits: 2 })} is still owed on this job. Release the B/L anyway?`,
            });
          }
          note = `Released with £${outstandingGBP.toLocaleString("en-GB", { maximumFractionDigits: 2 })} outstanding: ${why}`.slice(0, 300);
        }
      }

      const list = (shipment.ops.checklist || []).filter((c) => c.key !== step.key);
      if (done) list.push({ key: step.key, doneAt: now, by, note });
      shipment.ops.checklist = list;
      action = done ? `Checklist: ${step.label}` : `Checklist undone: ${step.label}`;
    }

    shipment.markModified("ops");
    await shipment.save();

    await createLog(req, {
      type: "shipment",
      action,
      ref: shipment._id.toString(),
      meta: { referenceNo: shipment.referenceNo, step: body.step || null },
    });

    const plain = shipment.toObject();
    return res.status(200).json({
      ops: { ...plain.ops },
      container: plain.cargo?.container || {},
      checklist: containerChecklist.checklistState(plain),
    });
  } catch (err) {
    if (err?.name === "ValidationError") return res.status(400).json({ message: err.message });
    console.error("Checklist update error:", err);
    return res.status(500).json({ message: "Couldn't update the checklist" });
  }
}

/**
 * GET /shipments/:id/whatsapp  (admin)
 * Returns { phone, text, url } — url opens WhatsApp with the message ready.
 * Phone: customer's account phone, falling back to the shipper phone.
 */
async function getWhatsAppMessage(req, res) {
  try {
    const { id } = req.params;

    const shipment = await Shipment.findOne({ _id: id, isDeleted: false })
      .populate("customer", "fullname phone accountType")
      .lean();

    if (!shipment) {
      return res.status(404).json({ message: "Shipment not found" });
    }

    const rawPhone = shipment.customer?.phone || shipment.shipper?.phone || "";
    const phone = normaliseWhatsAppPhone(rawPhone);

    const text = buildCustomerWhatsAppText(shipment, {
      customerName: shipment.customer?.fullname || shipment.shipper?.name,
      // Businesses get their full name, individuals their first name
      useFullName: shipment.customer?.accountType !== "Individual",
      signOff: "Ellcworth Express Ltd",
      contactPhone: "07776 234234",
    });

    const encoded = encodeURIComponent(text);
    const url = phone
      ? `https://wa.me/${phone}?text=${encoded}`
      : `https://wa.me/?text=${encoded}`;

    return res.status(200).json({ phone, rawPhone, text, url });
  } catch (err) {
    console.error("Error building WhatsApp message:", err);
    return res.status(500).json({
      message: "Failed to build WhatsApp message",
      error: err.message,
    });
  }
}

// ---------------- OPS DASHBOARD ----------------

/**
 * GET /shipments/ops-dashboard  (admin)
 * What needs attention, the pipeline, the next 7 days and 30-day KPIs.
 */
async function getOpsDashboard(req, res) {
  try {
    const { buildOpsDashboard } = require("../utils/opsDashboard");
    const since = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);

    const shipments = await Shipment.find({
      isDeleted: { $ne: true },
      $or: [
        { status: { $nin: ["delivered", "cancelled"] } },
        { createdAt: { $gte: since } },
        { updatedAt: { $gte: since } },
      ],
    })
      .select(
        "+finance referenceNo status mode serviceType channel createdAt bookedAt updatedAt shippingDate eta ports consignee.address shipper.name quote.sentAt quote.total quote.currency charges ops.deadlines customsDocs trackingEvents.date customer",
      )
      .populate("customer", "fullname taxIds.tin")
      .lean();

    return res.status(200).json(buildOpsDashboard(shipments, new Date()));
  } catch (err) {
    console.error("Ops dashboard error:", err);
    return res.status(500).json({ message: "Failed to build dashboard", error: err.message });
  }
}

/**
 * Director's snapshot: revenue, money owed, volume, quotes, service, customers.
 * @route GET /api/v1/shipments/exec-snapshot (admin)
 */
async function getExecSnapshot(req, res) {
  try {
    const { buildExecSnapshot } = require("../utils/execSnapshot");
    const Setting = require("../models/Setting");
    const yearAgo = new Date(Date.now() - 366 * 24 * 60 * 60 * 1000);
    const recent = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);

    const [shipments, settings] = await Promise.all([
      Shipment.find({
        isDeleted: { $ne: true },
        $or: [
          { status: { $nin: ["delivered", "cancelled"] } },
          { createdAt: { $gte: yearAgo } },
          { bookedAt: { $gte: yearAgo } },
          { updatedAt: { $gte: recent } },
        ],
      })
        .select(
          "+finance referenceNo status mode serviceType createdAt bookedAt updatedAt shippingDate pickup.date eta ports consignee.address shipper.name quote.sentAt quote.total quote.currency charges paymentStatus ops.deadlines customsDocs trackingEvents.date customer",
        )
        .populate("customer", "fullname taxIds.tin")
        .lean(),
      Setting.findOne().select("targets").lean(),
    ]);
    const suppliers = await require("../models/Supplier").find({}).select("name nameKey paymentTerm").lean();

    return res.status(200).json(buildExecSnapshot(shipments, new Date(), settings?.targets || {}, suppliers));
  } catch (err) {
    console.error("Exec snapshot error:", err);
    return res.status(500).json({ message: "Failed to build snapshot", error: err.message });
  }
}

// ---------------- CHANGE CUSTOMER (admin) ----------------

/**
 * PATCH /shipments/:id/customer  (admin)
 * Body: { customerId, reason, confirmPayments? }
 * Moves a job to another customer account. Price, costs, payments and documents
 * stay with the job. If payments are recorded, the admin must confirm they
 * belong to the new customer (409 PAYMENTS_RECORDED until confirmPayments: true).
 */
async function changeShipmentCustomer(req, res) {
  try {
    const { customerId, reason, confirmPayments } = req.body || {};
    const why = String(reason || "").trim().slice(0, 300);
    if (!mongoose.isValidObjectId(customerId)) return res.status(400).json({ message: "Choose the customer to move this shipment to." });
    if (!why) return res.status(400).json({ message: "Say why the shipment is moving (e.g. entered under the wrong account)." });

    const shipment = await Shipment.findOne({ _id: req.params.id, isDeleted: { $ne: true } }).select("+finance");
    if (!shipment) return res.status(404).json({ message: "Shipment not found" });
    if (String(shipment.customer) === String(customerId)) {
      return res.status(400).json({ message: "The shipment already belongs to that customer." });
    }

    const [target, current] = await Promise.all([
      User.findById(customerId).select("fullname email userCategory role isDeleted").lean(),
      shipment.customer ? User.findById(shipment.customer).select("fullname").lean() : null,
    ]);
    if (!target || target.isDeleted) return res.status(404).json({ message: "Customer not found." });
    if (target.userCategory === "staff" || target.role === "Admin") {
      return res.status(400).json({ message: "Shipments belong to customers, not staff accounts." });
    }

    const received = (shipment.finance?.payments || []).reduce((n, p) => n + (Number(p?.amountGBP) || 0), 0);
    if (received > 0 && confirmPayments !== true) {
      return res.status(409).json({
        code: "PAYMENTS_RECORDED",
        receivedGBP: Math.round(received * 100) / 100,
        message: `This job has £${received.toLocaleString("en-GB", { maximumFractionDigits: 2 })} received from ${current?.fullname || "the current customer"}. Make sure the payment really belongs to ${target.fullname} before moving it.`,
      });
    }

    shipment.customerChanges = [
      ...(shipment.customerChanges || []),
      {
        from: shipment.customer || undefined,
        fromName: current?.fullname || "",
        to: target._id,
        toName: target.fullname || "",
        reason: why,
        by: req.user?.id,
        at: new Date(),
      },
    ];
    shipment.customer = target._id;
    await shipment.save();

    const fresh = await Shipment.findById(shipment._id)
      .populate("customer", "fullname email country contactPerson")
      .lean();
    return res.status(200).json({ customer: fresh.customer, customerChanges: fresh.customerChanges || [] });
  } catch (err) {
    console.error("Change customer error:", err);
    return res.status(500).json({ message: "Failed to change customer", error: err.message });
  }
}

// ---------------- QUOTE ESTIMATOR (admin) ----------------

/**
 * GET /shipments/:id/similar  (admin)
 * Past jobs like this one, with what they were charged and cost.
 */
async function getSimilarJobs(req, res) {
  try {
    const { findSimilarJobs } = require("../utils/similarJobs");
    const target = await Shipment.findOne({ _id: req.params.id, isDeleted: { $ne: true } })
      .select("serviceType cargoType mode ports cargo")
      .lean();
    if (!target) return res.status(404).json({ message: "Shipment not found" });

    const air = target.serviceType === "air_freight" || /air|documents/i.test(String(target.mode || ""));
    const candidates = await Shipment.find({
      _id: { $ne: target._id },
      isDeleted: { $ne: true },
      status: { $in: ["pending", "booked", "at_origin_yard", "loaded", "sailed", "arrived", "cleared", "delivered"] },
      ...(air
        ? { $or: [{ serviceType: "air_freight" }, { mode: { $in: ["Air", "Documents"] } }] }
        : { serviceType: { $ne: "air_freight" }, mode: { $nin: ["Air", "Documents"] } }),
    })
      .select("+finance referenceNo serviceType cargoType mode ports cargo quote.total quote.currency charges paymentStatus createdAt bookedAt customer shipper.name")
      .populate("customer", "fullname")
      .sort({ createdAt: -1 })
      .limit(400)
      .lean();

    return res.status(200).json(findSimilarJobs(target, candidates));
  } catch (err) {
    console.error("Similar jobs error:", err);
    return res.status(500).json({ message: "Failed to find similar jobs" });
  }
}

// ---------------- SHIPPERS USED BEFORE (admin) ----------------

/**
 * GET /shipments/shippers?q=  (admin)
 * Distinct shippers from past jobs (e.g. the UK certificate producer), most
 * recent details first, so the booking form can fill them in.
 */
async function listShippers(req, res) {
  try {
    const q = String(req.query.q || "").trim().slice(0, 60);
    const match = { isDeleted: { $ne: true }, "shipper.name": { $exists: true, $ne: "" } };
    if (q) match["shipper.name"] = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" };

    const rows = await Shipment.aggregate([
      { $match: match },
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: { $toLower: { $trim: { input: "$shipper.name" } } },
          name: { $first: "$shipper.name" },
          email: { $first: "$shipper.email" },
          phone: { $first: "$shipper.phone" },
          address: { $first: "$shipper.address" },
          eori: { $max: "$shipper.eori" },
          pickupAddress: { $max: "$pickup.address" },
          jobs: { $sum: 1 },
          lastUsed: { $first: "$createdAt" },
        },
      },
      { $sort: { lastUsed: -1 } },
      { $limit: 30 },
    ]);

    return res.status(200).json(
      rows.map(({ _id, ...r }) => ({
        ...r,
        address: r.address === "Address to be confirmed" ? "" : r.address || "",
      })),
    );
  } catch (err) {
    console.error("List shippers error:", err);
    return res.status(500).json({ message: "Failed to load shippers" });
  }
}

// ---------------- CUSTOMS DOCUMENTS (admin) ----------------

const INVOICE_FIELDS = {
  text: ["number", "currency", "incoterm", "incotermPlace", "commodityCode", "description", "originCountry", "exporterEori", "dimensions", "documentUrl"],
  number: ["valueAmount", "packageCount", "grossWeightKg", "netWeightKg"],
  date: ["date"],
};
const PACKING_FIELDS = {
  text: ["number", "invoiceRef", "dimensions", "contents", "documentUrl"],
  number: ["packageCount", "grossWeightKg", "netWeightKg"],
  date: ["date"],
};

/** Clean one document's fields; returns { value } or { error }. */
function cleanDocFields(input, spec, label) {
  const out = {};
  const src = input && typeof input === "object" ? input : {};
  for (const k of spec.text) {
    if (src[k] !== undefined) out[k] = String(src[k] ?? "").trim().slice(0, 300);
  }
  for (const k of spec.number) {
    if (src[k] === undefined) continue;
    if (src[k] === "" || src[k] === null) {
      out[k] = undefined;
      continue;
    }
    const n = Number(src[k]);
    if (!Number.isFinite(n) || n < 0) return { error: `${label}: ${k} must be a positive number` };
    out[k] = n;
  }
  for (const k of spec.date) {
    if (src[k] === undefined) continue;
    const d = parseOptionalDate(src[k]);
    if (d === "invalid") return { error: `${label}: invalid date` };
    out[k] = d || undefined;
  }
  return { value: out };
}

/**
 * PUT /shipments/:id/customs-docs  (admin)
 * Body: { invoice?, packingList?, accept?: { note } }
 * Any edit clears an earlier "accepted" decision unless accept is sent again.
 */
async function updateCustomsDocs(req, res) {
  try {
    const { checkCustomsDocs, INCOTERMS } = require("../utils/customsDocs");
    const body = req.body || {};
    const shipment = await Shipment.findOne({ _id: req.params.id, isDeleted: { $ne: true } });
    if (!shipment) return res.status(404).json({ message: "Shipment not found" });

    const current =
      shipment.customsDocs && typeof shipment.customsDocs.toObject === "function"
        ? shipment.customsDocs.toObject()
        : shipment.customsDocs || {};
    const next = { invoice: { ...(current.invoice || {}) }, packingList: { ...(current.packingList || {}) }, review: {} };

    if (body.invoice !== undefined) {
      const r = cleanDocFields(body.invoice, INVOICE_FIELDS, "Invoice");
      if (r.error) return res.status(400).json({ message: r.error });
      if (r.value.incoterm !== undefined) {
        r.value.incoterm = r.value.incoterm.toUpperCase();
        if (r.value.incoterm && !INCOTERMS.includes(r.value.incoterm)) {
          return res.status(400).json({ message: `Unknown Incoterm "${r.value.incoterm}"` });
        }
      }
      if (r.value.currency !== undefined) r.value.currency = (r.value.currency || "GBP").toUpperCase().slice(0, 3);
      if (r.value.exporterEori !== undefined) r.value.exporterEori = r.value.exporterEori.toUpperCase().replace(/\s+/g, "");
      Object.assign(next.invoice, r.value);
    }
    if (body.packingList !== undefined) {
      const r = cleanDocFields(body.packingList, PACKING_FIELDS, "Packing list");
      if (r.error) return res.status(400).json({ message: r.error });
      Object.assign(next.packingList, r.value);
    }

    // Accepting differences is a deliberate act on the current figures
    if (body.accept && typeof body.accept === "object") {
      const note = String(body.accept.note || "").trim().slice(0, 500);
      if (!note) return res.status(400).json({ message: "Say why the differences are acceptable." });
      next.review = { acceptedAt: new Date(), acceptedBy: req.user?.id, note };
    }

    next.updatedAt = new Date();
    shipment.customsDocs = next;
    await shipment.save();

    const saved = shipment.toObject().customsDocs;
    return res.status(200).json({ customsDocs: saved, check: checkCustomsDocs(saved) });
  } catch (err) {
    console.error("Update customs docs error:", err);
    return res.status(500).json({ message: "Failed to save customs documents", error: err.message });
  }
}

// ---------------- JOB MONEY + REPORTS (admin) ----------------

function optionalMoney(v) {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : "invalid";
}

/**
 * GET /shipments/:id/finance  (admin)
 * Price, supplier costs, customer payments and the worked-out totals.
 */
async function getFinance(req, res) {
  try {
    const { jobMoney, COST_CATEGORIES, PAYMENT_METHODS } = require("../utils/jobMoney");
    const shipment = await Shipment.findOne({ _id: req.params.id, isDeleted: { $ne: true } })
      .select("+finance quote.total quote.currency charges paymentStatus referenceNo")
      .lean();
    if (!shipment) return res.status(404).json({ message: "Shipment not found" });
    return res.status(200).json({
      finance: shipment.finance || { costs: [], payments: [], notes: "" },
      money: jobMoney(shipment),
      paymentStatus: shipment.paymentStatus,
      quoteTotalGBP:
        String(shipment.quote?.currency || "GBP").toUpperCase() === "GBP" ? Number(shipment.quote?.total) || 0 : 0,
      costCategories: COST_CATEGORIES,
      paymentMethods: PAYMENT_METHODS,
    });
  } catch (err) {
    console.error("Get finance error:", err);
    return res.status(500).json({ message: "Failed to load job money" });
  }
}

/**
 * PUT /shipments/:id/finance  (admin)
 * Body: { priceGBP?, notes?, costs?: [...], payments?: [...] }
 * Lists you send replace the stored list. Payment status follows the payments.
 */
async function updateFinance(req, res) {
  try {
    const { jobMoney, derivedPaymentStatus, COST_CATEGORY_VALUES, PAYMENT_METHODS } = require("../utils/jobMoney");
    const body = req.body || {};
    const shipment = await Shipment.findOne({ _id: req.params.id, isDeleted: { $ne: true } }).select("+finance");
    if (!shipment) return res.status(404).json({ message: "Shipment not found" });

    const current = shipment.finance && typeof shipment.finance.toObject === "function" ? shipment.finance.toObject() : shipment.finance || {};
    const next = { costs: current.costs || [], payments: current.payments || [], notes: current.notes || "", priceGBP: current.priceGBP };

    if (body.priceGBP !== undefined) {
      const p = optionalMoney(body.priceGBP);
      if (p === "invalid") return res.status(400).json({ message: "Price must be a positive number" });
      next.priceGBP = p;
    }
    if (body.notes !== undefined) next.notes = String(body.notes || "").trim().slice(0, 2000);

    if (body.costs !== undefined) {
      if (!Array.isArray(body.costs)) return res.status(400).json({ message: "costs must be a list" });
      const costs = [];
      for (const [i, c] of body.costs.entries()) {
        const n = i + 1;
        const quotedGBP = optionalMoney(c?.quotedGBP);
        const amountGBP = optionalMoney(c?.amountGBP);
        const foreignAmount = optionalMoney(c?.foreignAmount);
        const fxRate = optionalMoney(c?.fxRate);
        if ([quotedGBP, amountGBP, foreignAmount, fxRate].includes("invalid")) {
          return res.status(400).json({ message: `Cost ${n}: amounts must be positive numbers` });
        }
        if (!(quotedGBP > 0) && !(amountGBP > 0)) {
          return res.status(400).json({ message: `Cost ${n}: enter the quoted or actual amount in £` });
        }
        const paidAt = parseOptionalDate(c?.paidAt);
        if (paidAt === "invalid") return res.status(400).json({ message: `Cost ${n}: invalid paid date` });
        const category = COST_CATEGORY_VALUES.includes(c?.category) ? c.category : "other";
        const item = {
          category,
          supplier: String(c?.supplier || "").trim().slice(0, 200),
          description: String(c?.description || "").trim().slice(0, 300),
          quotedGBP,
          amountGBP,
          foreignCurrency: String(c?.foreignCurrency || "").trim().toUpperCase().slice(0, 3),
          foreignAmount,
          fxRate,
          invoiceRef: String(c?.invoiceRef || "").trim().slice(0, 100),
          paidAt: paidAt || undefined,
        };
        if (c?._id && mongoose.isValidObjectId(c._id)) item._id = c._id;
        if (c?.supplierId && mongoose.isValidObjectId(c.supplierId)) item.supplierId = c.supplierId;
        costs.push(item);
      }
      next.costs = costs;
    }

    if (body.payments !== undefined) {
      if (!Array.isArray(body.payments)) return res.status(400).json({ message: "payments must be a list" });
      const payments = [];
      for (const [i, p] of body.payments.entries()) {
        const n = i + 1;
        const amountGBP = optionalMoney(p?.amountGBP);
        if (amountGBP === "invalid" || !(amountGBP > 0)) {
          return res.status(400).json({ message: `Payment ${n}: enter an amount in £` });
        }
        const receivedAt = parseOptionalDate(p?.receivedAt);
        if (!receivedAt || receivedAt === "invalid") {
          return res.status(400).json({ message: `Payment ${n}: enter the date received` });
        }
        const item = {
          amountGBP,
          receivedAt,
          method: PAYMENT_METHODS.includes(p?.method) ? p.method : "bank_transfer",
          reference: String(p?.reference || "").trim().slice(0, 100),
        };
        if (p?._id && mongoose.isValidObjectId(p._id)) item._id = p._id;
        payments.push(item);
      }
      next.payments = payments;
    }

    shipment.finance = next;
    const derived = derivedPaymentStatus(shipment.toObject());
    if (derived) shipment.paymentStatus = derived;
    else if (body.payments !== undefined && !next.payments.length && shipment.paymentStatus !== "on_account") {
      shipment.paymentStatus = "unpaid";
    }
    await shipment.save();

    const saved = shipment.toObject();
    return res.status(200).json({ finance: saved.finance, money: jobMoney(saved), paymentStatus: saved.paymentStatus });
  } catch (err) {
    console.error("Update finance error:", err);
    return res.status(500).json({ message: "Failed to save job money", error: err.message });
  }
}

async function loadReport(req) {
  const { buildShipmentReport, parseReportRange } = require("../utils/shipmentReport");
  const range = parseReportRange(req.query);
  if (range.error) return { error: range.error };

  const filter = { isDeleted: { $ne: true } };
  let customerName = "";
  if (req.query.customer) {
    if (!mongoose.isValidObjectId(req.query.customer)) return { error: "Invalid customer" };
    filter.customer = req.query.customer;
    const u = await User.findById(req.query.customer).select("fullname").lean();
    customerName = u?.fullname || "";
  }
  // Jobs booked in range, plus anything with money moving in range
  filter.$or = [
    { createdAt: { $gte: range.from, $lt: range.to } },
    { bookedAt: { $gte: range.from, $lt: range.to } },
    { "finance.payments.receivedAt": { $gte: range.from, $lt: range.to } },
    { "finance.costs.paidAt": { $gte: range.from, $lt: range.to } },
  ];

  const shipments = await Shipment.find(filter)
    .select(
      "+finance referenceNo status mode serviceType createdAt bookedAt shipper.name ports cargo.container.size cargo.packages cargo.weight quote.total quote.currency charges paymentStatus customer isDeleted",
    )
    .populate("customer", "fullname")
    .lean();

  return { report: buildShipmentReport(shipments, range), customerName };
}

/** GET /shipments/report?month=YYYY-MM | ?from=YYYY-MM-DD&to=YYYY-MM-DD [&customer=id]  (admin) */
async function getShipmentReport(req, res) {
  try {
    const { report, customerName, error } = await loadReport(req);
    if (error) return res.status(400).json({ message: error });
    return res.status(200).json({ ...report, customerName });
  } catch (err) {
    console.error("Shipment report error:", err);
    return res.status(500).json({ message: "Failed to build report" });
  }
}

/** GET /shipments/report/pdf  (same query as above)  (admin) */
async function getShipmentReportPdf(req, res) {
  try {
    const { report, customerName, error } = await loadReport(req);
    if (error) return res.status(400).json({ message: error });
    const Setting = require("../models/Setting");
    const { generateShipmentReportPdf, periodLabel } = require("../utils/generateShipmentReportPdf");
    const settings = (await Setting.findOne().lean()) || {};
    const pdf = await generateShipmentReportPdf(report, settings, { customerName });
    const name = `ELX-Report-${periodLabel(report)}${customerName ? `-${customerName}` : ""}`
      .replace(/[^A-Za-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${name}.pdf"`,
      "Content-Length": pdf.length,
    });
    return res.end(pdf);
  } catch (err) {
    console.error("Shipment report PDF error:", err);
    return res.status(500).json({ message: "Failed to create report PDF" });
  }
}

module.exports = {
  createShipment,
  getAllShipments,
  getOneShipment,
  getUserShipment,
  updateShipment,
  updateCharges,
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

  // ✅ Quote
  saveQuote,
  sendQuoteEmail,
  respondToQuote,

  // ✅ Booking confirmation
  sendBookingConfirmationEmail,

  // ✅ NEW (PUBLIC)
  createPublicLeadShipment,

  // ✅ Repeat bookings
  cloneShipment,

  // ✅ Container ops + WhatsApp
  updateOps,
  getWhatsAppMessage,
};
