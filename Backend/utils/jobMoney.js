// Backend/utils/jobMoney.js
// One place that answers "what is this job worth to us?" for any shipment.
//   price    = what we charge the customer (GBP)
//   costs    = what suppliers charge us (airline, pickup, Ghana customs, delivery...)
//   received = what the customer has paid us
// Pure functions, no DB access.

const COST_CATEGORIES = [
  { value: "pickup", label: "Pickup / collection" },
  { value: "freight", label: "Freight (air or sea)" },
  { value: "origin_charges", label: "UK charges & docs" },
  { value: "customs", label: "Destination customs & duty" },
  { value: "delivery", label: "Local delivery" },
  { value: "agent_fees", label: "Agent fees" },
  { value: "other", label: "Other" },
];
const COST_CATEGORY_VALUES = COST_CATEGORIES.map((c) => c.value);

const PAYMENT_METHODS = ["bank_transfer", "card", "cash", "mobile_money", "cheque", "other"];

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const round2 = (n) => Math.round(n * 100) / 100;

/** What we charge, in GBP: explicit price, else the quote total, else GBP charges. */
function priceGBP(s) {
  const explicit = num(s?.finance?.priceGBP);
  if (explicit > 0) return explicit;
  const q = s?.quote || {};
  if (String(q.currency || "GBP").toUpperCase() === "GBP" && num(q.total) > 0) return num(q.total);
  return (s?.charges || [])
    .filter((c) => String(c?.currency || "GBP").toUpperCase() === "GBP")
    .reduce((sum, c) => sum + num(c.amount), 0);
}

/** A cost line's GBP figure: the actual amount if entered, else the supplier's quote. */
const costLineGBP = (c) => (num(c?.amountGBP) > 0 ? num(c.amountGBP) : num(c?.quotedGBP));

/**
 * Full money picture for one shipment.
 * hasCosts: at least one cost line recorded (margin is only meaningful then).
 */
function jobMoney(s) {
  const fin = s?.finance || {};
  const costs = Array.isArray(fin.costs) ? fin.costs : [];
  const payments = Array.isArray(fin.payments) ? fin.payments : [];

  const price = priceGBP(s);
  const costTotal = costs.reduce((sum, c) => sum + costLineGBP(c), 0);
  const costPaid = costs.filter((c) => c?.paidAt).reduce((sum, c) => sum + costLineGBP(c), 0);
  const received = payments.reduce((sum, p) => sum + num(p?.amountGBP), 0);

  // Without payment records, fall back to the manual payment status
  let outstanding;
  if (payments.length) outstanding = Math.max(0, price - received);
  else outstanding = s?.paymentStatus === "paid" ? 0 : price;

  const hasCosts = costs.length > 0;
  const margin = price - costTotal;

  return {
    priceGBP: round2(price),
    costGBP: round2(costTotal),
    costPaidGBP: round2(costPaid),
    costUnpaidGBP: round2(costTotal - costPaid),
    receivedGBP: round2(received),
    outstandingGBP: round2(outstanding),
    hasCosts,
    marginGBP: hasCosts ? round2(margin) : null,
    marginPct: hasCosts && price > 0 ? Math.round((margin / price) * 1000) / 10 : null,
    // Cash we have put in ahead of the customer paying us
    outAheadGBP: round2(Math.max(0, costPaid - (payments.length ? received : s?.paymentStatus === "paid" ? price : 0))),
    costsByCategory: COST_CATEGORY_VALUES.reduce((acc, k) => {
      const v = costs.filter((c) => c?.category === k).reduce((sum, c) => sum + costLineGBP(c), 0);
      if (v) acc[k] = round2(v);
      return acc;
    }, {}),
  };
}

/** Payment status implied by recorded payments (null = leave as it is). */
function derivedPaymentStatus(s) {
  const payments = s?.finance?.payments || [];
  if (!payments.length) return null;
  const price = priceGBP(s);
  const received = payments.reduce((sum, p) => sum + num(p?.amountGBP), 0);
  if (price > 0 && received >= price - 0.005) return "paid";
  if (received > 0) return "part_paid";
  return null;
}

/** The date a job counts as booked: the admin-set booking date, else when it was entered. */
const bookedDate = (s) => s?.bookedAt || s?.createdAt;

module.exports = {
  bookedDate,
  COST_CATEGORIES,
  COST_CATEGORY_VALUES,
  PAYMENT_METHODS,
  priceGBP,
  costLineGBP,
  jobMoney,
  derivedPaymentStatus,
};
