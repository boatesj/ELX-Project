// Backend/utils/customsDocs.js
// Commercial invoice vs packing list: capture the figures customs will use,
// and flag any disagreement before the cargo moves.
// Pure functions - no DB access.

const { checkEori } = require("./taxIds");

const INCOTERMS = ["EXW", "FCA", "FAS", "FOB", "CFR", "CIF", "CPT", "CIP", "DAP", "DPU", "DDP"];

// Statuses at or after which the cargo has left our hands
const MOVING_STATUSES = ["loaded", "sailed", "arrived", "cleared", "delivered"];

const num = (v) => (v === "" || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
const txt = (v) => String(v ?? "").trim();

/** "80 x 60 x 87 cm" / "800x600x870mm" -> [80, 60, 87] in cm, sorted (orientation doesn't matter). */
function parseDims(raw) {
  const s = txt(raw).toLowerCase();
  if (!s) return null;
  const nums = (s.match(/\d+(?:\.\d+)?/g) || []).map(Number);
  if (nums.length < 3) return null;
  let dims = nums.slice(0, 3);
  if (/mm/.test(s)) dims = dims.map((d) => d / 10);
  else if (/\bm\b|metre|meter/.test(s) && !/cm/.test(s) && dims.every((d) => d < 10)) dims = dims.map((d) => d * 100);
  return dims.map((d) => Math.round(d * 10) / 10).sort((a, b) => a - b);
}

const sameDims = (a, b) => a && b && a.every((v, i) => Math.abs(v - b[i]) <= 1);
const closeWeight = (a, b) => Math.abs(a - b) <= Math.max(0.5, Math.max(a, b) * 0.01);
const sameRef = (a, b) => txt(a).replace(/\s|#|no\.?/gi, "").toLowerCase() === txt(b).replace(/\s|#|no\.?/gi, "").toLowerCase();

/** Is there anything recorded at all? */
function hasCustomsDocs(cd) {
  const inv = cd?.invoice || {};
  const pl = cd?.packingList || {};
  return [inv.number, inv.valueAmount, inv.packageCount, inv.grossWeightKg, pl.number, pl.packageCount, pl.grossWeightKg].some(
    (v) => v !== undefined && v !== null && v !== "",
  );
}

/**
 * Compare invoice and packing list.
 * @returns {{ issues: {field, severity: "error"|"warning", message}[], errors: number, warnings: number, accepted: boolean, blocking: boolean }}
 */
function checkCustomsDocs(cd) {
  const inv = cd?.invoice || {};
  const pl = cd?.packingList || {};
  const issues = [];
  const add = (field, severity, message) => issues.push({ field, severity, message });

  if (!hasCustomsDocs(cd)) {
    return { issues, errors: 0, warnings: 0, accepted: false, blocking: false, empty: true };
  }

  // --- Disagreements between the two documents ---
  const ip = num(inv.packageCount);
  const pp = num(pl.packageCount);
  if (ip !== null && pp !== null && ip !== pp) {
    add("packageCount", "error", `Packages: invoice says ${ip}, packing list says ${pp}.`);
  }

  const ig = num(inv.grossWeightKg);
  const pg = num(pl.grossWeightKg);
  if (ig !== null && pg !== null && !closeWeight(ig, pg)) {
    add("grossWeightKg", "error", `Gross weight: invoice says ${ig} kg, packing list says ${pg} kg.`);
  }

  const inw = num(inv.netWeightKg);
  const pnw = num(pl.netWeightKg);
  if (inw !== null && pnw !== null && !closeWeight(inw, pnw)) {
    add("netWeightKg", "warning", `Net weight: invoice says ${inw} kg, packing list says ${pnw} kg.`);
  }
  if (ig !== null && inw !== null && inw > ig) add("netWeightKg", "error", "Invoice net weight is more than its gross weight.");
  if (pg !== null && pnw !== null && pnw > pg) add("netWeightKg", "error", "Packing list net weight is more than its gross weight.");

  const id = parseDims(inv.dimensions);
  const pd = parseDims(pl.dimensions);
  if (txt(inv.dimensions) && txt(pl.dimensions)) {
    if (!id || !pd) add("dimensions", "warning", "Couldn't read the dimensions – write them as L x W x H cm (or mm).");
    else if (!sameDims(id, pd)) {
      add("dimensions", "error", `Dimensions: invoice says ${txt(inv.dimensions)}, packing list says ${txt(pl.dimensions)}.`);
    }
  }

  if (txt(inv.number) && txt(pl.invoiceRef) && !sameRef(inv.number, pl.invoiceRef)) {
    add("invoiceRef", "error", `Invoice number ${txt(inv.number)} doesn't match the invoice number on the packing list (${txt(pl.invoiceRef)}).`);
  }

  // --- Missing essentials customs will ask for ---
  const missing = [];
  if (!txt(inv.number)) missing.push("invoice number");
  if (num(inv.valueAmount) === null) missing.push("value of goods");
  if (!txt(inv.commodityCode)) missing.push("commodity code");
  if (!txt(inv.incoterm)) missing.push("Incoterm");
  if (ip === null && pp === null) missing.push("number of packages");
  if (ig === null && pg === null) missing.push("gross weight");
  if (missing.length) add("missing", "warning", `Still needed: ${missing.join(", ")}.`);

  const code = txt(inv.commodityCode).replace(/[\s.]/g, "");
  if (code && !/^\d{6,10}$/.test(code)) add("commodityCode", "warning", "Commodity code should be 6–10 digits, e.g. 4907 00 90 00.");

  if (txt(inv.exporterEori)) {
    const e = checkEori(inv.exporterEori);
    if (!e.ok) add("exporterEori", "warning", e.message);
  }

  if (txt(inv.incoterm) && !INCOTERMS.includes(txt(inv.incoterm).toUpperCase())) {
    add("incoterm", "warning", `"${txt(inv.incoterm)}" isn't a standard Incoterm.`);
  }

  const errors = issues.filter((i) => i.severity === "error").length;
  const warnings = issues.length - errors;
  const accepted = Boolean(cd?.review?.acceptedAt);
  return { issues, errors, warnings, accepted, blocking: errors > 0 && !accepted, empty: false };
}

/** Message if moving to `nextStatus` must be refused, else "". */
function statusBlockReason(cd, nextStatus) {
  if (!MOVING_STATUSES.includes(nextStatus)) return "";
  const r = checkCustomsDocs(cd);
  if (!r.blocking) return "";
  return `The commercial invoice and packing list don't match (${r.errors} problem${r.errors === 1 ? "" : "s"}). Fix them, or accept the differences in the Customs documents panel, before moving the shipment on.`;
}

module.exports = { INCOTERMS, MOVING_STATUSES, parseDims, hasCustomsDocs, checkCustomsDocs, statusBlockReason };
