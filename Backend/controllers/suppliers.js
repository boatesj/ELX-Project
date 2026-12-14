const mongoose = require("mongoose");
const Supplier = require("../models/Supplier");
const Shipment = require("../models/Shipment");

const clean = (b = {}) => {
  const out = {};
  for (const k of ["name", "contactName", "email", "phone", "country", "notes"]) {
    if (b[k] !== undefined) out[k] = String(b[k] ?? "").trim().slice(0, k === "notes" ? 1000 : 200);
  }
  if (b.type !== undefined) out.type = Supplier.TYPES.includes(b.type) ? b.type : "other";
  if (b.paymentTerm !== undefined) out.paymentTerm = Supplier.TERMS.includes(b.paymentTerm) ? b.paymentTerm : undefined;
  if (b.cutoffBufferHours !== undefined) {
    const n = b.cutoffBufferHours === "" || b.cutoffBufferHours === null ? undefined : Number(b.cutoffBufferHours);
    if (n !== undefined && (!Number.isFinite(n) || n < 0 || n > 240)) return { error: "Cut-off buffer must be 0–240 hours" };
    out.cutoffBufferHours = n;
  }
  if (b.isDefault !== undefined) out.isDefault = Boolean(b.isDefault);
  if (b.active !== undefined) out.active = Boolean(b.active);
  return { value: out };
};

/** Only one default per type. */
async function clearOtherDefaults(sup) {
  if (sup.isDefault) {
    await Supplier.updateMany({ _id: { $ne: sup._id }, type: sup.type, isDefault: true }, { $set: { isDefault: false } });
  }
}

/** GET /suppliers?type=&all=1 */
async function listSuppliers(req, res) {
  try {
    const q = {};
    if (req.query.type && Supplier.TYPES.includes(req.query.type)) q.type = req.query.type;
    if (!req.query.all) q.active = true;
    const list = await Supplier.find(q).sort({ isDefault: -1, name: 1 }).lean();
    return res.status(200).json(list);
  } catch (err) {
    console.error("List suppliers error:", err);
    return res.status(500).json({ message: "Failed to load suppliers" });
  }
}

/** POST /suppliers */
async function createSupplier(req, res) {
  try {
    const r = clean(req.body);
    if (r.error) return res.status(400).json({ message: r.error });
    if (!r.value.name) return res.status(400).json({ message: "Supplier name is required" });
    const exists = await Supplier.findOne({ nameKey: Supplier.keyFor(r.value.name) }).lean();
    if (exists) return res.status(409).json({ message: `${exists.name} is already in Suppliers` });
    const sup = await Supplier.create(r.value);
    await clearOtherDefaults(sup);
    return res.status(201).json(sup);
  } catch (err) {
    console.error("Create supplier error:", err);
    return res.status(500).json({ message: "Failed to save supplier" });
  }
}

/** PUT /suppliers/:id */
async function updateSupplier(req, res) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid supplier" });
    const r = clean(req.body);
    if (r.error) return res.status(400).json({ message: r.error });
    const sup = await Supplier.findById(req.params.id);
    if (!sup) return res.status(404).json({ message: "Supplier not found" });
    if (r.value.name && Supplier.keyFor(r.value.name) !== sup.nameKey) {
      const clash = await Supplier.findOne({ nameKey: Supplier.keyFor(r.value.name), _id: { $ne: sup._id } }).lean();
      if (clash) return res.status(409).json({ message: `${clash.name} is already in Suppliers` });
    }
    Object.assign(sup, r.value);
    if (r.value.type && !req.body.paymentTerm) sup.paymentTerm = Supplier.DEFAULT_TERM[sup.type];
    await sup.save();
    await clearOtherDefaults(sup);
    return res.status(200).json(sup);
  } catch (err) {
    console.error("Update supplier error:", err);
    return res.status(500).json({ message: "Failed to save supplier" });
  }
}

/**
 * DELETE /suppliers/:id
 * Only for suppliers no job points at (e.g. a test or a typo). One that has
 * been used on jobs is kept for the history - untick Active instead.
 */
async function deleteSupplier(req, res) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: "Invalid supplier" });
    const sup = await Supplier.findById(req.params.id).lean();
    if (!sup) return res.status(404).json({ message: "Supplier not found" });
    const used = await Shipment.countDocuments({
      $or: [{ "ops.agent": sup._id }, { "finance.costs.supplierId": sup._id }],
    });
    if (used) {
      return res.status(409).json({
        message: `${sup.name} is on ${used} job${used === 1 ? "" : "s"}, so it can't be deleted. Untick Active to hide it instead.`,
        used,
      });
    }
    await Supplier.deleteOne({ _id: sup._id });
    return res.status(200).json({ deleted: true });
  } catch (err) {
    console.error("Delete supplier error:", err);
    return res.status(500).json({ message: "Failed to delete supplier" });
  }
}

/**
 * POST /suppliers/import-from-jobs
 * One-off tidy-up: turn supplier names typed into Job money into Suppliers,
 * and link those cost lines to them. Safe to run again.
 */
async function importFromJobs(req, res) {
  try {
    const shipments = await Shipment.find({ "finance.costs.0": { $exists: true } })
      .select("+finance serviceType mode")
      .lean();
    const guessType = (category, air) =>
      category === "customs" || category === "delivery"
        ? "customs_agent"
        : category === "pickup" || (air && category === "freight")
          ? "airfreight"
          : category === "freight" || category === "origin_charges"
            ? "booking_agent"
            : "other";

    const seen = new Map(); // nameKey -> { name, votes: {type: n} }
    for (const s of shipments) {
      const air = s.serviceType === "air_freight" || /air|documents/i.test(String(s.mode || ""));
      for (const c of s.finance?.costs || []) {
        const name = String(c?.supplier || "").trim();
        if (!name) continue;
        const key = Supplier.keyFor(name);
        const row = seen.get(key) || { spellings: {}, votes: {} };
        const t = guessType(c.category, air);
        row.votes[t] = (row.votes[t] || 0) + 1;
        row.spellings[name] = (row.spellings[name] || 0) + 1;
        seen.set(key, row);
      }
    }

    let created = 0;
    const idByKey = new Map((await Supplier.find({}).select("nameKey").lean()).map((x) => [x.nameKey, x._id]));
    for (const [key, row] of seen) {
      if (idByKey.has(key)) continue;
      const type = Object.entries(row.votes).sort((a, b) => b[1] - a[1])[0][0];
      // Most-used spelling; on a tie, the one with more capitals ("Hapag Agency" over "hapag agency")
      const caps = (x) => (x.match(/[A-Z]/g) || []).length;
      const name = Object.entries(row.spellings).sort((a, b) => b[1] - a[1] || caps(b[0]) - caps(a[0]))[0][0];
      const sup = await Supplier.create({ name, type });
      idByKey.set(key, sup._id);
      created += 1;
    }

    let linked = 0;
    for (const s of shipments) {
      let changed = false;
      const costs = (s.finance?.costs || []).map((c) => {
        const id = c?.supplier && !c.supplierId ? idByKey.get(Supplier.keyFor(c.supplier)) : null;
        if (id) {
          changed = true;
          linked += 1;
          return { ...c, supplierId: id };
        }
        return c;
      });
      if (changed) await Shipment.updateOne({ _id: s._id }, { $set: { "finance.costs": costs } });
    }
    return res.status(200).json({ created, linked, names: seen.size });
  } catch (err) {
    console.error("Import suppliers error:", err);
    return res.status(500).json({ message: "Failed to import suppliers" });
  }
}

module.exports = { listSuppliers, createSupplier, updateSupplier, deleteSupplier, importFromJobs };
