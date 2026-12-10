const express = require("express");
const { requireAuth, requireRole } = require("../middleware/auth");
const { listReminders, markReminder, sendDigestNow } = require("../controllers/reminders");

const router = express.Router();

// GET  /api/v1/admin/reminders          today's reminders + digest settings
// POST /api/v1/admin/reminders/mark     { key, action: sent|done|snoozed, days? }
// POST /api/v1/admin/reminders/digest   send the morning email now
router.get("/", requireAuth, requireRole("admin"), listReminders);
router.post("/mark", requireAuth, requireRole("admin"), markReminder);
router.post("/digest", requireAuth, requireRole("admin"), sendDigestNow);

module.exports = router;
