const CalendarEvent = require("../models/CalendarEvent");
const Shipment = require("../models/Shipment");
const CarrierSailing = require("../models/CarrierSailing");
const { bookingsBySailing } = require("./schedules");
const { createLog } = require("../utils/createLog");

// --- helpers ---
const asStr = (v, fallback = "") => String(v ?? fallback).trim();

function normLower(v, fallback) {
  const s = asStr(v, fallback);
  return s ? s.toLowerCase() : "";
}

function toYmd(d) {
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toISOString().slice(0, 10);
}

function toHm(d) {
  const dt = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toISOString().slice(11, 16);
}

function parseYmdHmToDate(dateStr, timeStr) {
  const d = asStr(dateStr);
  const t = asStr(timeStr);
  if (!d) return null;
  const iso = t ? `${d}T${t}:00.000Z` : `${d}T00:00:00.000Z`;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  return dt;
}

function icsEscape(s) {
  return String(s ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function toICSDateTimeUTC(dt) {
  const yyyy = String(dt.getUTCFullYear());
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  const hh = String(dt.getUTCHours()).padStart(2, "0");
  const mi = String(dt.getUTCMinutes()).padStart(2, "0");
  const ss = String(dt.getUTCSeconds()).padStart(2, "0");
  return `${yyyy}${mm}${dd}T${hh}${mi}${ss}Z`;
}

function toICSDateValue(ymd) {
  return String(ymd || "").replaceAll("-", "");
}

function addDaysYmd(ymd, days) {
  const dt = new Date(`${ymd}T00:00:00.000Z`);
  if (Number.isNaN(dt.getTime())) return "";
  dt.setUTCDate(dt.getUTCDate() + Number(days || 0));
  return dt.toISOString().slice(0, 10);
}

async function listEvents(req, res) {
  try {
    const from = asStr(req.query.from, "0000-01-01");
    const to = asStr(req.query.to, "9999-12-31");

    const items = await CalendarEvent.find({
      date: { $gte: from, $lte: to },
    }).sort({ date: 1, time: 1 });

    return res.json(items);
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Failed to list events", error: err.message });
  }
}

async function createEvent(req, res) {
  try {
    const body = req.body || {};

    const title = asStr(body.title);
    const date = asStr(body.date);
    const tag = asStr(body.tag, "Operations");
    const meta = asStr(body.meta);

    const shipmentId = body.shipmentId || null;
    const time = asStr(body.time);

    const kind = normLower(body.kind, "event"); // event|milestone|reminder|task|holiday
    const source = normLower(body.source, shipmentId ? "shipment" : "manual"); // manual|shipment|holiday

    if (!title || !date) {
      return res.status(400).json({ message: "title and date are required" });
    }

    const createdBy = req.user?.id || null;

    const event = await CalendarEvent.create({
      title,
      date,
      time,
      tag,
      meta,
      shipmentId,
      createdBy,
      source,
      kind,
    });

    // Best-effort logging (never blocks)
    const logResult = await createLog(req, {
      type: "calendar",
      action: "Created calendar event",
      ref: event._id.toString(),
      meta: {
        title,
        date,
        time,
        tag,
        kind,
        source,
        shipmentId: shipmentId || "",
      },
    });

    return res.status(201).json({
      ...event.toObject(),
      _log: logResult?.ok ? undefined : logResult,
    });
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Failed to create event", error: err.message });
  }
}

async function updateEvent(req, res) {
  try {
    const id = req.params.id;
    const body = req.body || {};

    const patch = {};
    if (body.title !== undefined) patch.title = asStr(body.title);
    if (body.date !== undefined) patch.date = asStr(body.date);
    if (body.time !== undefined) patch.time = asStr(body.time);
    if (body.tag !== undefined) patch.tag = asStr(body.tag, "Operations");
    if (body.meta !== undefined) patch.meta = asStr(body.meta);
    if (body.shipmentId !== undefined)
      patch.shipmentId = body.shipmentId || null;
    if (body.source !== undefined)
      patch.source = normLower(body.source, "manual");
    if (body.kind !== undefined) patch.kind = normLower(body.kind, "event");

    const updated = await CalendarEvent.findByIdAndUpdate(id, patch, {
      new: true,
    });
    if (!updated) return res.status(404).json({ message: "Event not found" });

    await createLog(req, {
      type: "calendar",
      action: "Updated calendar event",
      ref: updated._id.toString(),
      meta: { patch },
    });

    return res.json(updated);
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Failed to update event", error: err.message });
  }
}

async function deleteEvent(req, res) {
  try {
    const id = req.params.id;
    const removed = await CalendarEvent.findByIdAndDelete(id);
    if (!removed) return res.status(404).json({ message: "Event not found" });

    await createLog(req, {
      type: "calendar",
      action: "Deleted calendar event",
      ref: id,
      meta: { title: removed.title, date: removed.date, time: removed.time },
    });

    return res.json({ ok: true });
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Failed to delete event", error: err.message });
  }
}

/**
 * Sync from shipments:
 * - shippingDate => ETD milestone
 * - eta => ETA milestone
 * - auto docs-check reminder (7 days before shippingDate) if shippingDate exists
 *
 * De-dupe rule:
 * - same shipmentId + kind + title + date + time + source=shipment
 */
async function syncFromShipments(req, res) {
  try {
    const shipments = await Shipment.find({ isDeleted: false })
      .select("_id referenceNo mode ports shippingDate eta")
      .sort({ createdAt: -1 })
      .limit(500);

    let createdCount = 0;

    for (const sh of shipments) {
      const ref = sh.referenceNo || "ELX";

      const origin = sh?.ports?.originPort
        ? ` (${sh.ports.originPort} → ${sh.ports.destinationPort})`
        : "";

      const candidates = [];

      if (sh.shippingDate) {
        const d = toYmd(sh.shippingDate);
        const t = toHm(sh.shippingDate);
        if (d) {
          candidates.push({
            title: `ETD — ${ref}${origin}`,
            date: d,
            time: t,
            tag: "Sea freight",
            meta: "Auto from Shipment.shippingDate",
            shipmentId: sh._id,
            source: "shipment",
            kind: "milestone",
          });

          // Docs check reminder: 7 days before ETD
          const docsDt = new Date(
            new Date(sh.shippingDate).getTime() - 7 * 24 * 3600 * 1000
          );
          const docsD = toYmd(docsDt);
          if (docsD) {
            candidates.push({
              title: `Docs check — ${ref}`,
              date: docsD,
              time: "",
              tag: "Compliance",
              meta: "Auto reminder: verify V5C/ID/invoice/consignee details",
              shipmentId: sh._id,
              source: "shipment",
              kind: "reminder",
            });
          }
        }
      }

      if (sh.eta) {
        const d = toYmd(sh.eta);
        const t = toHm(sh.eta);
        if (d) {
          candidates.push({
            title: `ETA — ${ref}${origin}`,
            date: d,
            time: t,
            tag: "Sea freight",
            meta: "Auto from Shipment.eta",
            shipmentId: sh._id,
            source: "shipment",
            kind: "milestone",
          });
        }
      }

      for (const ev of candidates) {
        const exists = await CalendarEvent.findOne({
          shipmentId: ev.shipmentId,
          source: ev.source,
          kind: ev.kind,
          title: ev.title,
          date: ev.date,
          time: ev.time,
        });

        if (!exists) {
          await CalendarEvent.create({
            ...ev,
            createdBy: req.user?.id || null,
          });
          createdCount += 1;
        }
      }
    }

    await createLog(req, {
      type: "calendar",
      action: "Synced calendar from shipments",
      ref: "sync",
      meta: { createdCount, scanned: shipments.length },
    });

    return res.json({
      ok: true,
      createdCount,
      scanned: shipments.length,
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      message: "Sync failed",
      error: err.message,
    });
  }
}

/**
 * Export iCal (.ics)
 * Query: ?from=YYYY-MM-DD&to=YYYY-MM-DD
 *
 * Change:
 * - kind === "reminder" OR "task" exports as ALL-DAY (VALUE=DATE, DTEND next day)
 * - others export as DATE-TIME (UTC)
 */
async function exportIcal(req, res) {
  try {
    const from = asStr(req.query.from, "0000-01-01");
    const to = asStr(req.query.to, "9999-12-31");

    const items = await CalendarEvent.find({
      date: { $gte: from, $lte: to },
    }).sort({ date: 1, time: 1 });

    const lines = [];
    lines.push("BEGIN:VCALENDAR");
    lines.push("VERSION:2.0");
    lines.push("PRODID:-//Ellcworth Express//ELX Admin Calendar//EN");
    lines.push("CALSCALE:GREGORIAN");
    lines.push("METHOD:PUBLISH");

    for (const e of items) {
      if (!e?.date) continue;

      lines.push("BEGIN:VEVENT");
      lines.push(`UID:${icsEscape(String(e._id))}@ellcworth.local`);
      lines.push(`DTSTAMP:${toICSDateTimeUTC(new Date())}`);

      const kind = String(e.kind || "").toLowerCase();
      const isAllDay = kind === "reminder" || kind === "task";

      if (isAllDay) {
        const dStart = toICSDateValue(e.date);
        const dEnd = toICSDateValue(addDaysYmd(e.date, 1));

        if (!dStart || !dEnd) {
          lines.push("END:VEVENT");
          continue;
        }

        lines.push(`DTSTART;VALUE=DATE:${dStart}`);
        lines.push(`DTEND;VALUE=DATE:${dEnd}`);
      } else {
        const dt = parseYmdHmToDate(e.date, e.time);
        if (!dt) {
          lines.push("END:VEVENT");
          continue;
        }
        lines.push(`DTSTART:${toICSDateTimeUTC(dt)}`);
      }

      lines.push(`SUMMARY:${icsEscape(e.title)}`);
      if (e.meta) lines.push(`DESCRIPTION:${icsEscape(e.meta)}`);
      lines.push("END:VEVENT");
    }

    lines.push("END:VCALENDAR");

    res.setHeader("Content-Type", "text/calendar; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="ellcworth.ics"'
    );
    return res.send(lines.join("\r\n"));
  } catch (err) {
    return res
      .status(500)
      .json({ message: "Failed to export iCal", error: err.message });
  }
}

/**
 * Open-source holidays feed proxy (no key)
 */
async function listHolidays(req, res) {
  try {
    const country = asStr(req.query.country, "GB").toUpperCase();
    const year = Number(req.query.year || new Date().getFullYear());
    const url = `https://date.nager.at/api/v3/PublicHolidays/${year}/${country}`;

    const r = await fetch(url);
    if (!r.ok) {
      return res.status(502).json({
        ok: false,
        message: "Holiday provider error",
        status: r.status,
      });
    }

    const data = await r.json();

    const items = data.map((h) => ({
      _id: `holiday-${country}-${h.date}`,
      title: `Holiday — ${h.localName}`,
      date: h.date,
      time: "",
      tag: "Holiday",
      meta: h.name,
      shipmentId: null,
      createdBy: null,
      source: "holiday",
      kind: "holiday",
    }));

    return res.json({ ok: true, items });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      message: "Failed to fetch holidays",
      error: err.message,
    });
  }
}

