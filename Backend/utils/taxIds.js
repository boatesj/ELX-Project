// Backend/utils/taxIds.js
// Customs identifiers kept on customer records.
//
// Ghana TIN (GRA): 11 characters – a letter, "00", 7 digits, then a check
// character (0-9 or X), e.g. C0001234560, V0005916100. Prefixes seen include
// P00 (individuals without a Ghana Card), C00 (companies), G00 (government)
// and V00. Since April 2021, Ghanaian individuals use their Ghana Card PIN
// as their TIN instead: GHA-123456789-1.
//
// UK EORI (HMRC): "GB" or "XI" + 12 digits (sometimes 15), e.g. GB123456789000.
// EU EORIs: 2-letter country code + up to 15 letters/digits.

const GRA_TIN_RE = /^[A-Z]00\d{7}[\dX]$/;
const GHANA_CARD_RE = /^GHA-\d{9}-\d$/;
const UK_EORI_RE = /^(GB|XI)(\d{12}|\d{15})$/;
const EU_EORI_RE = /^[A-Z]{2}[A-Z0-9]{1,15}$/;

function normaliseTin(raw) {
  if (raw === undefined || raw === null) return "";
  const s = String(raw).trim().toUpperCase().replace(/\s+/g, "");
  // Ghana Card PINs keep their hyphens; GRA TINs never have any
  if (s.startsWith("GHA")) {
    const digits = s.replace(/[^0-9]/g, "");
    return digits.length === 10 ? `GHA-${digits.slice(0, 9)}-${digits.slice(9)}` : s;
  }
  return s.replace(/-/g, "");
}

function normaliseEori(raw) {
  if (raw === undefined || raw === null) return "";
  return String(raw).trim().toUpperCase().replace(/[\s-]/g, "");
}

// GRA check character (same rule as python-stdnum's gh.tin)
function graCheckChar(tin) {
  const body = tin.slice(1, 10);
  const sum = [...body].reduce((acc, ch, i) => acc + (i + 1) * Number(ch), 0);
  const check = sum % 11;
  return check === 10 ? "X" : String(check);
}

/**
 * @returns {{ ok: boolean, value: string, kind?: string, message?: string, warning?: string }}
 * Empty is ok (the field is optional on the record).
 */
function checkTin(raw) {
  const value = normaliseTin(raw);
  if (!value) return { ok: true, value: "" };
  if (GHANA_CARD_RE.test(value)) return { ok: true, value, kind: "ghana_card" };
  if (GRA_TIN_RE.test(value)) {
    const warning =
      graCheckChar(value) === value[10]
        ? undefined
        : "The last character doesn't match the GRA check digit – please double-check the TIN.";
    return { ok: true, value, kind: "gra_tin", warning };
  }
  return {
    ok: false,
    value,
    message:
      "TIN should be 11 characters like C0001234560 / V0005916100, or a Ghana Card PIN like GHA-123456789-1.",
  };
}

function checkEori(raw) {
  const value = normaliseEori(raw);
  if (!value) return { ok: true, value: "" };
  if (value.startsWith("GB") || value.startsWith("XI")) {
    return UK_EORI_RE.test(value)
      ? { ok: true, value, kind: "uk" }
      : {
          ok: false,
          value,
          message: "A UK EORI is GB (or XI) followed by 12 digits, e.g. GB123456789000.",
        };
  }
  return EU_EORI_RE.test(value)
    ? { ok: true, value, kind: "other" }
    : { ok: false, value, message: "EORI should start with a 2-letter country code, e.g. GB123456789000." };
}

module.exports = { normaliseTin, normaliseEori, checkTin, checkEori, graCheckChar };
