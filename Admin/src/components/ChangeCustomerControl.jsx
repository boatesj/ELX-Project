import { useState } from "react";
import { Link } from "react-router-dom";
import { authRequest } from "../requestMethods";
import CustomerPicker from "./CustomerPicker";

// Shows who the job belongs to, and lets staff move it to another customer
// account with a reason. Price, costs, payments and documents stay with the job.

export default function ChangeCustomerControl({ shipment, onChanged }) {
  const current = shipment?.customer && typeof shipment.customer === "object" ? shipment.customer : null;
  const history = Array.isArray(shipment?.customerChanges) ? shipment.customerChanges : [];

  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [paymentWarning, setPaymentWarning] = useState("");
  const [showHistory, setShowHistory] = useState(false);

  const reset = () => {
    setOpen(false);
    setTarget(null);
    setReason("");
    setError("");
    setPaymentWarning("");
  };

  const move = async (confirmPayments = false) => {
    setSaving(true);
    setError("");
    try {
      const res = await authRequest.patch(`/shipments/${shipment._id}/customer`, {
        customerId: target?._id,
        reason,
        confirmPayments,
      });
      onChanged?.(res.data);
      reset();
    } catch (err) {
      const data = err.response?.data || {};
      if (err.response?.status === 409 && data.code === "PAYMENTS_RECORDED") setPaymentWarning(data.message);
      else setError(data.message || "Couldn't move the shipment.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-gray-500">Customer:</span>
        {current ? (
          <Link to={`/users/${current._id}`} className="font-semibold text-[#1A2930] hover:underline">
            {current.fullname || current.email}
          </Link>
        ) : (
          <span className="font-semibold text-red-700">none</span>
        )}
        {!open ? (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="px-2 py-0.5 text-[11px] font-semibold rounded-md border border-[#1A2930]/30 text-[#1A2930] hover:bg-[#1A2930] hover:text-white transition"
          >
            Change customer
          </button>
        ) : null}
        {history.length ? (
          <button type="button" onClick={() => setShowHistory((v) => !v)} className="text-[11px] text-gray-500 underline">
            moved {history.length}×
          </button>
        ) : null}
      </div>

      {showHistory && history.length ? (
        <ul className="mt-1.5 space-y-0.5 text-[11px] text-gray-600">
          {[...history].reverse().map((h, i) => (
            <li key={i}>
              {h.at ? new Date(h.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : ""}: {h.fromName || "—"} →{" "}
              {h.toName || "—"} · “{h.reason}”
            </li>
          ))}
        </ul>
      ) : null}

      {open ? (
        <div className="mt-2 max-w-xl rounded-md border border-slate-200 bg-white p-3 space-y-2 shadow-sm">
          <p className="text-[11px] text-gray-600">
            Moves this job to another account. Price, costs, payments and documents stay with the job; future quotes and updates go to
            the new customer.
          </p>
          <CustomerPicker value={target} onChange={(c) => { setTarget(c); setPaymentWarning(""); }} />
          <textarea
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why? e.g. Entered under Great Angel by mistake"
            className="border border-gray-300 rounded px-2 py-1.5 text-xs w-full bg-white"
          />
          {paymentWarning ? (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 space-y-2">
              <p>{paymentWarning}</p>
              <button
                type="button"
                disabled={saving}
                onClick={() => move(true)}
                className="px-3 py-1.5 text-[11px] font-semibold rounded-md border border-amber-600 text-amber-800 hover:bg-amber-100 disabled:opacity-50"
              >
                Yes, the payment belongs to the new customer – move it
              </button>
            </div>
          ) : null}
          {error ? <p className="text-[11px] text-red-600">{error}</p> : null}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={reset} className="px-3 py-1.5 text-[11px] rounded-md border border-gray-300 text-gray-700 hover:bg-gray-50">
              Cancel
            </button>
            {!paymentWarning ? (
              <button
                type="button"
                disabled={saving || !target?._id || !reason.trim() || target?._id === current?._id}
                onClick={() => move(false)}
                className="px-3 py-1.5 text-[11px] font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#FFA500] transition disabled:opacity-50"
              >
                {saving ? "Moving…" : target?.fullname ? `Move to ${target.fullname}` : "Move"}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
