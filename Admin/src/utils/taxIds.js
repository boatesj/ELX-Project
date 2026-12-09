// Same rules as Backend/utils/taxIds.js, for instant feedback in the forms.
// The server checks again on save.

const GRA_TIN_RE = /^[A-Z]00\d{7}[\dX]$/;
const GHANA_CARD_RE = /^GHA-\d{9}-\d$/;
const UK_EORI_RE = /^(GB|XI)(\d{12}|\d{15})$/;
const EU_EORI_RE = /^[A-Z]{2}[A-Z0-9]{1,15}$/;

export function normaliseTin(raw) {
  if (!raw) return "";
  const s = String(raw).trim().toUpperCase().replace(/\s+/g, "");
  if (s.startsWith("GHA")) {
    const digits = s.replace(/[^0-9]/g, "");
    return digits.length === 10 ? `GHA-${digits.slice(0, 9)}-${digits.slice(9)}` : s;
  }
  return s.replace(/-/g, "");
}

export function normaliseEori(raw) {
  if (!raw) return "";
  return String(raw).trim().toUpperCase().replace(/[\s-]/g, "");
}

function graCheckChar(tin) {
  const sum = [...tin.slice(1, 10)].reduce((acc, ch, i) => acc + (i + 1) * Number(ch), 0);
  const check = sum % 11;
  return check === 10 ? "X" : String(check);
}

export function checkTin(raw) {
  const value = normaliseTin(raw);
  if (!value) return { ok: true, value: "" };
  if (GHANA_CARD_RE.test(value)) return { ok: true, value, label: "Ghana Card PIN" };
  if (GRA_TIN_RE.test(value)) {
    return {
      ok: true,
      value,
      label: "GRA TIN",
      warning:
        graCheckChar(value) === value[10]
          ? undefined
          : "Last character doesn't match the GRA check digit – double-check it.",
    };
  }
  return {
    ok: false,
    value,
    message: "11 characters like C0001234560 / V0005916100, or a Ghana Card PIN like GHA-123456789-1.",
  };
}

export function checkEori(raw) {
  const value = normaliseEori(raw);
  if (!value) return { ok: true, value: "" };
  if (value.startsWith("GB") || value.startsWith("XI")) {
    return UK_EORI_RE.test(value)
      ? { ok: true, value, label: "UK EORI" }
      : { ok: false, value, message: "GB (or XI) followed by 12 digits, e.g. GB123456789000." };
  }
  return EU_EORI_RE.test(value)
    ? { ok: true, value, label: "EORI" }
    : { ok: false, value, message: "Starts with a 2-letter country code, e.g. GB123456789000." };
}
