import { useState } from "react";
import { authRequest } from "../requestMethods";

// Same journey the customer sees on My Shipments (Cleared is shown to them as "Arrived").
// The statuses are shared; only the wording changes for air.
const SEA_STAGES = [
  { status: "booked", label: "Booked" },
  { status: "at_origin_yard", label: "At port" },
  { status: "loaded", label: "Loaded" },
  { status: "sailed", label: "On the water" },
  { status: "arrived", label: "Arrived" },
  { status: "cleared", label: "Cleared customs" },
  { status: "delivered", label: "Delivered" },
];
const AIR_STAGES = [
  { status: "booked", label: "Booked" },
  { status: "at_origin_yard", label: "At airport" },
  { status: "loaded", label: "Loaded on aircraft" },
  { status: "sailed", label: "In flight" },
  { status: "arrived", label: "Landed" },
  { status: "cleared", label: "Cleared customs" },
  { status: "delivered", label: "Delivered" },
];

const isAirShipment = (s) =>
  /air/i.test(String(s?.mode || "")) || s?.serviceType === "air_freight";

const QUOTE_STATUSES = [
  "request_received",
  "under_review",
  "quoted",
  "customer_requested_changes",
  "customer_approved",
];

function lastUpdate(shipment) {
  const events = Array.isArray(shipment?.trackingEvents) ? shipment.trackingEvents : [];
  const latest = events
    .map((e) => new Date(e?.date || 0))
    .filter((d) => !Number.isNaN(d.getTime()))
    .sort((a, b) => b - a)[0];
  return latest
    ? latest.toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
}

/**
 * Click-to-update progress bar for admins.
 * Uses PATCH /shipments/:id/status, which also records a tracking event
 * and queues the milestone email for that stage.
 */
function ShipmentProgressPanel({ shipment, onUpdated }) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [msg, setMsg] = useState("");

  if (!shipment?._id) return null;

  const STAGES = isAirShipment(shipment) ? AIR_STAGES : SEA_STAGES;
  const status = String(shipment.status || "pending");
  const isQuote = QUOTE_STATUSES.includes(status);
  const isCancelled = status === "cancelled";
  const current = STAGES.findIndex((s) => s.status === status); // -1 for pending/quote/cancelled
  const updated = lastUpdate(shipment);

  const setStatus = async (next, label) => {
    const backwards = current !== -1 && STAGES.findIndex((s) => s.status === next) < current;
    const ok = window.confirm(
      next === "cancelled"
        ? `Cancel ${shipment.referenceNo}?\n\nThe customer will see it as cancelled.`
        : `${backwards ? "Move back" : "Move"} ${shipment.referenceNo} to “${label}”?\n\nThe customer will see this on their tracker.`,
    );
    if (!ok) return;

    setBusy(next);
    setError("");
    setMsg("");
    try {
      const res = await authRequest.patch(`/shipments/${shipment._id}/status`, {
        status: next,
        event: `${label} (updated from admin progress bar)`,
      });
      const updatedShipment = res.data?.shipment;
      if (updatedShipment && onUpdated) onUpdated(updatedShipment);
      setMsg(`Now: ${label}.`);
    } catch (err) {
      setError(err.response?.data?.message || "Could not update the status.");
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="bg-white rounded-md shadow-sm px-4 py-3 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">
            Shipment progress
          </h3>
          <p className="text-[11px] text-gray-500 mt-1">
            Click a stage to move the shipment there. The customer sees the same stages on their tracker.
            {updated ? ` Last update: ${updated}.` : ""}
          </p>
        </div>
        {!isQuote && !isCancelled && status !== "delivered" ? (
          <button
            type="button"
            onClick={() => setStatus("cancelled", "Cancelled")}
            disabled={Boolean(busy)}
            className="px-3 py-1.5 text-[11px] font-semibold rounded-md border border-red-300 text-red-700 hover:bg-red-50 disabled:opacity-50"
          >
            Cancel shipment
          </button>
        ) : null}
      </div>

      {isQuote ? (
        <p className="text-[11px] text-sky-800 bg-sky-50 border border-sky-200 rounded px-3 py-2">
          Still at quote stage. Confirm the booking first; the progress bar starts at “Booked”.
        </p>
      ) : isCancelled ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-[11px] text-gray-700 bg-gray-100 border border-gray-200 rounded px-3 py-2">
            This shipment is cancelled.
          </p>
          <button
            type="button"
            onClick={() => setStatus("booked", "Booked")}
            disabled={Boolean(busy)}
            className="text-[11px] font-semibold text-[#1A2930] hover:underline disabled:opacity-50"
          >
            Reinstate as Booked
          </button>
        </div>
      ) : (
        <ol className="flex items-start w-full" aria-label="Shipment progress">
          {STAGES.map((stage, i) => {
            const done = current !== -1 && i < current;
            const here = i === current;
            return (
              <li key={stage.status} className="flex-1 flex flex-col items-center relative">
                {i > 0 && (
                  <span
                    aria-hidden
                    className={`absolute top-[13px] right-1/2 w-full h-[3px] ${
                      current !== -1 && i <= current ? "bg-emerald-500" : "bg-gray-200"
                    }`}
                  />
                )}
                <button
                  type="button"
                  onClick={() => !here && setStatus(stage.status, stage.label)}
                  disabled={Boolean(busy) || here}
                  title={here ? "Current stage" : `Move to ${stage.label}`}
                  aria-label={here ? `${stage.label} (current stage)` : `Move to ${stage.label}`}
                  className={`relative z-10 h-7 w-7 rounded-full border-2 text-[11px] font-bold flex items-center justify-center transition ${
                    here
                      ? "bg-emerald-500 border-emerald-600 text-white ring-4 ring-emerald-200 cursor-default"
                      : done
                        ? "bg-emerald-500 border-emerald-500 text-white hover:ring-4 hover:ring-emerald-100"
                        : "bg-white border-gray-300 text-gray-500 hover:border-[#FFA500] hover:text-[#FFA500]"
                  }`}
                >
                  {busy === stage.status ? "…" : done || here ? "✓" : i + 1}
                </button>
                <span
                  className={`mt-1.5 text-[10px] sm:text-[11px] text-center leading-tight px-0.5 ${
                    here ? "text-emerald-700 font-semibold" : done ? "text-gray-700" : "text-gray-500"
                  }`}
                >
                  {stage.label}
                </span>
              </li>
            );
          })}
        </ol>
      )}

      {status === "pending" ? (
        <p className="text-[11px] text-amber-700">Booking pending – click “Booked” once it’s confirmed.</p>
      ) : null}
      {error ? (
        <p className="text-[11px] text-red-600 bg-red-50 border border-red-200 rounded px-2 py-1">{error}</p>
      ) : null}
      {msg ? <p className="text-[11px] text-emerald-700">{msg}</p> : null}
    </div>
  );
}

export default ShipmentProgressPanel;
