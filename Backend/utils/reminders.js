// Backend/utils/reminders.js
// Who needs a nudge today, and the WhatsApp message to send them.
// ELX can't send WhatsApp on its own (that needs the paid WhatsApp Business
// API), so each reminder comes with a ready-to-send wa.me link; staff tap it.
// Pure functions - the controller does the DB queries.

const { formatLondon, normaliseWhatsAppPhone } = require("./bookingOps");
const { jobMoney } = require("./jobMoney");
const { supplierPaymentsDue } = require("./supplierDue");
const { checklistReminders } = require("./containerChecklist");

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

const ASKS = {
  si_cutoff: "the consignee and Bill of Lading details",
  vgm_cutoff: "the VGM (gross weight of the loaded container)",
  fcl_cutoff: "the loaded container back at the port",
};
const MOVED = ["loaded", "sailed", "arrived", "cleared", "delivered"];
const SIGN_OFF = ["Any questions, call or text us on 07776 234234.", "Ellcworth Express Ltd"];

const ts = (d) => (d ? new Date(d).getTime() : NaN);
const gbp = (n) => `£${Number(n || 0).toLocaleString("en-GB", { maximumFractionDigits: 2 })}`;

/** "Container MSCU1234567 · Seal AB123" for container jobs, "" when neither is known. */
function containerLine(s) {
  const c = s?.cargo?.container || {};
  const parts = [c.containerNo && `Container ${String(c.containerNo).toUpperCase()}`, c.sealNo && `Seal ${String(c.sealNo).toUpperCase()}`].filter(Boolean);
  return parts.join(" · ");
}

/** First name for individuals, contact person's first name for businesses/institutions. */
function greetingName(customer, fallback) {
  const full = String(customer?.fullname || fallback || "").trim();
  const contact = String(customer?.contactPerson?.name || "").trim();
  if (customer?.accountType === "Individual") return full.split(/\s+/)[0] || "there";
  return contact.split(/\s+/)[0] || full || "there";
}

function whatsappLink(phoneRaw, text) {
  const phone = normaliseWhatsAppPhone(phoneRaw || "");
  const encoded = encodeURIComponent(text);
  return { phone, url: phone ? `https://wa.me/${phone}?text=${encoded}` : `https://wa.me/?text=${encoded}` };
}

/**
 * Build today's reminders.
 * @param {object[]} shipments lean, "+finance", customer populated
 *   { fullname, phone, email, accountType, contactPerson }
 * @param {Date} now
 * @param {Set<string>} doneKeys keys already sent/dismissed (and snoozed ones still asleep)
 * @returns {object[]} reminders, most urgent first
 */
