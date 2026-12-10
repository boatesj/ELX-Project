// One-off fix: shipments created from the admin "New Shipment" form were all
// assigned to the house account (Jake Boateng) instead of the shipper.
// This moves each one to the customer whose email matches the shipper email.
//
// Usage (from the repo root):
//   node Backend/scripts/reassignHouseShipments.js                  dry run, changes nothing
//   node Backend/scripts/reassignHouseShipments.js --apply          reassign matched shipments
//   node Backend/scripts/reassignHouseShipments.js --apply --create-missing
//        also create customer accounts for shippers with no account (no welcome email sent)

const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
const mongoose = require("mongoose");
const User = require("../models/User");
const Shipment = require("../models/Shipment");

const HOUSE_CUSTOMER_ID = "68caa1eb3f0ac9795dc43238";
const APPLY = process.argv.includes("--apply");
const CREATE_MISSING = process.argv.includes("--create-missing");
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const norm = (e) => (typeof e === "string" ? e.trim().toLowerCase() : "");

async function main() {
  const uri = process.env.MONGO_URI || process.env.DB;
  if (!uri)
    throw new Error("No Mongo URI found (MONGO_URI or DB in Backend/.env)");
  await mongoose.connect(uri);

  console.log(
    APPLY
      ? `MODE: APPLY${CREATE_MISSING ? " + CREATE MISSING CUSTOMERS" : ""}`
      : "MODE: DRY RUN (nothing will change)",
  );

  const shipments = await Shipment.find({ customer: HOUSE_CUSTOMER_ID })
    .select("referenceNo shipper status createdAt isDeleted")
    .sort({ createdAt: 1 })
    .lean();

  console.log(`\nShipments on the house account: ${shipments.length}\n`);

  const matched = []; // { shipment, user }
  const yours = []; // shipper email is the house account itself
  const noAccount = new Map(); // email -> { shipper, shipments[] }
  const noEmail = [];

  for (const s of shipments) {
    const email = norm(s.shipper?.email);
    if (!EMAIL_RE.test(email)) {
      noEmail.push(s);
      continue;
    }
    const user = await User.findOne({ email, isDeleted: { $ne: true } })
      .select("_id fullname email")
      .lean();
    if (user && String(user._id) === HOUSE_CUSTOMER_ID) {
      yours.push(s);
    } else if (user) {
      matched.push({ shipment: s, user });
    } else {
      if (!noAccount.has(email))
        noAccount.set(email, { shipper: s.shipper, shipments: [] });
      noAccount.get(email).shipments.push(s);
    }
  }

  const line = (s) =>
    `  ${String(s.referenceNo || s._id).padEnd(24)} ${String(s.status || "").padEnd(16)} ${s.shipper?.name || "?"} <${s.shipper?.email || "no email"}>${s.isDeleted ? " [deleted]" : ""}`;

  console.log(
    `A) Customer account found — will be reassigned: ${matched.length}`,
  );
  matched.forEach(({ shipment, user }) =>
    console.log(`${line(shipment)}  ->  ${user.fullname}`),
  );

  console.log(
    `\nB) Shipper has NO customer account: ${[...noAccount.values()].reduce((n, v) => n + v.shipments.length, 0)} shipments, ${noAccount.size} shippers`,
  );
  for (const [email, v] of noAccount) {
    console.log(
      `  • ${v.shipper?.name || "?"} <${email}> ${v.shipper?.phone || ""}`,
    );
    v.shipments.forEach((s) => console.log(`  ${line(s)}`));
  }

  console.log(
    `\nC) No usable shipper email — left alone, fix by hand: ${noEmail.length}`,
  );
  noEmail.forEach((s) => console.log(line(s)));

  console.log(
    `\nD) Shipper email is your own account — left alone: ${yours.length}`,
  );
  yours.forEach((s) => console.log(line(s)));

  if (!APPLY) {
    console.log("\nDry run only. Re-run with --apply to reassign group A.");
    console.log("Add --create-missing as well to create accounts for group B.");
    return;
  }

  let moved = 0;
  for (const { shipment, user } of matched) {
    const r = await Shipment.updateOne(
      { _id: shipment._id, customer: HOUSE_CUSTOMER_ID },
      { $set: { customer: user._id } },
    );
    moved += r.modifiedCount || 0;
  }
  console.log(`\nReassigned (group A): ${moved}`);

  if (CREATE_MISSING) {
    let created = 0;
    let movedB = 0;
    for (const [email, v] of noAccount) {
      const user = await User.create({
        userCategory: "customer",
        accountType: "Business",
        fullname: (v.shipper?.name || email).trim(),
        email,
        phone: (v.shipper?.phone || "").trim(),
        address: (v.shipper?.address || "").trim(),
        role: "Shipper",
        status: "pending",
        welcomeMailSent: true, // don't let the welcome job email old customers
        notes:
          "Created by reassignHouseShipments script from shipment shipper details.",
      });
      created += 1;
      const r = await Shipment.updateMany(
        {
          _id: { $in: v.shipments.map((s) => s._id) },
          customer: HOUSE_CUSTOMER_ID,
        },
        { $set: { customer: user._id } },
      );
      movedB += r.modifiedCount || 0;
    }
    console.log(
      `Customers created (group B): ${created}, shipments reassigned: ${movedB}`,
    );
  }

  const left = await Shipment.countDocuments({ customer: HOUSE_CUSTOMER_ID });
  console.log(`Still on the house account: ${left}`);
}

main()
  .catch((err) => {
    console.error("FAILED:", err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
