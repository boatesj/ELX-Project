import { useEffect, useMemo, useState } from "react";
import { authRequest } from "../requestMethods";

const DEADLINE_TYPES = [
  { value: "si_cutoff", label: "Shipping instruction (BL) cut-off" },
  { value: "vgm_cutoff", label: "VGM cut-off" },
  { value: "earliest_delivery", label: "Earliest container delivery" },
  { value: "fcl_cutoff", label: "FCL delivery cut-off" },
  { value: "vessel_eta", label: "Vessel ETA at port" },
  { value: "other", label: "Other" },
];

// Standard agent table, in the order agents send it
const STANDARD_ROWS = [
  "si_cutoff",
  "vgm_cutoff",
  "earliest_delivery",
  "fcl_cutoff",
  "vessel_eta",
];

const inputCls =
  "border border-gray-300 rounded px-2 py-1.5 text-xs w-full bg-white";

// Date -> "YYYY-MM-DDTHH:mm" in the browser's local time (for datetime-local)
function toLocalInput(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

function formatUk(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function fromShipment(shipment) {
  const ops = shipment?.ops || {};
  return {
    carrier: ops.carrier || "",
    agentId: ops.agent ? String(ops.agent) : "",
    agentBookingRef: ops.agentBookingRef || "",
    blNumber: ops.blNumber || "",
    boxOnly:
      ops.boxOnly === true ? "box" : ops.boxOnly === false ? "haulage" : "",
    deadlines: (ops.deadlines || []).map((d) => ({
      _id: d._id,
      type: d.type || "other",
      location: d.location || "",
      at: toLocalInput(d.at),
      action: d.action || "",
      customerDueAt: d.customerDueAt || null,
      completedAt: d.completedAt || null,
    })),
  };
}

/**
 * Carrier booking details, agent deadlines, and "WhatsApp customer" button.
 * Saves via PATCH /shipments/:id/ops; message via GET /shipments/:id/whatsapp.
 */
function BookingOpsPanel({ shipment }) {
  const [open, setOpen] = useState(true);
  const [form, setForm] = useState(() => fromShipment(shipment));
  const [saved, setSaved] = useState(() =>
    JSON.stringify(fromShipment(shipment)),
  );
  const [saving, setSaving] = useState(false);
  const [waBusy, setWaBusy] = useState(false);
  const [waPreview, setWaPreview] = useState(null); // { text, url, phone }
  const [copied, setCopied] = useState(false);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");

  // Booking agents from Suppliers
  const [agents, setAgents] = useState([]);
  useEffect(() => {
    let alive = true;
    authRequest
      .get("/suppliers", { params: { type: "booking_agent" } })
      .then((res) => alive && Array.isArray(res.data) && setAgents(res.data))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const dirty = useMemo(() => JSON.stringify(form) !== saved, [form, saved]);

  // Default location for new rows: last one typed, else origin port
  const defaultLocation =
    form.deadlines.find((d) => d.location)?.location ||
    shipment?.ports?.originPort ||
    "";

  if (!shipment?._id) return null;

  const setField = (field) => (e) =>
    setForm((f) => ({ ...f, [field]: e.target.value }));

  const setRow = (i, field, value) =>
    setForm((f) => ({
      ...f,
      deadlines: f.deadlines.map((d, idx) =>
        idx === i ? { ...d, [field]: value } : d,
      ),
    }));

  const addRow = (type = "other") =>
    setForm((f) => ({
      ...f,
      deadlines: [
        ...f.deadlines,
        {
          type,
          location: defaultLocation,
          at: "",
          action: "",
          customerDueAt: null,
          completedAt: null,
        },
      ],
    }));

  const addStandardRows = () =>
    setForm((f) => {
      const have = new Set(f.deadlines.map((d) => d.type));
      const extra = STANDARD_ROWS.filter((t) => !have.has(t)).map((type) => ({
        type,
        location: defaultLocation,
        at: "",
        action: "",
        customerDueAt: null,
        completedAt: null,
      }));
      return { ...f, deadlines: [...f.deadlines, ...extra] };
    });

  const removeRow = (i) =>
    setForm((f) => ({
      ...f,
      deadlines: f.deadlines.filter((_, idx) => idx !== i),
    }));

  const toggleDone = (i) =>
    setRow(
      i,
      "completedAt",
      form.deadlines[i].completedAt ? null : new Date().toISOString(),
    );

  const handleSave = async () => {
    setSaving(true);
    setError("");
    setMsg("");
    try {
      const missing = form.deadlines.findIndex((d) => !d.at);
      if (missing !== -1) {
        throw new Error(`Deadline ${missing + 1}: please set the date and time.`);
      }

      const agent = agents.find((a) => String(a._id) === form.agentId);
      const payload = {
        carrier: form.carrier,
        agentId: form.agentId || null,
        // The agent's own buffer decides when we need things from the customer
        ...(agent && agent.cutoffBufferHours != null ? { customerBufferHours: agent.cutoffBufferHours } : {}),
        agentBookingRef: form.agentBookingRef,
        blNumber: form.blNumber,
        boxOnly:
          form.boxOnly === "box" ? true : form.boxOnly === "haulage" ? false : null,
        deadlines: form.deadlines.map((d) => ({
          _id: d._id,
          type: d.type,
          location: d.location,
          at: new Date(d.at).toISOString(),
          action: d.action,
          completedAt: d.completedAt,
        })),
      };

      const res = await authRequest.patch(
        `/shipments/${shipment._id}/ops`,
        payload,
      );
      const next = fromShipment(res.data?.shipment);
      setForm(next);
      setSaved(JSON.stringify(next));
      setMsg("Saved.");
    } catch (err) {
      setError(err.response?.data?.message || err.message || "Save failed.");
    } finally {
      setSaving(false);
    }
  };

  const handleWhatsApp = async () => {
    setWaBusy(true);
    setError("");
    setMsg("");
    setCopied(false);

    // Open the tab now, while the click still counts as a user action,
    // so the browser doesn't block it as a pop-up. Fill in the URL after.
    const win = window.open("", "_blank");

    try {
      const res = await authRequest.get(`/shipments/${shipment._id}/whatsapp`);
      const { url, phone, text } = res.data || {};
      if (!url) throw new Error("No WhatsApp link returned.");

      setWaPreview({ url, phone, text });

      if (win && !win.closed) {
        win.opener = null;
        win.location.href = url;
      } else {
        setMsg("Your browser blocked the new tab – use “Open in WhatsApp” below.");
      }
      if (!phone) {
        setMsg("No phone number on file – pick the contact in WhatsApp.");
      }
    } catch (err) {
      if (win && !win.closed) win.close();
      setError(
        err.response?.data?.message || err.message || "Could not open WhatsApp.",
      );
    } finally {
      setWaBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!waPreview?.text) return;
    try {
      await navigator.clipboard.writeText(waPreview.text);
      setCopied(true);
    } catch {
      setError("Could not copy – select the text and copy it manually.");
    }
  };

  return (
    <div className="bg-white rounded-md shadow-sm">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-start justify-between gap-4 px-4 py-3 text-left border-b border-slate-100"
      >
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">
            Carrier booking & deadlines
          </h3>
          <p className="text-[11px] text-gray-500 mt-1">
            Agent reference, carrier, cut-offs. Customer due dates are worked
            out automatically.
          </p>
        </div>
        <span className="text-xs font-semibold text-[#1A2930]">
          {open ? "Hide" : "Show"}
        </span>
      </button>

      {open ? (
        <div className="px-4 pb-4 pt-3 space-y-4">
          {/* Booking details */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <label className="text-xs font-medium text-gray-700">
              Booking agent
              <select className={`${inputCls} mt-1`} value={form.agentId} onChange={setField("agentId")}>
                <option value="">{agents.length ? "— choose —" : "Add agents under Suppliers"}</option>
                {agents.map((a) => (
                  <option key={a._id} value={a._id}>
                    {a.name}
                    {a.cutoffBufferHours != null ? ` (${a.cutoffBufferHours}h buffer)` : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium text-gray-700">
              Carrier
              <input
                className={`${inputCls} mt-1`}
                value={form.carrier}
                onChange={setField("carrier")}
                placeholder="e.g. Hapag Lloyd"
              />
            </label>
            <label className="text-xs font-medium text-gray-700">
              Agent booking ref
              <input
                className={`${inputCls} mt-1`}
                value={form.agentBookingRef}
                onChange={setField("agentBookingRef")}
                placeholder="e.g. S00125773"
              />
            </label>
            <label className="text-xs font-medium text-gray-700">
              Box only / haulage
              <select
                className={`${inputCls} mt-1`}
                value={form.boxOnly}
                onChange={setField("boxOnly")}
              >
                <option value="">Not set</option>
                <option value="box">Box only</option>
                <option value="haulage">Haulage</option>
              </select>
            </label>
            <label className="text-xs font-medium text-gray-700">
              BL number
              <input
                className={`${inputCls} mt-1`}
                value={form.blNumber}
                onChange={setField("blNumber")}
                placeholder="e.g. HLCULIV261166343"
              />
            </label>
          </div>

          {/* Deadlines */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#1A2930]">
                Agent deadlines
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={addStandardRows}
                  className="px-2.5 py-1 text-[11px] font-semibold rounded-md border border-[#1A2930]/30 text-[#1A2930] hover:bg-[#1A2930] hover:text-white transition"
                >
                  + Standard 5 rows
                </button>
                <button
                  type="button"
                  onClick={() => addRow()}
                  className="px-2.5 py-1 text-[11px] font-semibold rounded-md border border-gray-300 text-gray-700 hover:bg-gray-100"
                >
                  + Add row
                </button>
              </div>
            </div>

            {form.deadlines.length === 0 ? (
              <p className="text-[11px] text-gray-500">
                No deadlines yet. Click “+ Standard 5 rows” and copy the dates
                from the agent’s booking confirmation.
              </p>
            ) : (
              <div className="space-y-2">
                {form.deadlines.map((d, i) => (
                  <div
                    key={d._id || `new-${i}`}
                    className={`grid grid-cols-1 lg:grid-cols-[1.3fr_1.2fr_1fr_1.4fr_auto] gap-2 items-start rounded-md border p-2 ${
                      d.completedAt
                        ? "border-emerald-200 bg-emerald-50/50"
                        : "border-gray-200"
                    }`}
                  >
                    <select
                      className={inputCls}
                      value={d.type}
                      onChange={(e) => setRow(i, "type", e.target.value)}
                    >
                      {DEADLINE_TYPES.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>

                    <input
                      className={inputCls}
                      value={d.location}
                      onChange={(e) => setRow(i, "location", e.target.value)}
                      placeholder="Location"
                    />

                    <div>
                      <input
                        type="datetime-local"
                        className={inputCls}
                        value={d.at}
                        onChange={(e) => setRow(i, "at", e.target.value)}
                      />
                      {d.customerDueAt ? (
                        <p className="text-[10px] text-[#1A2930] mt-1">
                          Customer by:{" "}
                          <strong>{formatUk(d.customerDueAt)}</strong>
                        </p>
                      ) : null}
                    </div>

                    <input
                      className={inputCls}
                      value={d.action}
                      onChange={(e) => setRow(i, "action", e.target.value)}
                      placeholder="Required action (optional)"
                    />

                    <div className="flex items-center gap-2">
                      <label className="flex items-center gap-1 text-[11px] text-gray-700 whitespace-nowrap">
                        <input
                          type="checkbox"
                          checked={Boolean(d.completedAt)}
                          onChange={() => toggleDone(i)}
                        />
                        Done
                      </label>
                      <button
                        type="button"
                        onClick={() => removeRow(i)}
                        className="text-[11px] text-red-600 hover:underline"
                        title="Remove this deadline"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {error ? (
            <p className="text-[11px] text-red-600 bg-red-50 border border-red-200 px-3 py-2 rounded-md">
              {error}
            </p>
          ) : null}
          {msg ? <p className="text-[11px] text-emerald-700">{msg}</p> : null}

          {/* Actions */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || !dirty}
              className="px-4 py-2 text-xs font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#FFA500] transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {saving ? "Saving…" : dirty ? "Save booking details" : "Saved"}
            </button>
            <button
              type="button"
              onClick={handleWhatsApp}
              disabled={waBusy || dirty}
              title={dirty ? "Save first, so the message uses the latest dates" : ""}
              className="px-4 py-2 text-xs font-semibold rounded-md bg-[#25D366] text-white hover:bg-[#1da851] transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {waBusy ? "Opening…" : "WhatsApp customer"}
            </button>
            {dirty ? (
              <span className="self-center text-[11px] text-amber-700">
                Unsaved changes
              </span>
            ) : null}
          </div>

          {/* Message preview: always visible after generating */}
          {waPreview ? (
            <div className="rounded-md border border-[#25D366]/40 bg-[#25D366]/5 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[#1A2930]">
                  Message for{" "}
                  {waPreview.phone ? `+${waPreview.phone}` : "(no number on file)"}
                </p>
                <div className="flex gap-2">
                  <a
                    href={waPreview.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 text-[11px] font-semibold rounded-md bg-[#25D366] text-white hover:bg-[#1da851] transition"
                  >
                    Open in WhatsApp
                  </a>
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="px-3 py-1.5 text-[11px] font-semibold rounded-md border border-gray-300 text-gray-700 hover:bg-gray-100"
                  >
                    {copied ? "Copied ✓" : "Copy text"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setWaPreview(null)}
                    className="px-2 py-1.5 text-[11px] text-gray-500 hover:underline"
                  >
                    Close
                  </button>
                </div>
              </div>
              <pre className="whitespace-pre-wrap text-[11px] leading-relaxed text-gray-800 font-sans bg-white rounded border border-gray-200 p-2 max-h-72 overflow-auto">
                {waPreview.text}
              </pre>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export default BookingOpsPanel;
