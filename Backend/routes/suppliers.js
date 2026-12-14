const express = require("express");
const { requireAuth, requireRole } = require("../middleware/auth");
const { listSuppliers, createSupplier, updateSupplier, deleteSupplier, importFromJobs } = require("../controllers/suppliers");

const router = express.Router();
const admin = [requireAuth, requireRole("admin")];

// /api/v1/suppliers  (admin only - these are the companies ELX pays)
router.get("/", ...admin, listSuppliers);
router.post("/", ...admin, createSupplier);
router.post("/import-from-jobs", ...admin, importFromJobs);
router.put("/:id", ...admin, updateSupplier);
router.delete("/:id", ...admin, deleteSupplier);

module.exports = router;
