// Backend/utils/supplierDue.js
// Which supplier costs must be paid now, based on how far the shipment has got.
// Suppliers are paid before a milestone, not on credit terms:
//   airfreight  - before they act (pickup / airlift)
//   booking agent (sea) - before the final Bill of Lading is released (once sailed)
//   customs/clearing agent - before the goods are released (once arrived)
// Pure functions.

const { costLineGBP } = require("./jobMoney");

const DAY = 24 * 60 * 60 * 1000;
const BOOKED = ["booked", "at_origin_yard", "loaded", "sailed", "arrived", "cleared", "delivered"];
const SAILED = ["sailed", "arrived", "cleared", "delivered"];
const ARRIVED = ["arrived", "cleared", "delivered"];

const TERM_TEXT = {
  before_action: "needed before they act",
  before_bl_release: "needed to release the final Bill of Lading",
  before_goods_release: "needed to release the goods",
};

const isAir = (s) => s?.serviceType === "air_freight" || /air|documents/i.test(String(s?.mode || ""));
const keyFor = (name) => String(name || "").trim().toLowerCase().replace(/\s+/g, " ");

/** Payment term for a cost line: the linked/named supplier's, else from the cost type. */
function termFor(cost, shipment, suppliers) {
  const sup =
    (cost?.supplierId && suppliers.byId.get(String(cost.supplierId))) ||
    (cost?.supplier && suppliers.byKey.get(keyFor(cost.supplier))) ||
    null;
  if (sup?.paymentTerm) return { term: sup.paymentTerm, supplier: sup };
  const air = isAir(shipment);
  switch (cost?.category) {
    case "pickup":
      return { term: "before_action", supplier: null };
    case "freight":
      return { term: air ? "before_action" : "before_bl_release", supplier: null };
    case "origin_charges":
      return { term: air ? "before_action" : "before_bl_release", supplier: null };
    case "customs":
    case "delivery":
      return { term: "before_goods_release", supplier: null };
    default:
      return { term: "none", supplier: null };
  }
}

/** Has the job reached the point where this term says "pay now"? */
function isDue(term, s, now) {
  const t = now.getTime();
  if (term === "before_action") {
    if (!BOOKED.includes(s.status)) return false;
    const when = new Date(s.pickup?.date || s.shippingDate || 0).getTime();
    return !when || when - t <= 2 * DAY; // no date known, or within 2 days / passed
  }
  if (term === "before_bl_release") return SAILED.includes(s.status);
  if (term === "before_goods_release") return ARRIVED.includes(s.status);
  return false;
}

function buildSupplierMaps(list = []) {
  const byId = new Map();
  const byKey = new Map();
  for (const s of list) {
    byId.set(String(s._id), s);
    byKey.set(s.nameKey || keyFor(s.name), s);
  }
  return { byId, byKey };
}

/**
 * Unpaid supplier costs that are due now.
 * @returns {{ shipment, cost, supplierName, amountGBP, term, reason }[]}
 */
function supplierPaymentsDue(shipments, supplierList = [], now = new Date()) {
  const suppliers = buildSupplierMaps(supplierList);
  const out = [];
  for (const s of shipments) {
    if (s.isDeleted || s.status === "cancelled") continue;
    for (const c of s.finance?.costs || []) {
      if (!c || c.paidAt) continue;
      const amount = costLineGBP(c);
      if (!(amount > 0)) continue;
      const { term, supplier } = termFor(c, s, suppliers);
      if (!isDue(term, s, now)) continue;
      out.push({
        shipment: s,
        cost: c,
        supplierName: supplier?.name || c.supplier || "Supplier",
        supplierPhone: supplier?.phone || "",
        amountGBP: amount,
        term,
        reason: TERM_TEXT[term] || "",
      });
    }
  }
  return out;
}

module.exports = { supplierPaymentsDue, termFor, isDue, buildSupplierMaps, TERM_TEXT };
