// Backend/utils/shipmentReport.js
// Shipping report for any date range: jobs booked in the period with price,
// costs, margin and payments, grouped by customer and by route.
// Pure function - the controller does the DB query.

const { jobMoney, bookedDate, costLineGBP, COST_CATEGORIES } = require("./jobMoney");

const BOOKED_OR_LATER = ["pending", "booked", "at_origin_yard", "loaded", "sailed", "arrived", "cleared", "delivered"];

const isAir = (s) => s.serviceType === "air_freight" || /air/i.test(String(s.mode || ""));
const round2 = (n) => Math.round(n * 100) / 100;
const ts = (d) => (d ? new Date(d).getTime() : NaN);

function modeLabel(s) {
  if (isAir(s)) return "Air";
  if (s.mode === "Container") return s.cargo?.container?.size ? `Container ${s.cargo.container.size}` : "Container";
  return s.mode || "—";
}

function packagesSummary(s) {
  const pk = Array.isArray(s.cargo?.packages) ? s.cargo.packages : [];
  const count = pk.reduce((n, p) => n + (Number(p?.quantity) || 1), 0);
  const kg = pk.reduce((n, p) => n + (Number(p?.weightKg) || 0) * (Number(p?.quantity) || 1), 0);
  const parts = [];
  if (count) parts.push(`${count} pkg`);
  const weight = kg || parseFloat(String(s.cargo?.weight || "").replace(/[^0-9.]/g, "")) || 0;
  if (weight) parts.push(`${Math.round(weight)} kg`);
  return { count, weightKg: weight || null, text: parts.join(" · ") };
}

function totals(rows) {
  const t = { jobs: rows.length, priceGBP: 0, costGBP: 0, receivedGBP: 0, outstandingGBP: 0, outAheadGBP: 0, costedJobs: 0, costedPriceGBP: 0, marginGBP: 0 };
  for (const r of rows) {
    t.priceGBP += r.money.priceGBP;
    t.costGBP += r.money.costGBP;
    t.receivedGBP += r.money.receivedGBP;
    t.outstandingGBP += r.money.outstandingGBP;
    t.outAheadGBP += r.money.outAheadGBP;
    if (r.money.hasCosts) {
      t.costedJobs += 1;
      t.costedPriceGBP += r.money.priceGBP;
      t.marginGBP += r.money.marginGBP;
    }
  }
  for (const k of Object.keys(t)) if (k.endsWith("GBP")) t[k] = round2(t[k]);
  t.marginPct = t.costedPriceGBP > 0 ? Math.round((t.marginGBP / t.costedPriceGBP) * 1000) / 10 : null;
  t.avgPriceGBP = t.jobs ? round2(t.priceGBP / t.jobs) : null;
  return t;
}

/**
 * @param {object[]} shipments lean docs with "+finance", customer populated { fullname }
 * @param {{from: Date, to: Date}} range inclusive start, exclusive end
 */
