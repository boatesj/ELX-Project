// Backend/utils/containerChecklist.js
// What has to happen after a container is booked, in the order it happens.
// Same idea as the milestone checklists in forwarding systems: every booking
// gets the same steps, each one ticked with who and when, and whatever is
// stuck shows up in Reminders. Pure functions - the controller saves.

const { jobMoney } = require("./jobMoney");
const { formatLondon } = require("./bookingOps");

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/**
 * value: the one piece of information the step records (stored where the
 * rest of the system already reads it).
 */
const STEPS = [
  {
    key: "release_ok",
    label: "Booking number works at the depot",
    hint: "Depot has released the empty box against the booking number.",
  },
  {
    key: "haulage_on_site",
    label: "Haulier on site on time",
    hint: "Only when we arranged the haulage.",
    appliesIf: (s) => s.ops?.boxOnly === false,
  },
  {
    key: "container_seal",
    label: "Container and seal numbers received",
    hint: "From the customer once the box is loaded and sealed.",
    values: ["containerNo", "sealNo"],
  },
  {
    key: "ucr_sent",
    label: "UCR sent to the booking agent",
    hint: "Prepare the UCR and send it to the agent before the cut-off.",
    values: ["ucr"],
  },
  {
    key: "draft_bl_received",
    label: "Draft B/L received from the agent",
    hint: "Check it against the shipper's details.",
  },
  {
    key: "draft_bl_shipper_ok",
    label: "Shipper approved the draft B/L",
  },
  {
    key: "draft_bl_agent_ok",
    label: "Approval confirmed to the agent",
  },
  {
    key: "final_bl_received",
    label: "Final B/L received",
    values: ["blNumber"],
  },
  {
    key: "bl_released",
    label: "Final B/L sent to the shipper",
    hint: "Only once the job is paid, unless you choose to release it early.",
  },
];

const STEP_KEYS = STEPS.map((s) => s.key);
const VALUE_FIELDS = ["containerNo", "sealNo", "ucr", "blNumber"];

const ts = (d) => (d ? new Date(d).getTime() : NaN);
const gbp = (n) => `£${Number(n || 0).toLocaleString("en-GB", { maximumFractionDigits: 2 })}`;

function valuesOf(s) {
  return {
    containerNo: s.cargo?.container?.containerNo || "",
    sealNo: s.cargo?.container?.sealNo || "",
    ucr: s.ops?.ucr || "",
    blNumber: s.ops?.blNumber || "",
  };
}

/** Steps for this booking with their status, plus what's next. */
function checklistState(s) {
  const done = new Map((s.ops?.checklist || []).map((c) => [c.key, c]));
  const values = valuesOf(s);
  const steps = STEPS.filter((st) => !st.appliesIf || st.appliesIf(s)).map((st) => {
    const d = done.get(st.key);
    return {
      key: st.key,
      label: st.label,
      hint: st.hint || "",
      values: st.values || [],
      done: !!d?.doneAt,
      doneAt: d?.doneAt || null,
      by: d?.by || "",
      note: d?.note || "",
    };
  });
  const next = steps.find((st) => !st.done) || null;
  const openQueries = (s.ops?.agentQueries || []).filter((q) => !q.answeredAt);
  return {
    steps,
    values,
    next: next ? next.key : null,
    doneCount: steps.filter((st) => st.done).length,
    total: steps.length,
    openQueries: openQueries.length,
  };
}

function boxLine(s) {
  const v = valuesOf(s);
  return [v.containerNo && `Container ${v.containerNo}`, v.sealNo && `Seal ${v.sealNo}`].filter(Boolean).join(" · ");
}

const isDone = (s, key) => (s.ops?.checklist || []).some((c) => c.key === key && c.doneAt);
const doneAt = (s, key) => ts((s.ops?.checklist || []).find((c) => c.key === key)?.doneAt);

/**
 * Reminders for container bookings that are stuck. Shape matches
 * utils/reminders.js. Customer chasers carry a WhatsApp message; the rest
 * are internal (message "").
 * @param {object} s lean shipment, "+finance", customer populated
 * @param {object} ctx { now, base, name, whatsapp(text) -> {phone,url}, signOff }
 */
