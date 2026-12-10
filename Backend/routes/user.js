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
      .select("referenceNo mode cargo.container.size ports status shippingDate createdAt bookedAt ops.agentBookingRef")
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

/**
 * POST /users/:id/login-link  (admin)
 * Creates a 7-day, single-use "set your password" link for a customer and the
 * WhatsApp message to send it. Returns { url, phone, text, whatsappUrl, expiresAt }.
 */
router.post("/:id/login-link", requireAuth, requireAdmin, async (req, res) => {
  try {
    const mongoose = require("mongoose");
    const User = require("../models/User");
    const LoginLink = require("../models/LoginLink");
    const { passwordFingerprint } = require("../controllers/auth");
    const { normaliseWhatsAppPhone } = require("../utils/bookingOps");
    const { createLog } = require("../utils/createLog");

    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({ ok: false, message: "Invalid user id" });
    }

    const user = await User.findById(id).select("+password");
    if (!user || user.isDeleted) {
      return res.status(404).json({ ok: false, message: "Customer not found" });
    }
    if (!user.email) {
      return res.status(400).json({ ok: false, message: "Add an email address first – customers log in with their email." });
    }

    const days = 7;
    const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);

    // Short link (ellcworth.com/s/K7QM-24XP) instead of a long token:
    // a wall of random characters looks like phishing. Only the newest link works.
    await LoginLink.updateMany({ user: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
    let code;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      code = LoginLink.newCode();
      try {
        await LoginLink.create({
          codeHash: LoginLink.hashCode(code),
          user: user._id,
          pv: passwordFingerprint(user.password),
          expiresAt,
          createdBy: req.user?.id,
        });
        break;
      } catch (e) {
        if (e?.code !== 11000 || attempt === 4) throw e; // retry only on a (very unlikely) duplicate code
      }
    }

    const site = (process.env.CLIENT_URL || "https://www.ellcworth.com").replace(/\/$/, "");
    const url = `${site}/s/${LoginLink.displayCode(code)}`;
    const siteShort = site.replace(/^https?:\/\/(www\.)?/, "");

    // Greet a person: the contact person at a business/institution, first name for individuals
    const fullName = String(user.fullname || "").trim();
    const contactName = String(user.contactPerson?.name || "").trim();
    const isIndividual = user.accountType === "Individual";
    const name = (isIndividual ? fullName.split(/\s+/)[0] : contactName.split(/\s+/)[0]) || fullName || "there";
    const company = !isIndividual && contactName && fullName ? ` for ${fullName}` : "";
    const hasPassword = Boolean(user.password);

    const text = [
      `Hi ${name},`,
      "",
      hasPassword
        ? `Here is your link to set a new password for your Ellcworth Express account${company}.`
        : `Your Ellcworth Express account${company} is ready – you can track all your shipments there.`,
      "",
      `Set your password (valid ${days} days, one use):`,
      url,
      "",
      `Then log in at ${siteShort}/login with: ${user.email}`,
      "",
      "We'll never ask for your password or card details by phone or text.",
      "Questions? Call or text 07776 234234.",
      "Ellcworth Express Ltd",
    ].join("\n");

    const phone = normaliseWhatsAppPhone(user.phone || "");
    const encoded = encodeURIComponent(text);
    const whatsappUrl = phone
      ? `https://wa.me/${phone}?text=${encoded}`
      : `https://wa.me/?text=${encoded}`;

    await createLog(req, {
      type: "user",
      action: "Created customer login link",
      ref: String(user._id),
      meta: { email: user.email, expiresAt },
    });

    return res.status(200).json({ ok: true, url, phone, text, whatsappUrl, expiresAt });
  } catch (err) {
    console.error("Login link error:", err);
    return res.status(500).json({ ok: false, message: "Failed to create login link", error: err.message });
  }
});

module.exports = router;
