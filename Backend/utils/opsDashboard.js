// Backend/utils/opsDashboard.js
// Builds the admin operations dashboard from shipment records.
// Pure function (no DB access) so it can be tested on its own.

const { priceGBP, bookedDate } = require("./jobMoney");
const { checkCustomsDocs } = require("./customsDocs");

const DAY = 24 * 60 * 60 * 1000;

const QUOTE_REQUEST = ["request_received", "under_review"];
const QUOTE_SENT = ["quoted", "customer_requested_changes"];
const QUOTE_APPROVED = ["customer_approved"];
const QUOTE_ALL = [...QUOTE_REQUEST, ...QUOTE_SENT, ...QUOTE_APPROVED];
const BOOKED = ["pending", "booked"];
const AT_ORIGIN = ["at_origin_yard"];
const IN_TRANSIT = ["loaded", "sailed"];
const AT_DESTINATION = ["arrived", "cleared"];
const CLOSED = ["delivered", "cancelled"];
const BOOKED_OR_LATER = [...BOOKED, ...AT_ORIGIN, ...IN_TRANSIT, ...AT_DESTINATION, "delivered"];

const ACTION_DEADLINES = { si_cutoff: "SI / BL cut-off", vgm_cutoff: "VGM cut-off", fcl_cutoff: "FCL delivery cut-off", other: "Deadline" };
const CUSTOMER_ASK = { si_cutoff: "BL / consignee details", vgm_cutoff: "VGM weight", fcl_cutoff: "loaded box back at port" };

const GHANA_RE = /ghana|tema|takoradi|accra|kotoka|\bacc\b|ghtem|ghtkd/i;

const isAir = (s) => s.serviceType === "air_freight" || /air/i.test(String(s.mode || ""));
const ts = (d) => (d ? new Date(d).getTime() : NaN);
const hoursBetween = (a, b) => (ts(b) - ts(a)) / (60 * 60 * 1000);

