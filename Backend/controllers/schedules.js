// Backend/controllers/schedules.js
// Carrier sailing schedules: list, refresh now, and the nightly refresh.

const CarrierSailing = require("../models/CarrierSailing");
const Setting = require("../models/Setting");
const Shipment = require("../models/Shipment");
const { syncSchedules, DEFAULT_LANES } = require("../utils/schedules/sync");
const { carrierStatus } = require("../utils/schedules/carriers");
const { londonParts } = require("../utils/bookingOps");

const DAY = 24 * 60 * 60 * 1000;
const RUN_HOUR = 5; // London time

async function runSync(trigger = "schedule") {
  const results = await syncSchedules({ lanes: DEFAULT_LANES });
  await Setting.updateOne(
    {},
    { $set: { "schedules.lastRunAt": new Date(), "schedules.lastResults": results, "schedules.lastTrigger": trigger } },
    { upsert: true },
  );
  return results;
}

/** Bookings on a vessel, matched by vessel name (and voyage when we have one). */
async function bookingsBySailing(sailings) {
  const names = [...new Set(sailings.map((s) => String(s.vesselName || "").trim()).filter((n) => n && n !== "TBC"))];
  if (!names.length) return new Map();
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const shipments = await Shipment.find({
    isDeleted: { $ne: true },
    status: { $nin: ["cancelled", "delivered"] },
    "vessel.name": { $in: names.map((n) => new RegExp(`^\\s*${esc(n)}\\s*$`, "i")) },
  })
    .select("referenceNo vessel status")
    .lean();
  const map = new Map();
  for (const s of sailings) {
    const hits = shipments.filter(
      (sh) =>
        String(sh.vessel?.name || "").trim().toLowerCase() === String(s.vesselName || "").toLowerCase() &&
        (!sh.vessel?.voyage || !s.voyage || String(sh.vessel.voyage).trim().toUpperCase() === String(s.voyage).toUpperCase()),
    );
    map.set(String(s._id), hits.map((h) => ({ id: String(h._id), referenceNo: h.referenceNo })));
  }
  return map;
}

/** GET /admin/schedules?weeks=10 - upcoming sailings + carrier status */
async function listSchedules(req, res) {
  try {
    const weeks = Math.min(26, Math.max(1, Number(req.query.weeks) || 10));
    const now = new Date();
    const sailings = await CarrierSailing.find({
      departure: { $gte: new Date(now.getTime() - 2 * DAY), $lte: new Date(now.getTime() + weeks * 7 * DAY) },
    })
      .sort({ departure: 1 })
      .lean();
    const bookings = await bookingsBySailing(sailings);
    const settings = await Setting.findOne().select("schedules").lean();
    return res.status(200).json({
      lanes: DEFAULT_LANES,
      carriers: carrierStatus(),
      lastRunAt: settings?.schedules?.lastRunAt || null,
      lastResults: settings?.schedules?.lastResults || [],
      sailings: sailings.map((s) => ({ ...s, bookings: bookings.get(String(s._id)) || [] })),
    });
  } catch (err) {
    console.error("List schedules error:", err);
    return res.status(500).json({ message: "Couldn't load schedules" });
  }
}

/** POST /admin/schedules/refresh - fetch now */
async function refreshSchedules(req, res) {
  try {
    const results = await runSync("manual");
    return res.status(200).json({ results });
  } catch (err) {
    console.error("Refresh schedules error:", err);
    return res.status(500).json({ message: "Couldn't refresh schedules", error: err.message });
  }
}

/**
 * Nightly refresh after 05:00 London. Checks every 30 minutes and catches up
 * if the server was asleep. Does nothing until a carrier is connected.
 */
let started = false;
function startScheduleSync() {
  if (started || String(process.env.SCHEDULES_ENABLED || "true").toLowerCase() === "false") return;
  started = true;
  const tick = async () => {
    try {
      if (!carrierStatus().some((c) => c.connected)) return;
      const p = londonParts(new Date());
      const today = `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
      if (p.hour < RUN_HOUR) return;
      const claim = await Setting.updateOne(
        { "schedules.lastRunDate": { $ne: today } },
        { $set: { "schedules.lastRunDate": today } },
      );
      if (!claim.modifiedCount) return;
      const results = await runSync("schedule");
      console.log("🚢 Schedules refreshed:", JSON.stringify(results));
    } catch (err) {
      console.error("Schedule sync error:", err.message);
    }
  };
  setTimeout(tick, 60 * 1000);
  setInterval(tick, 30 * 60 * 1000).unref();
  console.log("🚢 Schedule sync started");
}

module.exports = { listSchedules, refreshSchedules, startScheduleSync, runSync, bookingsBySailing };
