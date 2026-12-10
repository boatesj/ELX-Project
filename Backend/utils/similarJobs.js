// Backend/utils/similarJobs.js
// Quote estimator: find past jobs like this one and summarise what they were
// charged and what they actually cost. A guide for pricing, never a rule.
// Pure functions - the controller does the DB query.

const { jobMoney, bookedDate, COST_CATEGORIES } = require("./jobMoney");

const isAir = (s) => s?.serviceType === "air_freight" || /air|documents/i.test(String(s?.mode || ""));
const norm = (v) => String(v || "").toLowerCase().replace(/\([^)]*\)/g, "").replace(/[^a-z0-9]+/g, " ").trim();

/** Package count and gross kg from the packages table, else the free-text weight. */
function size(s) {
  const pk = Array.isArray(s?.cargo?.packages) ? s.cargo.packages : [];
  let count = 0;
  let kg = 0;
  for (const p of pk) {
    const q = Number(p?.quantity) || 1;
    count += q;
    kg += (Number(p?.weightKg) || 0) * q;
  }
  if (!count) count = Number(s?.cargo?.packageCount) || 0;
  if (!kg) kg = parseFloat(String(s?.cargo?.weight || "").replace(/[^0-9.]/g, "")) || 0;
  return { count, kg };
}

const median = (arr) => {
  const a = arr.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const round = (n, dp = 0) => (n === null || n === undefined ? null : Math.round(n * 10 ** dp) / 10 ** dp);

/** How close two sizes are: 1 = same, 0 = twice/half or worse. */
function sizeCloseness(a, b) {
  if (!a || !b) return 0;
  const r = Math.max(a, b) / Math.min(a, b);
  return Math.max(0, 1 - (r - 1));
}

/**
 * Score a candidate against the target. Returns null when it isn't comparable.
 * Weights: destination 4, cargo type 2, origin 1, container size 2, weight 2, package count 1.
 */
function score(target, c) {
  if (isAir(target) !== isAir(c)) return null; // never compare air with sea
  const reasons = [];
  let pts = 0;

  if (norm(target.ports?.destinationPort) && norm(target.ports?.destinationPort) === norm(c.ports?.destinationPort)) {
    pts += 4;
    reasons.push("same destination");
  }
  if (target.cargoType && target.cargoType === c.cargoType) {
    pts += 2;
    reasons.push("same cargo type");
  } else if (!isAir(target) && target.mode && target.mode === c.mode) {
    pts += 2;
    reasons.push(`same mode (${c.mode})`);
  }
  if (norm(target.ports?.originPort) && norm(target.ports?.originPort) === norm(c.ports?.originPort)) {
    pts += 1;
    reasons.push("same origin");
  }
  const ts = target.cargo?.container?.size;
  if (ts && ts === c.cargo?.container?.size) {
    pts += 2;
    reasons.push(`same container (${ts})`);
  }
  const a = size(target);
  const b = size(c);
  const w = sizeCloseness(a.kg, b.kg);
  if (w > 0) {
    pts += 2 * w;
    if (w >= 0.7) reasons.push("similar weight");
  }
  const n = sizeCloseness(a.count, b.count);
  if (n > 0) pts += n;

  return { pts, reasons };
}

/**
 * @param {object} target the shipment being quoted (lean, with cargo, ports, mode)
 * @param {object[]} candidates past jobs (lean, "+finance", customer populated { fullname })
 * @returns {{ jobs, summary }}
 */
function findSimilarJobs(target, candidates, { limit = 8 } = {}) {
  const t = size(target);
  const scored = [];
  for (const c of candidates) {
    if (String(c._id) === String(target._id)) continue;
    const money = jobMoney(c);
    if (!(money.priceGBP > 0)) continue; // nothing to learn from an unpriced job
    const s = score(target, c);
    if (!s || s.pts < 3) continue; // must share at least destination, or type + something
    const sz = size(c);
    scored.push({
      id: String(c._id),
      referenceNo: c.referenceNo || "—",
      bookedAt: bookedDate(c),
      customer: c.customer?.fullname || c.shipper?.name || "—",
      route: [c.ports?.originPort, c.ports?.destinationPort].filter(Boolean).join(" → "),
      cargo: [
        c.cargo?.container?.size,
        sz.count ? `${sz.count} pkg` : "",
        sz.kg ? `${Math.round(sz.kg)} kg` : "",
      ]
        .filter(Boolean)
        .join(" · "),
      kg: sz.kg || null,
      priceGBP: money.priceGBP,
      costGBP: money.hasCosts ? money.costGBP : null,
      marginPct: money.marginPct,
      costsByCategory: money.hasCosts ? money.costsByCategory : null,
      pricePerKg: sz.kg ? round(money.priceGBP / sz.kg, 2) : null,
      score: round(s.pts, 1),
      reasons: s.reasons,
    });
  }

  // Best match first, then most recent
  scored.sort((a, b) => b.score - a.score || new Date(b.bookedAt) - new Date(a.bookedAt));
  const jobs = scored.slice(0, limit);

  // The suggestion uses only the closest matches (within 1.5 points of the best),
  // so a different destination or container size doesn't skew it
  const best = jobs[0]?.score || 0;
  const close = jobs.filter((j) => j.score >= best - 1.5);
  for (const j of jobs) j.closeMatch = j.score >= best - 1.5;

  const prices = jobs.map((j) => j.priceGBP);
  const costed = jobs.filter((j) => j.costGBP !== null);
  const closePrices = close.map((j) => j.priceGBP);
  const closeCosted = close.filter((j) => j.costGBP !== null);
  const perKg = close.map((j) => j.pricePerKg).filter(Boolean);
  const costPerKg = closeCosted.filter((j) => j.kg).map((j) => j.costGBP / j.kg);

  // Typical cost per category, from costed jobs
  const typicalCosts = COST_CATEGORIES.map(({ value, label }) => {
    const vals = (closeCosted.length ? closeCosted : costed).map((j) => j.costsByCategory?.[value]).filter((v) => Number.isFinite(v));
    return vals.length ? { category: value, label, medianGBP: round(median(vals)), jobs: vals.length } : null;
  }).filter(Boolean);

  // For air/LCL priced by weight, scale the typical £/kg to this job's weight
  const byWeight = isAir(target) && t.kg > 0 && perKg.length >= 2;
  const suggestedPrice = byWeight ? round(median(perKg) * t.kg, -1) : round(median(closePrices), -1);
  const expectedCost =
    byWeight && costPerKg.length >= 2 ? round(median(costPerKg) * t.kg, -1) : round(median(closeCosted.map((j) => j.costGBP)), -1);

  return {
    jobs,
    summary: {
      found: jobs.length,
      closeMatches: close.length,
      costed: costed.length,
      priceMin: prices.length ? Math.min(...prices) : null,
      priceMax: prices.length ? Math.max(...prices) : null,
      medianPrice: round(median(prices)),
      medianCost: round(median(costed.map((j) => j.costGBP))),
      medianMarginPct: round(median(costed.map((j) => j.marginPct)), 1),
      medianPricePerKg: round(median(perKg), 2),
      thisJobKg: t.kg || null,
      suggestedPrice,
      suggestedBasis: byWeight ? "per_kg" : "median",
      expectedCost,
      typicalCosts,
    },
  };
}

module.exports = { findSimilarJobs, size, score };