function median(nums) {
  const v = nums.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

function lastActivity(s) {
  const events = (s.trackingEvents || []).map((e) => ts(e?.date)).filter(Number.isFinite);
  return Math.max(ts(s.updatedAt) || 0, ts(s.createdAt) || 0, ...events);
}

function refInfo(s) {
  return {
    shipmentId: String(s._id),
    referenceNo: s.referenceNo || "—",
    customer: s.customer?.fullname || s.shipper?.name || "—",
    route: [s.ports?.originPort, s.ports?.destinationPort].filter(Boolean).join(" → "),
    mode: isAir(s) ? "air" : "sea",
    status: s.status,
  };
}

/**
 * @param {object[]} shipments lean docs, customer populated with { fullname, taxIds }
 * @param {Date} now
 */
function buildOpsDashboard(shipments, now = new Date()) {
  const t = now.getTime();
  const attention = [];
  const add = (severity, kind, s, title, detail, at) =>
    attention.push({ severity, kind, title, detail, at: at ? new Date(at).toISOString() : null, ...refInfo(s) });

  const live = shipments.filter((s) => !s.isDeleted);
  const missingTin = new Map(); // customerId -> { customer, refs[] } (one item per customer)
  const open = live.filter((s) => !CLOSED.includes(s.status));

  for (const s of open) {
    // Agent cut-offs and what we need from the customer
    for (const dl of s.ops?.deadlines || []) {
      if (!dl || dl.completedAt || !ACTION_DEADLINES[dl.type]) continue;
      const at = ts(dl.at);
      if (Number.isFinite(at) && at < t) {
        add("critical", "cutoff_overdue", s, `${ACTION_DEADLINES[dl.type]} missed`, "Agent cut-off has passed and isn't ticked off.", dl.at);
      } else if (Number.isFinite(at) && at - t < 2 * DAY) {
        add("high", "cutoff_soon", s, `${ACTION_DEADLINES[dl.type]} within 48h`, dl.location || "", dl.at);
      }
      const due = ts(dl.customerDueAt);
      if (CUSTOMER_ASK[dl.type] && Number.isFinite(due) && (due < t || due - t < 2 * DAY)) {
        add(due < t ? "high" : "medium", "customer_due", s,
          `${due < t ? "Chase customer" : "Customer due soon"}: ${CUSTOMER_ASK[dl.type]}`,
          due < t ? "Customer's due date has passed." : "Due within 48 hours.", dl.customerDueAt);
      }
    }

    // Quote requests waiting for a reply (benchmark: reply within a working day)
    if (QUOTE_REQUEST.includes(s.status)) {
      const age = hoursBetween(s.createdAt, now);
      if (age >= 24) add(age >= 48 ? "high" : "medium", "quote_waiting", s, `Quote request waiting ${Math.floor(age / 24)}d ${Math.floor(age % 24)}h`, "Requests answered within a working day win far more often.", s.createdAt);
    }
    // Quotes sent with no answer
    if (QUOTE_SENT.includes(s.status)) {
      const sent = s.quote?.sentAt || s.updatedAt;
      if (hoursBetween(sent, now) >= 72) add("medium", "quote_followup", s, "Follow up quote", `Sent ${Math.floor(hoursBetween(sent, now) / 24)} days ago, no decision yet.`, sent);
    }

    // Commercial invoice and packing list disagree (blocks loading until fixed or accepted)
    if (s.customsDocs) {
      const check = checkCustomsDocs(s.customsDocs);
      if (check.blocking) {
        add("high", "docs_mismatch", s, "Invoice and packing list don't match",
          check.issues.filter((i) => i.severity === "error").map((i) => i.message).slice(0, 2).join(" "), null);
      }
    }

    const booked = BOOKED_OR_LATER.includes(s.status);
    if (booked) {
      // Ghana customs needs the consignee's TIN
      const ghanaBound = GHANA_RE.test(`${s.ports?.destinationPort || ""} ${s.consignee?.address || ""}`);
      if (ghanaBound && !s.customer?.taxIds?.tin && s.customer?._id) {
        const id = String(s.customer._id);
        const row = missingTin.get(id) || { customer: s.customer, refs: [] };
        row.refs.push(s.referenceNo || "—");
        missingTin.set(id, row);
      }
      // Missing dates / deadlines
      if (isAir(s) && !s.shippingDate && !["arrived", "cleared", "delivered"].includes(s.status)) {
        add("medium", "missing_date", s, "Air booking without a departure date", "Add the pickup / flight date.", null);
      }
      if (s.mode === "Container" && BOOKED.includes(s.status) && !(s.ops?.deadlines || []).length) {
        add("medium", "missing_deadlines", s, "No agent deadlines entered", "Add the cut-offs from the agent's booking confirmation.", null);
      }
      // Late or stalled
      if (s.eta && ts(s.eta) < t - DAY && ![...AT_DESTINATION, "delivered"].includes(s.status)) {
        add("high", "eta_passed", s, "ETA passed – not marked arrived", "Update the status or the ETA.", s.eta);
      }
      const quiet = (t - lastActivity(s)) / DAY;
      if (![...BOOKED].includes(s.status) && quiet >= 7) {
        add("low", "stalled", s, `No update for ${Math.floor(quiet)} days`, "Check progress with the carrier.", null);
      }
    }
  }

  for (const [customerId, row] of missingTin) {
    const n = row.refs.length;
    attention.push({
      severity: "medium",
      kind: "missing_tin",
      title: `No Ghana TIN for ${row.customer.fullname || "customer"}`,
      detail: `${n} Ghana-bound booking${n === 1 ? "" : "s"} (${row.refs.slice(0, 3).join(", ")}${n > 3 ? "…" : ""}). Customs needs the consignee's TIN – add it to their record if they are the consignee.`,
      at: null,
      customerId,
      customer: row.customer.fullname || "—",
      referenceNo: row.refs[0],
      shipmentId: null,
    });
  }

  const rank = { critical: 0, high: 1, medium: 2, low: 3 };
  attention.sort((a, b) => rank[a.severity] - rank[b.severity] || ts(a.at || 8.64e15) - ts(b.at || 8.64e15));

  // Pipeline (open work) + recently delivered
  const count = (list) => live.filter((s) => list.includes(s.status)).length;
  const pipeline = [
    { key: "requests", label: "Quote requests", count: count(QUOTE_REQUEST) },
    { key: "quoted", label: "Quotes out", count: count([...QUOTE_SENT, ...QUOTE_APPROVED]) },
    { key: "booked", label: "Booked", count: count(BOOKED) },
    { key: "origin", label: "At port / airport", count: count(AT_ORIGIN) },
    { key: "transit", label: "In transit", count: count(IN_TRANSIT) },
    { key: "destination", label: "Arrived / clearing", count: count(AT_DESTINATION) },
    {
      key: "delivered",
      label: "Delivered (30 days)",
      count: live.filter((s) => s.status === "delivered" && ts(s.updatedAt) >= t - 30 * DAY).length,
    },
  ];

  // Next 7 days
  const week = [];
  const within = (d) => Number.isFinite(ts(d)) && ts(d) >= t - DAY / 2 && ts(d) <= t + 7 * DAY;
  for (const s of open) {
    if (within(s.shippingDate)) week.push({ type: isAir(s) ? "Departs" : "Sails", at: new Date(s.shippingDate).toISOString(), ...refInfo(s) });
    if (within(s.eta)) week.push({ type: "Arrives", at: new Date(s.eta).toISOString(), ...refInfo(s) });
    for (const dl of s.ops?.deadlines || []) {
      if (dl && !dl.completedAt && ACTION_DEADLINES[dl.type] && within(dl.at)) {
        week.push({ type: ACTION_DEADLINES[dl.type], at: new Date(dl.at).toISOString(), ...refInfo(s) });
      }
    }
  }
  week.sort((a, b) => ts(a.at) - ts(b.at));

  // KPIs: last 30 days vs the 30 before
  const period = (fromDays, toDays) => (d) => ts(d) >= t - fromDays * DAY && ts(d) < t - toDays * DAY;
  const kpis = [["current", period(30, 0)], ["previous", period(60, 30)]].reduce((acc, [name, inP]) => {
    const created = live.filter((s) => inP(s.createdAt));
    const bookings = live.filter((s) => inP(bookedDate(s)) && BOOKED_OR_LATER.includes(s.status));
    const quoted = live.filter((s) => s.quote?.sentAt && inP(s.quote.sentAt));
    const quotedWon = quoted.filter((s) => BOOKED_OR_LATER.includes(s.status));
    const turnaround = median(quoted.map((s) => hoursBetween(s.createdAt, s.quote.sentAt)).filter((h) => h >= 0));
    const value = bookings.reduce((sum, s) => sum + priceGBP(s), 0);
    acc[name] = {
      newBookings: bookings.length,
      quoteRequests: created.filter((s) => QUOTE_ALL.includes(s.status) || s.quote?.sentAt).length,
      quotesSent: quoted.length,
      conversionPct: quoted.length ? Math.round((quotedWon.length / quoted.length) * 100) : null,
      medianQuoteHours: turnaround === null ? null : Math.round(turnaround * 10) / 10,
      delivered: live.filter((s) => s.status === "delivered" && inP(s.updatedAt)).length,
      bookedValueGBP: Math.round(value),
    };
    return acc;
  }, {});

  // Mode split of open bookings
  const openBooked = open.filter((s) => BOOKED_OR_LATER.includes(s.status));
  const modes = {
    sea: openBooked.filter((s) => !isAir(s)).length,
    air: openBooked.filter((s) => isAir(s)).length,
  };

  // Top customers: open bookings + bookings in the last 90 days
  const tally = new Map();
  for (const s of live) {
    if (!s.customer?._id) continue;
    const recent = ts(bookedDate(s)) >= t - 90 * DAY && BOOKED_OR_LATER.includes(s.status);
    const isOpen = !CLOSED.includes(s.status) && BOOKED_OR_LATER.includes(s.status);
    if (!recent && !isOpen) continue;
    const id = String(s.customer._id);
    const row = tally.get(id) || { customerId: id, name: s.customer.fullname || "—", open: 0, last90: 0 };
    if (isOpen) row.open += 1;
    if (recent) row.last90 += 1;
    tally.set(id, row);
  }
  const topCustomers = [...tally.values()].sort((a, b) => b.open - a.open || b.last90 - a.last90).slice(0, 6);

  return {
    generatedAt: now.toISOString(),
    attention,
    summary: {
      critical: attention.filter((a) => a.severity === "critical").length,
      high: attention.filter((a) => a.severity === "high").length,
      open: open.filter((s) => BOOKED_OR_LATER.includes(s.status)).length,
    },
    pipeline,
    week,
    kpis,
    modes,
    topCustomers,
  };
}

module.exports = { buildOpsDashboard };