function buildReminders(shipments, now = new Date(), doneKeys = new Set(), supplierList = [], extra = []) {
  const t = now.getTime();
  const out = [];

  const push = (r) => {
    if (doneKeys.has(r.key)) return;
    out.push(r);
  };

  for (const s of shipments) {
    if (s.isDeleted || s.status === "cancelled") continue;
    const cust = s.customer && typeof s.customer === "object" ? s.customer : null;
    const name = greetingName(cust, s.shipper?.name);
    const phoneRaw = cust?.contactPerson?.phone || cust?.phone || s.shipper?.phone || "";
    const ref = s.referenceNo || String(s._id);
    const base = {
      shipmentId: String(s._id),
      referenceNo: ref,
      customer: cust?.fullname || s.shipper?.name || "—",
      customerId: cust?._id ? String(cust._id) : null,
    };

    // 1) Customer cut-offs: due within 48h, or already late and not done
    if (!MOVED.includes(s.status)) {
      for (const d of s.ops?.deadlines || []) {
        if (!d || d.completedAt || !ASKS[d.type]) continue;
        if (d.type === "fcl_cutoff" && s.ops?.boxOnly === false) continue; // we collect the box ourselves
        const due = ts(d.customerDueAt || d.at);
        if (!Number.isFinite(due)) continue;
        const hoursLeft = (due - t) / HOUR;
        if (hoursLeft > 48 || hoursLeft < -72) continue;
        const late = hoursLeft < 0;
        const stage = late ? "late" : hoursLeft <= 24 ? "24h" : "48h";
        const text = [
          `Hi ${name},`,
          "",
          late
            ? `Ref ${ref}: we still need ${ASKS[d.type]} – it was due ${formatLondon(due)}. Please send it as soon as you can, or call us so we can keep the booking on track.`
            : `A quick reminder for ref ${ref}: we need ${ASKS[d.type]} by ${formatLondon(due)}.`,
          ...(d.type === "fcl_cutoff" && !late ? ["", `The terminal closes ${formatLondon(d.at)} – after that the box misses the vessel and extra charges apply.`] : []),
          "",
          ...SIGN_OFF,
        ].join("\n");
        push({
          ...base,
          key: `${s._id}:cutoff:${d._id || d.type}:${stage}`,
          kind: "cutoff",
          severity: late ? "critical" : stage === "24h" ? "high" : "medium",
          title: late ? `Overdue: ${ASKS[d.type]}` : `Due ${formatLondon(due)}: ${ASKS[d.type]}`,
          detail: late ? `Was due ${formatLondon(due)}` : `${Math.max(1, Math.round(hoursLeft))}h left`,
          dueAt: new Date(due).toISOString(),
          message: text,
          ...whatsappLink(phoneRaw, text),
        });
      }
    }

    // 2) Payment chasers: cargo has moved and the job isn't paid in full
    if (MOVED.includes(s.status) && s.paymentStatus !== "paid") {
      const money = jobMoney(s);
      const since = ts(s.shippingDate) || ts(s.updatedAt);
      const days = Number.isFinite(since) ? Math.floor((t - since) / DAY) : 0;
      if (money.outstandingGBP > 0 && days >= 3 && days <= 120) {
        const stage = days >= 21 ? "21d" : days >= 10 ? "10d" : "3d";
        const box = containerLine(s);
        const text = [
          `Hi ${name},`,
          "",
          stage === "3d"
            ? `Your shipment ref ${ref} is on its way. Our invoice balance of ${gbp(money.outstandingGBP)} is now due – could you let us know when payment will be made?`
            : `A reminder that ${gbp(money.outstandingGBP)} is still outstanding for shipment ref ${ref}. Please arrange payment, or let us know if there's a problem we can help with.`,
          ...(box ? ["", box] : []),
          "",
          ...SIGN_OFF,
        ].join("\n");
        push({
          ...base,
          key: `${s._id}:payment:${stage}`,
          kind: "payment",
          severity: stage === "21d" ? "high" : "medium",
          title: `${gbp(money.outstandingGBP)} outstanding`,
          detail: `${days} days since shipping${money.receivedGBP ? ` · ${gbp(money.receivedGBP)} received` : ""}${box ? ` · ${box}` : ""}`,
          dueAt: new Date(since + 3 * DAY).toISOString(),
          amountGBP: money.outstandingGBP,
          message: text,
          ...whatsappLink(phoneRaw, text),
        });
      }
    }

    // 2b) Container checklist: steps after booking that are stuck
    for (const r of checklistReminders(s, {
      now,
      base,
      name,
      whatsapp: (text) => whatsappLink(phoneRaw, text),
      signOff: SIGN_OFF,
    })) {
      push(r);
    }

    // 3) Quote follow-up: quote sent 3+ days ago and no answer
    const sentAt = ts(s.quote?.sentAt);
    if (["quoted", "pending"].includes(s.status) && Number.isFinite(sentAt) && !s.quote?.respondedAt) {
      const days = Math.floor((t - sentAt) / DAY);
      if (days >= 3 && days <= 30) {
        const stage = days >= 7 ? "7d" : "3d";
        const text = [
          `Hi ${name},`,
          "",
          `Just checking you received our quote for ref ${ref}. Happy to answer any questions or adjust it – and if you'd like to go ahead, reply here and we'll book it.`,
          "",
          ...SIGN_OFF,
        ].join("\n");
        push({
          ...base,
          key: `${s._id}:quote:${stage}`,
          kind: "quote",
          severity: "low",
          title: "Quote not answered",
          detail: `Sent ${days} days ago`,
          dueAt: new Date(sentAt + 3 * DAY).toISOString(),
          message: text,
          ...whatsappLink(phoneRaw, text),
        });
      }
    }
  }

  // 4) Suppliers to pay: unpaid cost lines that have reached their milestone.
  //    Internal - no customer message; staff pay, then tick "Paid" in Job money.
  for (const d of supplierPaymentsDue(shipments, supplierList, now)) {
    const s = d.shipment;
    const cust = s.customer && typeof s.customer === "object" ? s.customer : null;
    push({
      shipmentId: String(s._id),
      referenceNo: s.referenceNo || String(s._id),
      customer: cust?.fullname || s.shipper?.name || "—",
      customerId: cust?._id ? String(cust._id) : null,
      key: `${s._id}:supplier:${d.cost._id || `${d.cost.category}-${d.supplierName}`}`,
      kind: "supplier",
      severity: s.status === "delivered" ? "high" : "medium",
      title: `Pay ${d.supplierName} ${gbp(d.amountGBP)}`,
      detail: `${d.reason}${d.cost.invoiceRef ? ` · invoice ${d.cost.invoiceRef}` : ""}`,
      dueAt: new Date(s.updatedAt || now).toISOString(),
      amountGBP: d.amountGBP,
      supplier: d.supplierName,
      message: "",
      phone: "",
      url: "",
    });
  }

  for (const r of extra) push(r);

  const rank = { critical: 0, high: 1, medium: 2, low: 3 };
  out.sort((a, b) => rank[a.severity] - rank[b.severity] || new Date(a.dueAt) - new Date(b.dueAt));
  return out;
}

