const express = require("express");
const { requireAuth, requireRole } = require("../middleware/auth");
const { listSchedules, refreshSchedules } = require("../controllers/schedules");

const router = express.Router();

// GET  /api/v1/admin/schedules          upcoming carrier sailings + which carriers are connected
// POST /api/v1/admin/schedules/refresh  fetch from the carriers now
router.get("/", requireAuth, requireRole("admin"), listSchedules);
router.post("/refresh", requireAuth, requireRole("admin"), refreshSchedules);

module.exports = router;
