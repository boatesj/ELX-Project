const Shipment = require("../models/Shipment");
const ReminderLog = require("../models/ReminderLog");
const Setting = require("../models/Setting");
const { buildReminders, buildDigestEmail, sailingChangeReminders } = require("../utils/reminders");
const { dispatchMail } = require("../utils/dispatchMail");
const { londonParts } = require("../utils/bookingOps");
const Supplier = require("../models/Supplier");
const CarrierSailing = require("../models/CarrierSailing");
const { bookingsBySailing } = require("./schedules");

const DAY = 24 * 60 * 60 * 1000;

/** Keys to hide: sent/done, or snoozed and still asleep. */
async function doneKeySet(now = new Date()) {
  const logs = await ReminderLog.find({}).select("key action snoozeUntil").lean();
  return new Set(
    logs.filter((l) => l.action !== "snoozed" || (l.snoozeUntil && new Date(l.snoozeUntil) > now)).map((l) => l.key),
  );
}

async function loadCandidates() {
  const since = new Date(Date.now() - 150 * DAY);
  return Shipment.find({
    isDeleted: { $ne: true },
    status: { $ne: "cancelled" },
    $or: [
      { status: { $nin: ["delivered"] } },
      { paymentStatus: { $ne: "paid" }, updatedAt: { $gte: since } },
      { "finance.costs": { $elemMatch: { paidAt: null } }, updatedAt: { $gte: since } },
    ],
  })
    .select(
      "+finance referenceNo status paymentStatus serviceType mode pickup.date shippingDate updatedAt createdAt quote.sentAt quote.total quote.currency charges ops.deadlines ops.boxOnly ops.requestedAt ops.checklist ops.agentQueries ops.blNumber ops.ucr cargo.container isDeleted shipper.name shipper.phone customer",
    )
    .populate("customer", "fullname phone email accountType contactPerson")
    .lean();
}

/** Today's reminders (shared by the page and the morning email). */
async function currentReminders(now = new Date()) {
  const [shipments, done, suppliers, sailings] = await Promise.all([
    loadCandidates(),
    doneKeySet(now),
    Supplier.find({}).select("name nameKey paymentTerm phone").lean(),
    // Carrier schedule changes in the last 3 days, for sailings not yet gone
    CarrierSailing.find({
      lastChangeAt: { $gte: new Date(now.getTime() - 3 * DAY) },
      departure: { $gte: new Date(now.getTime() - DAY) },
    }).lean(),
  ]);
  const bookings = sailings.length ? await bookingsBySailing(sailings) : new Map();
  return buildReminders(shipments, now, done, suppliers, sailingChangeReminders(sailings, bookings));
}

/** GET /admin/reminders */
async function listReminders(req, res) {
  try {
    const reminders = await currentReminders();
    const settings = await Setting.findOne().select("notifications").lean();
    return res.status(200).json({
      reminders,
      digest: {
        time: settings?.notifications?.digestTime || "08:30",
        lastSentDate: settings?.notifications?.lastDigestDate || null,
        to: digestRecipient(settings),
      },
    });
  } catch (err) {
    console.error("List reminders error:", err);
    return res.status(500).json({ message: "Failed to load reminders" });
  }
}

/** POST /admin/reminders/mark  { key, action: sent|done|snoozed, days? } */
async function markReminder(req, res) {
  try {
    const { key, action, days } = req.body || {};
    if (!key || !/^[a-f0-9]{24}:(cutoff|payment|quote|supplier|checklist|sailing):/.test(String(key))) {
      return res.status(400).json({ message: "Unknown reminder" });
    }
    if (!["sent", "done", "snoozed"].includes(action)) return res.status(400).json({ message: "Unknown action" });
    const kind = String(key).split(":")[1];
    const snoozeDays = Math.min(30, Math.max(1, Number(days) || 1));
    await ReminderLog.findOneAndUpdate(
      { key },
      {
        key,
        shipment: String(key).split(":")[0],
        kind,
        action,
        snoozeUntil: action === "snoozed" ? new Date(Date.now() + snoozeDays * DAY) : undefined,
        by: req.user?.id,
        at: new Date(),
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("Mark reminder error:", err);
    return res.status(500).json({ message: "Failed to update reminder" });
  }
}

function digestRecipient(settings) {
  return (
    process.env.DIGEST_EMAIL ||
    process.env.ADMIN_EMAIL ||
    settings?.notifications?.replyTo ||
    "support@ellcworth.com"
  );
}

/** Send the morning email now. Used by the scheduler and by "Send me today's email". */
async function sendDigest({ force = false } = {}) {
  const settings = (await Setting.findOne().lean()) || {};
  const reminders = await currentReminders();
  if (!reminders.length && !force && String(process.env.DIGEST_SEND_EMPTY || "false") !== "true") {
    return { sent: false, count: 0, reason: "nothing to chase" };
  }
  const adminUrl = (process.env.ADMIN_URL || "https://admin.ellcworth.com").split(",")[0].trim().replace(/\/$/, "");
  const { subject, html, text } = buildDigestEmail(reminders, { adminUrl });
  const to = digestRecipient(settings);
  await dispatchMail({ to, subject, html, text });
  return { sent: true, count: reminders.length, to };
}

/** POST /admin/reminders/digest  (send today's email now) */
async function sendDigestNow(req, res) {
  try {
    const r = await sendDigest({ force: true });
    return res.status(200).json(r);
  } catch (err) {
    console.error("Send digest error:", err);
    return res.status(500).json({ message: "Failed to send the email", error: err.message });
  }
}

/**
 * Background scheduler: every 10 minutes, if it's past the digest time in
 * London and today's email hasn't gone, send it. Works even if the server was
 * asleep at digest time - it catches up on the first check after waking.
 */
let schedulerStarted = false;
function startReminderScheduler() {
  if (schedulerStarted || String(process.env.REMINDERS_ENABLED || "true").toLowerCase() === "false") return;
  schedulerStarted = true;

  const tick = async () => {
    try {
      const now = new Date();
      const p = londonParts(now);
      const today = `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
      const settings = await Setting.findOne().select("notifications").lean();
      const [hh, mm] = String(settings?.notifications?.digestTime || "08:30").split(":").map(Number);
      const due = p.hour > hh || (p.hour === hh && p.minute >= (mm || 0));
      if (!due || settings?.notifications?.lastDigestDate === today) return;
      if (p.weekday === 0) return; // no Sunday email

      // Claim today first so two servers can't both send
      const claim = await Setting.updateOne(
        { "notifications.lastDigestDate": { $ne: today } },
        { $set: { "notifications.lastDigestDate": today } },
      );
      if (!claim.modifiedCount) return;
      const r = await sendDigest();
      console.log("📬 Reminder digest:", r);
    } catch (err) {
      console.error("Reminder scheduler error:", err.message);
    }
  };

  setTimeout(tick, 30 * 1000); // shortly after start-up
  setInterval(tick, 10 * 60 * 1000).unref();
  console.log("⏰ Reminder scheduler started");
}

module.exports = { listReminders, markReminder, sendDigestNow, sendDigest, currentReminders, startReminderScheduler };