/**
 * Carrier schedule changes (CarrierSailing.changes). Internal, no customer
 * message: staff decide whether to tell the customers on that vessel.
 * @param {object[]} sailings lean CarrierSailing with a recent lastChangeAt
 * @param {Map<string, {id, referenceNo}[]>} bookings our jobs on each sailing
 */
function sailingChangeReminders(sailings, bookings = new Map()) {
  const out = [];
  const day = (d) => (d ? formatLondon(d).replace(/, \d{2}:\d{2}$/, "") : "?");
  for (const s of sailings) {
    const last = (s.changes || []).filter((c) => +new Date(c.at) === +new Date(s.lastChangeAt));
    if (!last.length) continue;
    const ours = bookings.get(String(s._id)) || [];
    const vessel = `${s.vesselName}${s.voyage ? ` ${s.voyage}` : ""}`;
    const what = last
      .map((c) =>
        c.field === "removed"
          ? "dropped from the schedule"
          : c.field === "back"
            ? "back on the schedule"
            : `${c.field === "departure" ? "ETD" : "ETA"} ${day(c.from)} → ${day(c.to)}`,
      )
      .join(", ");
    out.push({
      shipmentId: String(s._id),
      referenceNo: `${s.carrierName || s.carrier} · ${vessel}`,
      customer: ours.length ? `Our bookings: ${ours.map((b) => b.referenceNo).join(", ")}` : "No ELX bookings matched",
      customerId: null,
      sailingId: String(s._id),
      key: `${s._id}:sailing:${new Date(s.lastChangeAt).getTime()}`,
      kind: "sailing",
      severity: ours.length ? (last.some((c) => c.field === "removed") ? "critical" : "high") : "low",
      title: `${vessel}: ${what}`,
      detail: `${s.from} → ${s.to}`,
      dueAt: new Date(s.lastChangeAt).toISOString(),
      message: "",
      phone: "",
      url: "",
    });
  }
  return out;
}

const KIND_LABELS = {
  cutoff: "Customer cut-offs",
  sailing: "Schedule changes",
  checklist: "Container bookings",
  supplier: "Suppliers to pay",
  payment: "Payments to chase",
  quote: "Quotes to follow up",
};

/** Morning email to staff: what to send today. */
function buildDigestEmail(reminders, { adminUrl = "https://admin.ellcworth.com", date = new Date() } = {}) {
  const day = date.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/London" });
  const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const groups = Object.keys(KIND_LABELS)
    .map((k) => ({ kind: k, label: KIND_LABELS[k], items: reminders.filter((r) => r.kind === k) }))
    .filter((g) => g.items.length);

  const subject = reminders.length
    ? `ELX reminders – ${reminders.length} to send today (${day})`
    : `ELX reminders – nothing to chase today (${day})`;

  const html = `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#1A2930;max-width:640px;margin:0 auto">
  <div style="background:#1A2930;color:#fff;padding:16px 20px"><strong>Ellcworth Express – reminders</strong><br><span style="font-size:13px;opacity:.8">${esc(day)}</span></div>
  <div style="padding:16px 20px">
  ${
    groups.length
      ? groups
          .map(
            (g) => `<h3 style="font-size:14px;margin:18px 0 8px;border-bottom:2px solid #FFA500;padding-bottom:4px">${esc(g.label)} (${g.items.length})</h3>
    ${g.items
      .map(
        (r) => `<div style="padding:8px 0;border-bottom:1px solid #eee;font-size:13px">
        <strong>${esc(r.customer)}</strong> · ${esc(r.referenceNo)}<br>
        ${esc(r.title)} <span style="color:#6B7280">– ${esc(r.detail)}</span><br>
        ${r.url ? `<a href="${esc(r.url)}" style="color:#15803D;font-weight:bold">Send WhatsApp${r.phone ? "" : " (no number on file)"}</a>&nbsp;·&nbsp;` : ""}${
          r.kind === "sailing"
            ? `<a href="${esc(adminUrl)}/calendar" style="color:#1A2930">Open calendar</a>`
            : `<a href="${esc(adminUrl)}/shipments/${esc(r.shipmentId)}" style="color:#1A2930">Open shipment</a>`
        }</div>`,
      )
      .join("")}`,
          )
          .join("")
      : `<p style="font-size:14px">Nothing to chase today. ✅</p>`
  }
  <p style="font-size:12px;color:#6B7280;margin-top:20px">Tick them off on the <a href="${esc(adminUrl)}/reminders">Reminders page</a> so they don't come back tomorrow.</p>
  </div></body></html>`;

  const text = [
    subject,
    "",
    ...groups.flatMap((g) => [
      `${g.label} (${g.items.length})`,
      ...g.items.map((r) => `- ${r.customer} · ${r.referenceNo}: ${r.title} (${r.detail})${r.url ? `\n  WhatsApp: ${r.url}` : ""}`),
      "",
    ]),
    `Reminders page: ${adminUrl}/reminders`,
  ].join("\n");

  return { subject, html, text };
}

module.exports = { containerLine, buildReminders, buildDigestEmail, sailingChangeReminders, KIND_LABELS, greetingName };
