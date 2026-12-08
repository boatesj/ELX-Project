// Backend/utils/bookingOps.js
// Helpers for container-booking operations: deadlines, customer due dates,
// and the WhatsApp message sent to the customer.
//
// All "wall clock" logic is done in Europe/London so BST/GMT is handled
// correctly regardless of the server's timezone (Render runs in UTC).

const TZ = "Europe/London";

// Deadline types the customer has to act on (get a customerDueAt)
const CUSTOMER_DEADLINE_TYPES = ["si_cutoff", "vgm_cutoff", "fcl_cutoff"];

const DEADLINE_TYPES = [
  "si_cutoff",
  "vgm_cutoff",
  "earliest_delivery",
  "fcl_cutoff",
  "vessel_eta",
  "other",
];

const DEADLINE_LABELS = {
  si_cutoff: "Shipping instruction (BL) cut-off",
  vgm_cutoff: "VGM cut-off",
  earliest_delivery: "Earliest container delivery",
  fcl_cutoff: "FCL delivery cut-off",
  vessel_eta: "Vessel ETA at port",
  other: "Other",
};

const DEFAULT_BUFFER_HOURS = 24;

// ---------------- London time helpers ----------------

// Returns { year, month (1-12), day, hour, minute, weekday (0=Sun..6=Sat) } in London
function londonParts(date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    weekday: "short",
  }).formatToParts(date);

  const get = (type) => parts.find((p) => p.type === type)?.value;
  const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

  return {
    year: Number(get("year")),
    month: Number(get("month")),
    day: Number(get("day")),
    hour: Number(get("hour")),
    minute: Number(get("minute")),
    weekday: weekdayMap[get("weekday")],
  };
}

// Convert a London wall-clock time to a real Date (UTC instant)
function londonWallTimeToDate(year, month, day, hour = 0, minute = 0) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const p = londonParts(new Date(guess));
  const asIfUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  const offsetMs = asIfUtc - guess; // 0 in GMT, +1h in BST
  return new Date(guess - offsetMs);
}

/**
 * Customer due date = agent deadline minus buffer.
 * If that lands on a Saturday or Sunday (London), move it back to Friday 17:00.
 */
// Physical box return: short buffer, terminals take boxes on any day
const FCL_RETURN_BUFFER_HOURS = 8;

/**
 * Customer due date for a deadline of a given type.
 * - fcl_cutoff (box back at port): at - 8h, no weekend roll
 * - si_cutoff / vgm_cutoff (paperwork): at - buffer, weekend -> Fri 17:00
 */
function computeCustomerDueForType(type, at, bufferHours = DEFAULT_BUFFER_HOURS) {
  if (!at) return undefined;
  if (type === "fcl_cutoff") {
    const agentAt = new Date(at);
    if (Number.isNaN(agentAt.getTime())) return undefined;
    return new Date(agentAt.getTime() - FCL_RETURN_BUFFER_HOURS * 60 * 60 * 1000);
  }
  return computeCustomerDueAt(at, bufferHours);
}

function computeCustomerDueAt(at, bufferHours = DEFAULT_BUFFER_HOURS) {
  if (!at) return undefined;
  const agentAt = new Date(at);
  if (Number.isNaN(agentAt.getTime())) return undefined;

  const hours = Number.isFinite(Number(bufferHours))
    ? Number(bufferHours)
    : DEFAULT_BUFFER_HOURS;

  const due = new Date(agentAt.getTime() - hours * 60 * 60 * 1000);
  const p = londonParts(due);

  if (p.weekday === 6 || p.weekday === 0) {
    const daysBack = p.weekday === 6 ? 1 : 2;
    const friday = new Date(
      Date.UTC(p.year, p.month - 1, p.day - daysBack, 12, 0),
    );
    return londonWallTimeToDate(
      friday.getUTCFullYear(),
      friday.getUTCMonth() + 1,
      friday.getUTCDate(),
      17,
      0,
    );
  }

  return due;
}

// "Thu 10 Dec, 12:00"
function formatLondon(date, { withTime = true } = {}) {
  if (!date) return "";
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return "";
  const opts = {
    timeZone: TZ,
    weekday: "short",
    day: "numeric",
    month: "short",
  };
  if (withTime) {
    opts.hour = "2-digit";
    opts.minute = "2-digit";
    opts.hourCycle = "h23";
  }
  return new Intl.DateTimeFormat("en-GB", opts).format(d).replace(" at ", ", ");
}