function checklistReminders(s, { now = new Date(), base, name, whatsapp, signOff }) {
  if (s.mode !== "Container" || s.status === "cancelled" || s.isDeleted) return [];
  if (isDone(s, "bl_released")) return [];
  const t = now.getTime();
  const out = [];
  const ref = base.referenceNo;
  const internal = (r) => out.push({ ...base, kind: "checklist", message: "", phone: "", url: "", ...r });

  const boxDay = ts(s.ops?.requestedAt);
  if (Number.isFinite(boxDay) && t > boxDay) {
    if (!isDone(s, "release_ok")) {
      internal({
        key: `${s._id}:checklist:release_ok`,
        severity: t - boxDay > DAY ? "high" : "medium",
        title: "Confirm the box was released at the depot",
        detail: `Box was due ${formatLondon(boxDay)}`,
        dueAt: new Date(boxDay).toISOString(),
      });
    }
    if (s.ops?.boxOnly === false && !isDone(s, "haulage_on_site")) {
      internal({
        key: `${s._id}:checklist:haulage_on_site`,
        severity: t - boxDay > 4 * HOUR ? "high" : "medium",
        title: "Check the haulier arrived on site",
        detail: `Due ${formatLondon(boxDay)}`,
        dueAt: new Date(boxDay).toISOString(),
      });
    }
    // Customer: container and seal numbers, from the day after the box arrives
    const values = valuesOf(s);
    if (!isDone(s, "container_seal") && t > boxDay + DAY) {
      const missing = [!values.containerNo && "container number", !values.sealNo && "seal number"].filter(Boolean);
      const what = missing.length ? missing.join(" and ") : "container and seal numbers";
      const text = [
        `Hi ${name},`,
        "",
        `For ref ${ref}: once the container is loaded and sealed, please send us the ${what} (a photo of the seal on the door is perfect).`,
        "",
        ...signOff,
      ].join("\n");
      out.push({
        ...base,
        kind: "checklist",
        key: `${s._id}:checklist:container_seal`,
        severity: t - boxDay > 3 * DAY ? "high" : "medium",
        title: `Chase ${what}`,
        detail: `Box arrived ${formatLondon(boxDay)}`,
        dueAt: new Date(boxDay + DAY).toISOString(),
        message: text,
        ...whatsapp(text),
      });
    }
  }

  // UCR: due before the first paperwork/terminal cut-off
  if (!isDone(s, "ucr_sent")) {
    const cut = (s.ops?.deadlines || [])
      .filter((d) => ["si_cutoff", "fcl_cutoff"].includes(d.type) && d.at)
      .map((d) => ts(d.at))
      .filter(Number.isFinite)
      .sort((a, b) => a - b)[0];
    if (Number.isFinite(cut) && cut - t <= 48 * HOUR && t - cut <= 7 * DAY) {
      internal({
        key: `${s._id}:checklist:ucr_sent`,
        severity: t > cut ? "critical" : cut - t <= 24 * HOUR ? "high" : "medium",
        title: "Send the UCR to the booking agent",
        detail: t > cut ? `Cut-off was ${formatLondon(cut)}` : `Cut-off ${formatLondon(cut)}`,
        dueAt: new Date(cut).toISOString(),
      });
    }
  }

  // Agent queries waiting on us
  for (const q of s.ops?.agentQueries || []) {
    if (q.answeredAt) continue;
    const raised = ts(q.raisedAt);
    internal({
      key: `${s._id}:checklist:query:${q._id}`,
      severity: Number.isFinite(raised) && t - raised > 4 * HOUR ? "high" : "medium",
      title: `Answer the agent: ${String(q.text || "").slice(0, 80)}`,
      detail: Number.isFinite(raised) ? `Raised ${formatLondon(raised)}` : "Open query",
      dueAt: new Date(Number.isFinite(raised) ? raised : t).toISOString(),
    });
  }

  // Draft B/L: shipper to approve, then we confirm to the agent
  const draftAt = doneAt(s, "draft_bl_received");
  if (Number.isFinite(draftAt) && !isDone(s, "draft_bl_shipper_ok") && t - draftAt > 12 * HOUR) {
    const text = [
      `Hi ${name},`,
      "",
      `We've sent you the draft Bill of Lading for ref ${ref}. Please check the names, addresses, cargo description and weights, and reply "approved" or tell us what to change – the line won't issue the final B/L until it's approved.`,
      "",
      ...signOff,
    ].join("\n");
    out.push({
      ...base,
      kind: "checklist",
      key: `${s._id}:checklist:draft_bl_shipper_ok`,
      severity: t - draftAt > 2 * DAY ? "high" : "medium",
      title: "Chase the shipper to approve the draft B/L",
      detail: `Draft received ${formatLondon(draftAt)}`,
      dueAt: new Date(draftAt + 12 * HOUR).toISOString(),
      message: text,
      ...whatsapp(text),
    });
  }
  const approvedAt = doneAt(s, "draft_bl_shipper_ok");
  if (Number.isFinite(approvedAt) && !isDone(s, "draft_bl_agent_ok")) {
    internal({
      key: `${s._id}:checklist:draft_bl_agent_ok`,
      severity: "high",
      title: "Confirm the draft B/L approval to the agent",
      detail: `Shipper approved ${formatLondon(approvedAt)}`,
      dueAt: new Date(approvedAt).toISOString(),
    });
  }

  // Final B/L in hand: send it, or hold it for payment
  const finalAt = doneAt(s, "final_bl_received");
  if (Number.isFinite(finalAt)) {
    const money = jobMoney(s);
    const owed = money.outstandingGBP > 0;
    const box = boxLine(s);
    if (owed) {
      // Customer chaser: the B/L is ready and waiting on payment
      const text = [
        `Hi ${name},`,
        "",
        `Good news – the final Bill of Lading for ref ${ref} is ready. We'll release it to you as soon as the balance of ${gbp(money.outstandingGBP)} is paid.`,
        ...(box ? ["", box] : []),
        "",
        "Please reply here once payment is made, or call us if anything is unclear.",
        "",
        ...signOff,
      ].join("\n");
      out.push({
        ...base,
        kind: "checklist",
        key: `${s._id}:checklist:bl_released:held`,
        severity: "high",
        title: `Final B/L held: ${gbp(money.outstandingGBP)} outstanding`,
        detail: ["Chase payment, then release", box].filter(Boolean).join(" · "),
        dueAt: new Date(finalAt).toISOString(),
        amountGBP: money.outstandingGBP,
        message: text,
        ...whatsapp(text),
      });
    } else {
      internal({
        key: `${s._id}:checklist:bl_released:ready`,
        severity: "high",
        title: "Send the final B/L to the shipper",
        detail: ["Job is paid", box].filter(Boolean).join(" · "),
        dueAt: new Date(finalAt).toISOString(),
      });
    }
  }

  return out;
}

module.exports = { STEPS, STEP_KEYS, VALUE_FIELDS, checklistState, checklistReminders, valuesOf };
