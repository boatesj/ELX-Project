// Backend/utils/execSnapshot.js
// The director's view: one answer to "are we on track this month, and if not, where?"
// Pure function (no DB access) so it can be tested on its own.

const { buildOpsDashboard } = require("./opsDashboard");
const { priceGBP, jobMoney, bookedDate } = require("./jobMoney");
const { supplierPaymentsDue } = require("./supplierDue");

const DAY = 24 * 60 * 60 * 1000;

const BOOKED_OR_LATER = ["pending", "booked", "at_origin_yard", "loaded", "sailed", "arrived", "cleared", "delivered"];
const CLOSED = ["delivered", "cancelled"];
const MOVED = ["loaded", "sailed", "arrived", "cleared", "delivered"]; // cargo has left: we should be paid
const ACTION_DEADLINES = ["si_cutoff", "vgm_cutoff", "fcl_cutoff"];

const KIND_LABELS = {
  cutoff_overdue: "Missed cut-offs",
  cutoff_soon: "Cut-offs within 48h",
  customer_due: "Customers to chase",
  quote_waiting: "Quotes waiting",
  quote_followup: "Quotes to follow up",
  eta_passed: "Past ETA",
  docs_mismatch: "Invoice ≠ packing list",
  missing_tin: "Missing Ghana TIN",
  missing_date: "Air bookings without a date",
  missing_deadlines: "Bookings without cut-offs",
  stalled: "No update for 7 days",
};

const DEFAULT_TARGETS = { monthlyRevenueGBP: 0, quoteTurnaroundHours: 24, conversionPct: 30 };

const isAir = (s) => s.serviceType === "air_freight" || /air/i.test(String(s.mode || ""));
const ts = (d) => (d ? new Date(d).getTime() : NaN);

/** Value of a job in GBP: the job price, else the quote total, else GBP charges. */
const valueGBP = priceGBP;

const monthStart = (y, m) => new Date(y, m, 1).getTime();

/**
 * @param {object[]} shipments lean docs (customer populated with { fullname, taxIds })
 * @param {Date} now
 * @param {object} targets { monthlyRevenueGBP, quoteTurnaroundHours, conversionPct }
 */