// ---------------- WhatsApp ----------------

/**
 * Normalise a phone number for wa.me links (digits only, international, no +).
 * UK numbers starting 07 / 447 / +44 are handled; anything already
 * international (+233..., 00233...) is kept.
 */
function normaliseWhatsAppPhone(raw) {
  if (!raw) return "";
  let s = String(raw).trim();
  const hadPlus = s.startsWith("+");
  s = s.replace(/[^\d]/g, "");
  if (!s) return "";

  if (s.startsWith("00")) return s.slice(2);
  if (hadPlus) return s;
  if (s.startsWith("44")) return s.replace(/^440/, "44");
  if (s.startsWith("0")) return `44${s.slice(1)}`; // UK local
  return s;
}

/**
 * Build the customer-facing WhatsApp text for a booking.
 * @param {object} shipment  plain object (lean) or doc
 * @param {object} opts { customerName, signOff }
 */
function buildCustomerWhatsAppText(shipment, opts = {}) {
  const s = shipment || {};
  const ops = s.ops || {};
  const deadlines = Array.isArray(ops.deadlines) ? ops.deadlines : [];
  const find = (type) =>
    deadlines.find((d) => d && d.type === type && !d.completedAt);

  const fullName = (opts.customerName || s.shipper?.name || "").trim();
  const name =
    (opts.useFullName ? fullName : fullName.split(/\s+/)[0]) || "there";
  const signOff = opts.signOff || "Ellcworth Express";

  const size = s.cargo?.container?.size || "";
  const boxLine =
    ops.boxOnly === true
      ? " (box only)"
      : ops.boxOnly === false
        ? " (with haulage)"
        : "";

  const vessel = [s.vessel?.name, s.vessel?.voyage].filter(Boolean).join(" / ");
  const fcl = find("fcl_cutoff");
  const port =
    fcl?.location ||
    deadlines.find((d) => d?.location)?.location ||
    s.ports?.originPort ||
    "";

  const lines = [];
  lines.push(`Hi ${name}, your container is booked ✅`);
  lines.push("");
  lines.push(`Ref: ${s.referenceNo || ""}`);
  if (size) lines.push(`Container: ${size}${boxLine}`);
  if (ops.carrier) lines.push(`Carrier: ${ops.carrier}`);
  if (vessel) lines.push(`Vessel: ${vessel}`);
  if (port) lines.push(`Port: ${port}`);

  const asks = [];
  const si = find("si_cutoff");
  if (si) {
    asks.push(
      `Consignee & BL details by ${formatLondon(si.customerDueAt || si.at)}`,
    );
  }
  const vgm = find("vgm_cutoff");
  if (vgm) {
    asks.push(
      `VGM (gross weight of loaded box) by ${formatLondon(vgm.customerDueAt || vgm.at)}`,
    );
  }
  if (fcl && ops.boxOnly !== false) {
    const earliest = find("earliest_delivery");
    const due = formatLondon(fcl.customerDueAt || fcl.at);
    asks.push(
      earliest
        ? `Loaded box back at the port between ${formatLondon(earliest.at, { withTime: false })} and ${due} at the latest`
        : `Loaded box back at the port by ${due} at the latest`,
    );
  }

  if (asks.length) {
    lines.push("");
    lines.push("What we need from you:");
    asks.forEach((a, i) => lines.push(`${i + 1}. ${a}`));
  }

  if (fcl) {
    lines.push("");
    lines.push(
      `The terminal closes ${formatLondon(fcl.at)} – after that the box misses the vessel and extra charges apply.`,
    );
  }

  lines.push("");
  lines.push(
    opts.contactPhone
      ? `Any questions, call or text us on ${opts.contactPhone}.`
      : "Any questions, call or text us.",
  );
  lines.push(signOff);

  return lines.join("\n");
}

module.exports = {
  TZ,
  DEADLINE_TYPES,
  DEADLINE_LABELS,
  CUSTOMER_DEADLINE_TYPES,
  DEFAULT_BUFFER_HOURS,
  londonParts,
  londonWallTimeToDate,
  computeCustomerDueAt,
  computeCustomerDueForType,
  FCL_RETURN_BUFFER_HOURS,
  formatLondon,
  normaliseWhatsAppPhone,
  buildCustomerWhatsAppText,
};