function buildShipmentReport(shipments, { from, to }) {
  const f = from.getTime();
  const t = to.getTime();

  const jobs = shipments
    .filter((s) => !s.isDeleted && BOOKED_OR_LATER.includes(s.status))
    .filter((s) => ts(bookedDate(s)) >= f && ts(bookedDate(s)) < t)
    .sort((a, b) => ts(bookedDate(a)) - ts(bookedDate(b)))
    .map((s) => ({
      id: String(s._id),
      referenceNo: s.referenceNo || "—",
      bookedAt: bookedDate(s),
      status: s.status,
      customerId: s.customer?._id ? String(s.customer._id) : null,
      customer: s.customer?.fullname || s.shipper?.name || "—",
      mode: modeLabel(s),
      air: isAir(s),
      origin: s.ports?.originPort || "—",
      destination: s.ports?.destinationPort || "—",
      packages: packagesSummary(s),
      money: jobMoney(s),
      costs: s.finance?.costs || [],
    }));

  // What each supplier was paid / is owed on these jobs
  const catLabel = Object.fromEntries(COST_CATEGORIES.map((c) => [c.value, c.label]));
  const supMap = new Map();
  for (const j of jobs) {
    for (const c of j.costs) {
      const amount = costLineGBP(c);
      if (!(amount > 0)) continue;
      const name = String(c.supplier || "").trim() || `Unnamed (${catLabel[c.category] || "other"})`;
      const key = name.toLowerCase();
      const row = supMap.get(key) || { key, label: name, jobIds: new Set(), costGBP: 0, paidGBP: 0, unpaidGBP: 0 };
      row.jobIds.add(j.id);
      row.costGBP += amount;
      if (c.paidAt) row.paidGBP += amount;
      else row.unpaidGBP += amount;
      supMap.set(key, row);
    }
  }
  const bySupplier = [...supMap.values()]
    .map(({ jobIds, ...r }) => ({ ...r, jobs: jobIds.size, costGBP: round2(r.costGBP), paidGBP: round2(r.paidGBP), unpaidGBP: round2(r.unpaidGBP) }))
    .sort((a, b) => b.costGBP - a.costGBP);
  for (const j of jobs) delete j.costs;

  // Cash actually received in the period (payments can relate to older jobs)
  let cashInGBP = 0;
  let cashOutGBP = 0;
  for (const s of shipments) {
    if (s.isDeleted) continue;
    for (const p of s.finance?.payments || []) {
      if (ts(p.receivedAt) >= f && ts(p.receivedAt) < t) cashInGBP += Number(p.amountGBP) || 0;
    }
    for (const c of s.finance?.costs || []) {
      if (ts(c.paidAt) >= f && ts(c.paidAt) < t) cashOutGBP += Number(c.amountGBP) || Number(c.quotedGBP) || 0;
    }
  }

  const group = (keyFn, labelFn) => {
    const map = new Map();
    for (const j of jobs) {
      const k = keyFn(j);
      if (!map.has(k)) map.set(k, { key: k, label: labelFn(j), rows: [] });
      map.get(k).rows.push(j);
    }
    return [...map.values()]
      .map((g) => ({ key: g.key, label: g.label, ...totals(g.rows) }))
      .sort((a, b) => b.priceGBP - a.priceGBP || b.jobs - a.jobs);
  };

  const byCustomer = group(
    (j) => j.customerId || `name:${j.customer}`,
    (j) => j.customer,
  ).map((g) => ({ ...g, customerId: g.key.startsWith("name:") ? null : g.key }));

  // Route + mode: the pattern table used to sanity-check future quotes
  const byRoute = group(
    (j) => `${j.air ? "air" : j.mode}|${j.origin}|${j.destination}`,
    (j) => `${j.mode} · ${j.origin} → ${j.destination}`,
  ).map((g) => {
    const rows = jobs.filter((j) => `${j.air ? "air" : j.mode}|${j.origin}|${j.destination}` === g.key);
    const costed = rows.filter((r) => r.money.hasCosts);
    return {
      ...g,
      avgCostGBP: costed.length ? round2(costed.reduce((n, r) => n + r.money.costGBP, 0) / costed.length) : null,
      minPriceGBP: rows.length ? Math.min(...rows.map((r) => r.money.priceGBP)) : null,
      maxPriceGBP: rows.length ? Math.max(...rows.map((r) => r.money.priceGBP)) : null,
    };
  });

  const summary = totals(jobs);
  summary.sea = jobs.filter((j) => !j.air).length;
  summary.air = jobs.filter((j) => j.air).length;
  summary.cashInGBP = round2(cashInGBP);
  summary.cashOutGBP = round2(cashOutGBP);

  return {
    from: new Date(f).toISOString(),
    to: new Date(t).toISOString(),
    generatedAt: new Date().toISOString(),
    summary,
    byCustomer,
    byRoute,
    bySupplier,
    jobs,
  };
}

/** Parse ?from=YYYY-MM-DD&to=YYYY-MM-DD (to inclusive) or ?month=YYYY-MM. */
function parseReportRange(query = {}) {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (query.month && /^\d{4}-\d{2}$/.test(query.month)) {
    const [y, m] = query.month.split("-").map(Number);
    if (m < 1 || m > 12) return { error: "Invalid month" };
    return { from: new Date(Date.UTC(y, m - 1, 1)), to: new Date(Date.UTC(y, m, 1)) };
  }
  if (!day.test(query.from || "") || !day.test(query.to || "")) {
    return { error: "Give month=YYYY-MM, or from and to as YYYY-MM-DD" };
  }
  const from = new Date(`${query.from}T00:00:00Z`);
  const to = new Date(`${query.to}T00:00:00Z`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return { error: "Invalid date" };
  to.setUTCDate(to.getUTCDate() + 1); // include the whole "to" day
  if (to <= from) return { error: "'to' must be on or after 'from'" };
  if (to - from > 3 * 366 * 24 * 60 * 60 * 1000) return { error: "Range too long (max 3 years)" };
  return { from, to };
}

module.exports = { buildShipmentReport, parseReportRange };