function buildExecSnapshot(shipments, now = new Date(), targets = {}, suppliers = []) {
  const t = now.getTime();
  const tg = { ...DEFAULT_TARGETS, ...Object.fromEntries(Object.entries(targets || {}).filter(([, v]) => Number.isFinite(Number(v)))) };
  for (const k of Object.keys(tg)) tg[k] = Number(tg[k]);

  const live = shipments.filter((s) => !s.isDeleted);
  const ops = buildOpsDashboard(live, now);
  const won = live.filter((s) => BOOKED_OR_LATER.includes(s.status));

  // ---- Health: exceptions as counts by type ----
  const rank = { critical: 0, high: 1, medium: 2, low: 3 };
  const byKindMap = new Map();
  for (const a of ops.attention) {
    const row = byKindMap.get(a.kind) || { kind: a.kind, label: KIND_LABELS[a.kind] || a.kind, count: 0, severity: a.severity };
    row.count += 1;
    if (rank[a.severity] < rank[row.severity]) row.severity = a.severity;
    byKindMap.set(a.kind, row);
  }
  const byKind = [...byKindMap.values()].sort((a, b) => rank[a.severity] - rank[b.severity] || b.count - a.count);
  const sevCount = (sev) => ops.attention.filter((a) => a.severity === sev).length;
  const critical = sevCount("critical");
  const high = sevCount("high");

  // ---- Revenue: this month so far vs target and vs last month at the same point ----
  const y = now.getFullYear();
  const m = now.getMonth();
  const thisStart = monthStart(y, m);
  const nextStart = monthStart(y, m + 1);
  const lastStart = monthStart(y, m - 1);
  const daysInMonth = Math.round((nextStart - thisStart) / DAY);
  const dayOfMonth = now.getDate();
  const lastMonthDays = Math.round((thisStart - lastStart) / DAY);
  const lastSamePoint = lastStart + Math.min(dayOfMonth, lastMonthDays) * DAY;

  const sumBetween = (from, to) =>
    won.filter((s) => ts(bookedDate(s)) >= from && ts(bookedDate(s)) < to).reduce((sum, s) => sum + valueGBP(s), 0);
  const countBetween = (from, to) => won.filter((s) => ts(bookedDate(s)) >= from && ts(bookedDate(s)) < to).length;

  const mtd = sumBetween(thisStart, t + 1);
  const lastMonthToDate = sumBetween(lastStart, lastSamePoint);
  const lastMonthTotal = sumBetween(lastStart, thisStart);
  const projected = dayOfMonth > 0 ? (mtd / dayOfMonth) * daysInMonth : mtd;

  const months = [];
  for (let i = 5; i >= 0; i -= 1) {
    const from = monthStart(y, m - i);
    const to = monthStart(y, m - i + 1);
    months.push({
      label: new Date(from).toLocaleDateString("en-GB", { month: "short" }),
      valueGBP: Math.round(sumBetween(from, Math.min(to, t + 1))),
      bookings: countBetween(from, Math.min(to, t + 1)),
      current: i === 0,
    });
  }

  // ---- Money owed: cargo has moved but we haven't been paid in full ----
  const owedJobs = live
    .filter((s) => MOVED.includes(s.status) && s.paymentStatus !== "paid")
    .map((s) => ({ s, value: jobMoney(s).outstandingGBP, since: ts(s.shippingDate) || ts(bookedDate(s)) }))
    .filter((r) => r.value > 0 && t - r.since <= 365 * DAY);
  owedJobs.sort((a, b) => a.since - b.since);
  const oldest = owedJobs[0];
  const owed = {
    totalGBP: Math.round(owedJobs.reduce((sum, r) => sum + r.value, 0)),
    jobs: owedJobs.length,
    partPaid: owedJobs.filter((r) => r.s.paymentStatus === "part_paid").length,
    // Cash we've paid suppliers on jobs the customer hasn't paid for yet
    outAheadGBP: Math.round(live.reduce((sum, s) => sum + jobMoney(s).outAheadGBP, 0)),
    outAheadJobs: live.filter((s) => jobMoney(s).outAheadGBP > 0).length,
    // Supplier costs that must be paid now (milestone reached, not marked paid)
    suppliersDueGBP: Math.round(supplierPaymentsDue(live, suppliers, now).reduce((n, d) => n + d.amountGBP, 0)),
    suppliersDueCount: supplierPaymentsDue(live, suppliers, now).length,
    over30Days: owedJobs.filter((r) => t - r.since > 30 * DAY).length,
    oldest: oldest
      ? {
          shipmentId: String(oldest.s._id),
          referenceNo: oldest.s.referenceNo || "—",
          customer: oldest.s.customer?.fullname || oldest.s.shipper?.name || "—",
          days: Math.max(0, Math.floor((t - oldest.since) / DAY)),
          valueGBP: Math.round(oldest.value),
        }
      : null,
  };

  // ---- Margin: jobs booked this month and last month that have costs recorded ----
  const marginFor = (from, to) => {
    const jobs = won.filter((s) => ts(bookedDate(s)) >= from && ts(bookedDate(s)) < to);
    const costed = jobs.map(jobMoney).filter((m) => m.hasCosts);
    const price = costed.reduce((n, m) => n + m.priceGBP, 0);
    const margin = costed.reduce((n, m) => n + m.marginGBP, 0);
    return {
      jobs: jobs.length,
      costedJobs: costed.length,
      marginGBP: costed.length ? Math.round(margin) : null,
      marginPct: costed.length && price > 0 ? Math.round((margin / price) * 1000) / 10 : null,
    };
  };
  const margin = { current: marginFor(thisStart, t + 1), previous: marginFor(lastStart, thisStart) };

  // ---- Volume ----
  const active = live.filter((s) => BOOKED_OR_LATER.includes(s.status) && !CLOSED.includes(s.status));
  const volume = {
    active: active.length,
    sea: active.filter((s) => !isAir(s)).length,
    air: active.filter((s) => isAir(s)).length,
    bookingsMtd: countBetween(thisStart, t + 1),
    bookingsLastMonthToDate: countBetween(lastStart, lastSamePoint),
  };

  // ---- Quotes (rolling 30 days, from the ops KPIs) ----
  const cur = ops.kpis.current;
  const prev = ops.kpis.previous;
  const quotes = {
    medianHours: cur.medianQuoteHours,
    previousMedianHours: prev.medianQuoteHours,
    targetHours: tg.quoteTurnaroundHours,
    conversionPct: cur.conversionPct,
    previousConversionPct: prev.conversionPct,
    targetConversionPct: tg.conversionPct,
    sent: cur.quotesSent,
    waiting: byKindMap.get("quote_waiting")?.count || 0,
  };

  // ---- Service: agent cut-offs that fell due in the last 30 days, met or missed ----
  let due = 0;
  let met = 0;
  for (const s of live) {
    for (const dl of s.ops?.deadlines || []) {
      if (!dl || !ACTION_DEADLINES.includes(dl.type)) continue;
      const at = ts(dl.at);
      if (!Number.isFinite(at) || at > t || at < t - 30 * DAY) continue;
      due += 1;
      if (dl.completedAt && ts(dl.completedAt) <= at + 60 * 60 * 1000) met += 1;
    }
  }
  const service = {
    cutoffsDue: due,
    cutoffsMet: met,
    cutoffPct: due ? Math.round((met / due) * 100) : null,
    pastEta: byKindMap.get("eta_passed")?.count || 0,
    stalled: byKindMap.get("stalled")?.count || 0,
    missedOpen: byKindMap.get("cutoff_overdue")?.count || 0,
  };

  // ---- Customers: share of booked value, last 90 days ----
  const tally = new Map();
  let total90 = 0;
  for (const s of won) {
    if (ts(bookedDate(s)) < t - 90 * DAY) continue;
    const v = valueGBP(s);
    total90 += v;
    const id = s.customer?._id ? String(s.customer._id) : `shipper:${s.shipper?.name || "—"}`;
    const row = tally.get(id) || {
      customerId: s.customer?._id ? String(s.customer._id) : null,
      name: s.customer?.fullname || s.shipper?.name || "—",
      valueGBP: 0,
      bookings: 0,
    };
    row.valueGBP += v;
    row.bookings += 1;
    tally.set(id, row);
  }
  const top = [...tally.values()]
    .sort((a, b) => b.valueGBP - a.valueGBP || b.bookings - a.bookings)
    .slice(0, 5)
    .map((r) => ({ ...r, valueGBP: Math.round(r.valueGBP), sharePct: total90 ? Math.round((r.valueGBP / total90) * 100) : 0 }));
  const customers = {
    totalGBP: Math.round(total90),
    top,
    top5SharePct: total90 ? Math.round((top.reduce((s, r) => s + r.valueGBP, 0) / total90) * 100) : null,
    biggestSharePct: top[0]?.sharePct ?? null,
  };

  // ---- Overall state ----
  const revenueBehind = tg.monthlyRevenueGBP > 0 && projected < tg.monthlyRevenueGBP * 0.9;
  let state = "green";
  if (critical > 0 || high >= 3) state = "red";
  else if (high > 0 || revenueBehind || owed.over30Days > 0 || (customers.biggestSharePct ?? 0) > 40) state = "amber";

  // Plain-English reasons for anything not green, beyond the exception counts
  const reasons = [];
  if (revenueBehind) reasons.push("This month is heading below the revenue target");
  if (owed.over30Days > 0) reasons.push(`${owed.over30Days} shipped job${owed.over30Days === 1 ? "" : "s"} unpaid after 30 days`);
  if ((customers.biggestSharePct ?? 0) > 40) reasons.push(`One customer is ${customers.biggestSharePct}% of business`);

  return {
    asOf: now.toISOString(),
    targets: tg,
    health: { state, reasons, critical, high, medium: sevCount("medium"), low: sevCount("low"), byKind },
    revenue: {
      mtdGBP: Math.round(mtd),
      lastMonthToDateGBP: Math.round(lastMonthToDate),
      lastMonthTotalGBP: Math.round(lastMonthTotal),
      projectedGBP: Math.round(projected),
      targetGBP: tg.monthlyRevenueGBP,
      dayOfMonth,
      daysInMonth,
      months,
    },
    owed,
    margin,
    volume,
    quotes,
    service,
    customers,
  };
}

module.exports = { buildExecSnapshot, valueGBP, KIND_LABELS };
