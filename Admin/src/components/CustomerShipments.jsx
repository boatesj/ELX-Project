import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { authRequest } from "../requestMethods";

const PAST_STATUSES = ["delivered", "cancelled"];
const QUOTE_STATUSES = [
  "request_received",
  "under_review",
  "quoted",
  "customer_requested_changes",
  "customer_approved",
];

const statusLabel = (s) =>
  String(s || "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());

const statusClasses = (s) => {
  if (s === "delivered") return "bg-emerald-100 text-emerald-800";
  if (s === "cancelled") return "bg-gray-200 text-gray-600";
  if (QUOTE_STATUSES.includes(s)) return "bg-sky-100 text-sky-800";
  if (["sailed", "arrived", "cleared", "loaded"].includes(s))
    return "bg-indigo-100 text-indigo-800";
  return "bg-amber-100 text-amber-800"; // pending, booked, at_origin_yard
};

const fmtDate = (v) => {
  if (!v) return "—";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
};

const cargoLabel = (s) => {
  const size = s.cargo?.container?.size;
  if (s.mode === "Container" && size) return `Container · ${size}`;
  return s.mode || "—";
};

const FLASH_CSS = `
@keyframes elxActiveFlash {
  0%, 100% { background-color: rgba(34, 197, 94, 0.06); }
  50% { background-color: rgba(34, 197, 94, 0.24); }
}
.elx-active-row {
  animation: elxActiveFlash 2s ease-in-out infinite;
  box-shadow: inset 3px 0 0 #16a34a;
}
@media (prefers-reduced-motion: reduce) {
  .elx-active-row { animation: none; background-color: rgba(34, 197, 94, 0.14); }
}
`;

// Active = anything not yet delivered or cancelled
const isActive = (s) => !PAST_STATUSES.includes(s.status);

function ShipmentTable({ rows }) {
  if (!rows.length) {
    return <p className="text-[11px] text-gray-500 px-1 py-2">None.</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left text-[10px] uppercase tracking-wider text-gray-500 border-b border-gray-200">
            <th className="py-2 pr-3 font-semibold">Reference</th>
            <th className="py-2 pr-3 font-semibold">Cargo</th>
            <th className="py-2 pr-3 font-semibold">Route</th>
            <th className="py-2 pr-3 font-semibold">Sailing</th>
            <th className="py-2 pr-3 font-semibold">Booked</th>
            <th className="py-2 font-semibold">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr
              key={s._id}
              className={`border-b border-gray-100 last:border-0 ${
                isActive(s) ? "elx-active-row" : "hover:bg-white"
              }`}
              title={isActive(s) ? "Active – not yet delivered" : undefined}
            >
              <td className="py-2 pr-3 whitespace-nowrap">
                <Link
                  to={`/shipments/${s._id}`}
                  className={`font-semibold hover:text-[#FFA500] hover:underline ${
                    isActive(s) ? "text-green-700" : "text-[#1A2930]"
                  }`}
                >
                  {s.referenceNo || "—"}
                </Link>
                {s.ops?.agentBookingRef ? (
                  <span className="block text-[10px] text-gray-500">
                    Agent: {s.ops.agentBookingRef}
                  </span>
                ) : null}
              </td>
              <td className="py-2 pr-3 whitespace-nowrap">{cargoLabel(s)}</td>
              <td className="py-2 pr-3">
                {[s.ports?.originPort, s.ports?.destinationPort]
                  .filter(Boolean)
                  .join(" → ") || "—"}
              </td>
              <td className="py-2 pr-3 whitespace-nowrap">
                {fmtDate(s.shippingDate)}
              </td>
              <td className="py-2 pr-3 whitespace-nowrap">
                {fmtDate(s.createdAt)}
              </td>
              <td className="py-2 whitespace-nowrap">
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${statusClasses(
                    s.status,
                  )}`}
                >
                  {statusLabel(s.status)}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * All shipments for one customer, split into Current and Past.
 * Uses GET /shipments?customer=<id> (admin).
 */
function CustomerShipments({ customerId, customerName }) {
  const [shipments, setShipments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showPast, setShowPast] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);

  const handleDownloadPdf = async () => {
    setPdfBusy(true);
    setError("");
    try {
      const res = await authRequest.get(`/users/${customerId}/shipments/pdf`, {
        responseType: "blob",
      });
      const disposition = res.headers?.["content-disposition"] || "";
      const match = disposition.match(/filename="([^"]+)"/);
      const url = URL.createObjectURL(
        new Blob([res.data], { type: "application/pdf" }),
      );
      const a = document.createElement("a");
      a.href = url;
      const safeName = String(customerName || "customer")
        .replace(/[^A-Za-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      a.download = match ? match[1] : `ELX-Shipments-${safeName}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError("Could not create the PDF. Please try again.");
    } finally {
      setPdfBusy(false);
    }
  };

  useEffect(() => {
    if (!customerId) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const res = await authRequest.get(
          `/shipments?customer=${customerId}&limit=500`,
        );
        const list = Array.isArray(res.data) ? res.data : res.data?.data || [];
        if (!cancelled) setShipments(list);
      } catch (err) {
        if (!cancelled) {
          setError(err.response?.data?.message || "Could not load shipments.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [customerId]);

  const { current, past } = useMemo(() => {
    const cur = [];
    const old = [];
    for (const s of shipments) {
      (PAST_STATUSES.includes(s.status) ? old : cur).push(s);
    }
    return { current: cur, past: old };
  }, [shipments]);

  return (
    <section className="rounded-xl border border-gray-200 bg-slate-50 p-3 sm:p-4">
      <style>{FLASH_CSS}</style>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-gray-500">
            Shipments
          </h3>
          <p className="mt-1 text-[11px] text-gray-500">
            {loading
              ? "Loading…"
              : `${shipments.length} in total · ${current.length} current · ${past.length} past`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={pdfBusy || loading}
            className="px-3 py-1.5 text-xs font-semibold rounded-md border border-[#1A2930]/30 text-[#1A2930] hover:bg-[#1A2930] hover:text-white transition disabled:opacity-50"
          >
            {pdfBusy ? "Creating PDF…" : "Download PDF"}
          </button>
          <Link
            to={`/newshipment?customer=${customerId}`}
            className="px-3 py-1.5 text-xs font-semibold rounded-md bg-[#FFA500] text-[#1A2930] hover:bg-[#1A2930] hover:text-white transition"
          >
            + New booking
          </Link>
        </div>
      </div>

      {error ? <p className="text-[11px] text-red-600">{error}</p> : null}

      {!loading && !error ? (
        <div className="space-y-4">
          <div>
            <p className="text-[11px] font-semibold text-[#1A2930] mb-1">
              Current ({current.length})
            </p>
            <ShipmentTable rows={current} />
          </div>

          <div>
            <button
              type="button"
              onClick={() => setShowPast((v) => !v)}
              className="text-[11px] font-semibold text-[#1A2930] hover:underline"
            >
              {showPast ? "▾" : "▸"} Past – delivered & cancelled ({past.length})
            </button>
            {showPast ? (
              <div className="mt-1">
                <ShipmentTable rows={past} />
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}

export default CustomerShipments;
