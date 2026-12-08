const express = require("express");
const {
  createUser,
  deleteUser,
  getAllUsers,
  getUserById,
  updateUser,
  restoreUser,
} = require("../controllers/user");
const { requireAuth, requireAdmin } = require("../middleware/auth");

const router = express.Router();

// Phase 3B hardening: Users API is admin-only (canonical contract)
router.post("/", requireAuth, requireAdmin, createUser);
router.get("/", requireAuth, requireAdmin, getAllUsers);
router.get("/:id", requireAuth, requireAdmin, getUserById);
router.put("/:id", requireAuth, requireAdmin, updateUser);
router.delete("/:id", requireAuth, requireAdmin, deleteUser);
router.patch("/:id/restore", requireAuth, requireAdmin, restoreUser);

// Agreed rate — admin sets/clears on a customer account
router.patch("/:id/agreed-rate", requireAuth, requireAdmin, async (req, res) => {
  try {
    const { amount, currency, description, validUntil, setBy, clear } = req.body;
    const User = require("../models/User");

    const update = clear
      ? { agreedRate: { amount: null, currency: "GBP", description: "", validUntil: null, setBy: "", setAt: null } }
      : { agreedRate: { amount, currency: currency || "GBP", description: description || "", validUntil: validUntil || null, setBy: setBy || "Admin", setAt: new Date() } };

    const user = await User.findByIdAndUpdate(req.params.id, { $set: update }, { new: true, select: "-password" });
    if (!user) return res.status(404).json({ message: "User not found." });
    return res.status(200).json({ message: clear ? "Agreed rate cleared." : "Agreed rate saved.", user });
  } catch (err) {
    console.error("agreed-rate patch error:", err);
    return res.status(500).json({ message: "Server error.", error: err.message });
  }
});

/**
 * GET /users/:id/shipments/pdf  (admin)
 * PDF of every shipment for this customer: active first, then delivered/cancelled.
 */
router.get("/:id/shipments/pdf", requireAuth, requireAdmin, async (req, res) => {
  try {
    const mongoose = require("mongoose");
    const User = require("../models/User");
    const Shipment = require("../models/Shipment");
    const Setting = require("../models/Setting");
    const { generateCustomerShipmentsPdf } = require("../utils/generateCustomerShipmentsPdf");

    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ ok: false, message: "Invalid user id" });
    }

    const customer = await User.findById(id).select("-password").lean();
    if (!customer) {
      return res.status(404).json({ ok: false, message: "Customer not found" });
    }

    const shipments = await Shipment.find({ customer: id, isDeleted: { $ne: true } })
      .select("referenceNo mode cargo.container.size ports status shippingDate createdAt ops.agentBookingRef")
      .lean();
    const settings = (await Setting.findOne().lean()) || {};

    const pdf = await generateCustomerShipmentsPdf(customer, shipments, settings);
    const safeName = String(customer.fullname || "customer")
      .replace(/[^A-Za-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");

    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="ELX-Shipments-${safeName}.pdf"`,
      "Content-Length": pdf.length,
    });
    return res.end(pdf);
  } catch (err) {
    console.error("Customer shipments PDF error:", err);
    return res.status(500).json({ ok: false, message: "Failed to generate PDF", error: err.message });
  }
});

module.exports = router;
