import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { authRequest } from "../requestMethods";

const CHANNEL_OPTIONS = [
  { value: "phone", label: "Phone call" },
  { value: "whatsapp", label: "WhatsApp / text" },
  { value: "admin_panel", label: "Admin (other)" },
];

/**
 * "Duplicate booking" button + inline form.
 * Clones the given shipment via POST /shipments/:id/clone and opens the new one.
 */
function DuplicateBookingPanel({ shipment }) {
  const navigate = useNavigate();

  const [open, setOpen] = useState(false);
  const [shippingDate, setShippingDate] = useState("");
  const [channel, setChannel] = useState("phone");
  const [containerSize, setContainerSize] = useState(
    shipment?.cargo?.container?.size || "",
  );
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!shipment?._id) return null;

  const canClone = Boolean(shipment.customer);
  const isContainer = shipment.mode === "Container";

  const handleCreate = async () => {
    setBusy(true);
    setError("");
    try {
      const payload = { channel };
      if (shippingDate) payload.shippingDate = shippingDate;
      if (isContainer && containerSize.trim()) {
        payload.containerSize = containerSize.trim();
      }
      if (notes.trim()) payload.internalNotes = notes.trim();

      const res = await authRequest.post(
        `/shipments/${shipment._id}/clone`,
        payload,
      );
      const newId = res.data?.shipment?._id;
      if (!newId) throw new Error("No shipment returned from server.");

      setOpen(false);
      navigate(`/shipments/${newId}`);
    } catch (err) {
      setError(
        err.response?.data?.message || err.message || "Could not duplicate.",
      );
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={!canClone}
        title={
          canClone
            ? "Create a repeat booking from this shipment"
            : "Attach a customer to this shipment before duplicating"
        }
        className="inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-md bg-[#FFA500] text-[#1A2930] hover:bg-[#1A2930] hover:text-white transition disabled:opacity-50 disabled:cursor-not-allowed"
      >
        ⧉ Duplicate booking
      </button>
    );
  }

  return (
    <div className="w-full sm:w-72 rounded-md border border-[#1A2930]/20 bg-white p-3 space-y-2 text-left shadow-sm">
      <p className="text-xs font-semibold text-[#1A2930]">
        Repeat booking from {shipment.referenceNo}
      </p>

      <label className="block text-[11px] text-gray-600">
        Sailing date
        <input
          type="date"
          value={shippingDate}
          onChange={(e) => setShippingDate(e.target.value)}
          className="mt-1 w-full rounded border border-gray-300 px-2 py-1 text-xs"
        />
      </label>

      <label className="block text-[11px] text-gray-600">
        How did they book?
        <select
          value={channel}
          onChange={(e) => setChannel(e.target.value)}
          className="mt-1 w-full rounded border border-gray-300 px-2 py-1 text-xs"
        >
          {CHANNEL_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </label>

      {isContainer ? (
        <label className="block text-[11px] text-gray-600">
          Container size
          <input
            type="text"
            value={containerSize}
            onChange={(e) => setContainerSize(e.target.value)}
            placeholder="e.g. 20GP, 40HC"
            className="mt-1 w-full rounded border border-gray-300 px-2 py-1 text-xs"
          />
        </label>
      ) : null}

      <label className="block text-[11px] text-gray-600">
        Internal note (optional)
        <input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="e.g. Called 7 Dec, same as last time"
          className="mt-1 w-full rounded border border-gray-300 px-2 py-1 text-xs"
        />
      </label>

      {error ? <p className="text-[11px] text-red-600">{error}</p> : null}

      <div className="flex gap-2 pt-1">
        <button
          type="button"
          onClick={handleCreate}
          disabled={busy}
          className="flex-1 px-3 py-1.5 text-xs font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#FFA500] transition disabled:opacity-50"
        >
          {busy ? "Creating…" : "Create booking"}
        </button>
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setError("");
          }}
          disabled={busy}
          className="px-3 py-1.5 text-xs font-semibold rounded-md border border-gray-300 text-gray-700 hover:bg-gray-100"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

export default DuplicateBookingPanel;