// ---------------- LIVE FEED (shipments + deadlines + manual events + holidays) ----------------

const FEED_TZ = "Europe/London";
const DEADLINE_NAMES = {
  si_cutoff: "SI / BL cut-off",
  vgm_cutoff: "VGM cut-off",
  earliest_delivery: "Earliest box delivery",
  fcl_cutoff: "FCL delivery cut-off",
  vessel_eta: "Vessel ETA (UK port)",
  other: "Deadline",
};
// Cut-offs someone must act on; the rest (earliest delivery, vessel ETA) are information
const ACTION_DEADLINES = ["si_cutoff", "vgm_cutoff", "fcl_cutoff", "other"];
const CUSTOMER_ASK = {
  si_cutoff: "BL / consignee details due",
  vgm_cutoff: "VGM weight due",
  fcl_cutoff: "Loaded box due back",
};

// Date -> { ymd, hm } in London time (BST/GMT aware)
function londonYmdHm(value) {
  const dt = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(dt.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: FEED_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(dt);
  const g = (t) => parts.find((p) => p.type === t)?.value || "";
  const hm = `${g("hour")}:${g("minute")}`;
  return { ymd: `${g("year")}-${g("month")}-${g("day")}`, hm: hm === "00:00" ? "" : hm };
}

const holidayCache = new Map(); // "GB-2026" -> items
async function fetchHolidays(country, year) {
  const key = `${country}-${year}`;
  if (holidayCache.has(key)) return holidayCache.get(key);
  try {
    const r = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${year}/${country}`);
    if (!r.ok) return [];
    const data = await r.json();
    const items = (Array.isArray(data) ? data : []).map((h) => ({
      id: `holiday-${country}-${h.date}`,
      date: h.date,
      time: "",
      title: `${country === "GH" ? "Ghana" : "UK"} holiday – ${h.localName}`,
      category: "holiday",
      source: "holiday",
      country,
    }));
    holidayCache.set(key, items);
    return items;
  } catch {
    return [];
  }
}

/**
 * GET /admin/calendar/feed?from=YYYY-MM-DD&to=YYYY-MM-DD&holidays=GB,GH
 * Everything the ops team needs on one timeline, read live from shipments.
 */
async function getFeed(req, res) {
  try {
    const from = asStr(req.query.from);
    const to = asStr(req.query.to);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
      return res.status(400).json({ message: "from and to must be YYYY-MM-DD, from <= to" });
    }
    // Pad by a day each side so London/UTC differences never drop an item
    const start = new Date(`${addDaysYmd(from, -1)}T00:00:00.000Z`);
    const end = new Date(`${addDaysYmd(to, 2)}T00:00:00.000Z`);
    const inRange = { $gte: start, $lt: end };

    const shipments = await Shipment.find({
      isDeleted: { $ne: true },
      status: { $ne: "cancelled" },
      $or: [
        { shippingDate: inRange },
        { eta: inRange },
        { "ops.requestedAt": inRange },
        { "ops.deadlines.at": inRange },
        { "ops.deadlines.customerDueAt": inRange },
      ],
    })
      .select("referenceNo mode serviceType status shippingDate eta ports ops shipper consignee customer")
      .populate("customer", "fullname")
      .lean();

    const now = Date.now();
    const items = [];
    const push = (date, base) => {
      const t = londonYmdHm(date);
      if (!t || t.ymd < from || t.ymd > to) return;
      items.push({ date: t.ymd, time: t.hm, ...base });
    };

    for (const s of shipments) {
      const ref = s.referenceNo || "ELX";
      const air = s.serviceType === "air_freight" || /air/i.test(String(s.mode || ""));
      const route = [s.ports?.originPort, s.ports?.destinationPort].filter(Boolean).join(" → ");
      const common = {
        shipmentId: String(s._id),
        referenceNo: ref,
        customer: s.customer?.fullname || s.shipper?.name || "",
        route,
        mode: air ? "air" : "sea",
        shipmentStatus: s.status,
        source: "shipment",
      };

      if (s.shippingDate) {
        push(s.shippingDate, {
          ...common,
          id: `${s._id}-etd`,
          title: `${air ? "Departs" : "Sails"} – ${ref}`,
          category: "milestone",
        });
      }
      if (s.eta) {
        push(s.eta, { ...common, id: `${s._id}-eta`, title: `ETA – ${ref}`, category: "milestone" });
      }
      if (s.ops?.requestedAt) {
        push(s.ops.requestedAt, {
          ...common,
          id: `${s._id}-box`,
          title: `Empty box to customer – ${ref}`,
          category: "milestone",
        });
      }
      for (const dl of s.ops?.deadlines || []) {
        if (!dl?.at) continue;
        const done = Boolean(dl.completedAt);
        const actionable = ACTION_DEADLINES.includes(dl.type);
        const dlId = String(dl._id || `${dl.type}-${dl.at}`);
        push(dl.at, {
          ...common,
          id: `${s._id}-dl-${dlId}`,
          title: `${DEADLINE_NAMES[dl.type] || "Deadline"} – ${ref}`,
          category: actionable ? "deadline" : "milestone",
          location: dl.location || "",
          done: actionable ? done : false,
          overdue: actionable && !done && new Date(dl.at).getTime() < now,
        });
        if (dl.customerDueAt && CUSTOMER_ASK[dl.type]) {
          push(dl.customerDueAt, {
            ...common,
            id: `${s._id}-cd-${dlId}`,
            title: `Customer: ${CUSTOMER_ASK[dl.type]} – ${ref}`,
            category: "customer_due",
            done,
            overdue: !done && new Date(dl.customerDueAt).getTime() < now,
          });
        }
      }
    }

    // Carrier sailings (published schedules, e.g. Hapag-Lloyd London Gateway -> Tema)
    const sailings = await CarrierSailing.find({ departure: inRange }).sort({ departure: 1 }).lean();
    const bookings = sailings.length ? await bookingsBySailing(sailings) : new Map();
    for (const s of sailings) {
      const vessel = `${s.vesselName}${s.voyage ? ` ${s.voyage}` : ""}`;
      const ours = bookings.get(String(s._id)) || [];
      const recent = s.lastChangeAt && now - new Date(s.lastChangeAt).getTime() < 7 * 24 * 60 * 60 * 1000;
      push(s.departure, {
        id: `sailing-${s._id}`,
        title: `${s.status === "removed" ? "Dropped: " : recent ? "Changed: " : ""}${s.carrierName || s.carrier} – ${vessel} sails`,
        category: "sailing",
        source: "carrier",
        route: `${s.fromName || s.from} → ${s.toName || s.to}`,
        sailing: {
          carrier: s.carrierName || s.carrier,
          vessel: s.vesselName,
          voyage: s.voyage,
          service: [s.serviceCode, s.serviceName].filter(Boolean).join(" "),
          departure: s.departure,
          arrival: s.arrival,
          transitDays: s.transitDays,
          transhipPorts: s.transhipPorts || [],
          cutOffs: s.cutOffs || [],
          changes: (s.changes || []).slice(-5),
          status: s.status,
          bookings: ours,
        },
        changed: Boolean(recent),
        overdue: false,
      });
    }

    // Manual events (old copies made by "Sync from shipments" are left out:
    // the live items above replace them)
    const manual = await CalendarEvent.find({
      date: { $gte: from, $lte: to },
      source: { $ne: "shipment" },
    })
      .sort({ date: 1, time: 1 })
      .lean();
    for (const e of manual) {
      items.push({
        id: String(e._id),
        date: e.date,
        time: e.time || "",
        title: e.title,
        meta: e.meta || "",
        tag: e.tag || "Operations",
        category: "event",
        source: "manual",
        shipmentId: e.shipmentId ? String(e.shipmentId) : null,
        editable: true,
      });
    }

    // Public holidays (UK and/or Ghana) only when asked for
    const wanted = asStr(req.query.holidays)
      .toUpperCase()
      .split(",")
      .map((c) => c.trim())
      .filter((c) => c === "GB" || c === "GH");
    const years = [...new Set([Number(from.slice(0, 4)), Number(to.slice(0, 4))])];
    for (const c of wanted) {
      for (const y of years) {
        for (const h of await fetchHolidays(c, y)) {
          if (h.date >= from && h.date <= to) items.push(h);
        }
      }
    }

    items.sort((a, b) =>
      a.date === b.date
        ? (a.time || "99:99").localeCompare(b.time || "99:99")
        : a.date.localeCompare(b.date),
    );

    return res.json({ from, to, items });
  } catch (err) {
    console.error("Calendar feed error:", err);
    return res.status(500).json({ message: "Failed to load calendar", error: err.message });
  }
}

module.exports = {
  getFeed,
  listEvents,
  createEvent,
  updateEvent,
  deleteEvent,
  syncFromShipments,
  exportIcal,
  listHolidays,
};
