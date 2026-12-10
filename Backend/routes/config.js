const router = require("express").Router();
const {
  getPorts,
  createPort,
  updatePort,
  deletePort,
  getServiceTypes,
  createServiceType,
  updateServiceType,
  deleteServiceType,
  getCargoCategories,
  createCargoCategory,
  updateCargoCategory,
  deleteCargoCategory,
} = require("../controllers/config");
const { requireAuth, requireRole } = require("../middleware/auth");

// Reading the lists stays open (booking forms use them); changing them is admin-only
const adminOnly = [requireAuth, requireRole("admin")];

// If you have auth middleware, you can plug it in here:
// const { verifyTokenAndAdmin } = require("../middleware/verifyToken");
// then wrap the handlers, e.g. router.get("/ports", verifyTokenAndAdmin, getPorts);

// PORTS
router.get("/ports", getPorts);
router.post("/ports", ...adminOnly, createPort);
router.put("/ports/:id", ...adminOnly, updatePort);
router.delete("/ports/:id", ...adminOnly, deletePort);

// SERVICE TYPES
router.get("/service-types", getServiceTypes);
router.post("/service-types", ...adminOnly, createServiceType);
router.put("/service-types/:id", ...adminOnly, updateServiceType);
router.delete("/service-types/:id", ...adminOnly, deleteServiceType);

// CARGO CATEGORIES
router.get("/cargo-categories", getCargoCategories);
router.post("/cargo-categories", ...adminOnly, createCargoCategory);
router.put("/cargo-categories/:id", ...adminOnly, updateCargoCategory);
router.delete("/cargo-categories/:id", ...adminOnly, deleteCargoCategory);

module.exports = router;
