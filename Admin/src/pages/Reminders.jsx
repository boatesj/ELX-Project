import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { authRequest } from "../requestMethods";

// Who to nudge today. Each reminder has its WhatsApp message ready:
// tap "Send WhatsApp", send it, and it's ticked off.

const GROUPS = [
  { kind: "cutoff", title: "Customer cut-offs", hint: "Paperwork or the loaded box due from the customer within 48 hours, or late." },
  {
    kind: "sailing",
    title: "Schedule changes",
    hint: "A carrier moved or dropped a sailing in the last 3 days. Where our bookings are on that vessel, tell the customers.",
  },
  {
    kind: "checklist",
    title: "Container bookings",
    hint: "Steps after booking that are stuck: box release, haulage, container and seal numbers, UCR, agent queries, draft and final B/L. Tick them off in the shipment's checklist.",
  },
  {
    kind: "supplier",
    title: "Suppliers to pay",
    hint: "Unpaid supplier costs that are now due: airfreight before they act, sea agents before the final BL, customs before goods release. Tick the cost as paid in Job money.",
  },
  { kind: "payment", title: "Payments to chase", hint: "Cargo has shipped and the job isn't paid in full." },
  { kind: "quote", title: "Quotes to follow up", hint: "Quote sent 3+ days ago with no answer." },
];

const SEV = {
  critical: "border-l-red-600",
  high: "border-l-amber-500",
  medium: "border-l-slate-400",
  low: "border-l-slate-300",
};

export default function Reminders() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [open, setOpen] = useState({});
  const [busy, setBusy] = useState("");
  const [digestMsg, setDigestMsg] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await authRequest.get("/admin/reminders");
      setData(res.data);
    } catch (err) {
      setError(err.response?.data?.message || "Couldn't load reminders.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const mark = async (r, action, days) => {
    setBusy(r.key);
    try {
      await authRequest.post("/admin/reminders/mark", { key: r.key, action, days });
      setData((d) => ({ ...d, reminders: d.reminders.filter((x) => x.key !== r.key) }));
    } catch (err) {
      setError(err.response?.data?.message || "Couldn't update that reminder.");
    } finally {
      setBusy("");
    }
  };

  const sendWhatsApp = (r) => {
    window.open(r.url, "_blank", "noopener");
    mark(r, "sent");
  };

  const sendDigest = async () => {
    setDigestMsg("Sending…");
    try {
      const res = await authRequest.post("/admin/reminders/digest");
      setDigestMsg(`Sent to ${res.data.to} (${res.data.count} reminder${res.data.count === 1 ? "" : "s"}).`);
    } catch (err) {
      setDigestMsg(err.response?.data?.error || err.response?.data?.message || "Couldn't send the email.");
    }
  };

  const reminders = data?.reminders || [];

  return (
    <div className="bg-[#D9D9D9] rounded-md p-3 sm:p-5 lg:m-[30px] lg:p-[20px] space-y-4">
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[#FFA500]">Reminders</p>
          <h1 className="text-xl font-semibold text-[#1A2930]">Who to nudge today</h1>
          <p className="text-xs text-gray-600 mt-0.5">
            Each message is written for you. Tap <strong>Send WhatsApp</strong>, press send in WhatsApp, and it's ticked off.
          </p>
        </div>
        <div className="flex gap-2 self-start md:self-auto">
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="px-3 py-1.5 text-xs font-semibold rounded-md border border-[#1A2930]/30 text-[#1A2930] bg-white hover:bg-gray-50 disabled:opacity-50"
          >
            {loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>

      {data?.digest ? (
        <div className="bg-white rounded-md shadow-sm px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-700">
          <span>
            Morning email to <strong>{data.digest.to}</strong> at {data.digest.time} (Mon–Sat)
            {data.digest.lastSentDate ? ` · last sent ${data.digest.lastSentDate}` : ""}
          </span>
          <span className="flex items-center gap-2">
            {digestMsg ? <span className="text-gray-500">{digestMsg}</span> : null}
            <button type="button" onClick={sendDigest} className="text-[11px] font-semibold text-[#1A2930] underline">
              Send me today's email now
            </button>
          </span>
        </div>
      ) : null}

      {error ? <p className="text-xs text-red-600 bg-red-50 border border-red-200 px-3 py-2 rounded-md">{error}</p> : null}

      {!loading && data && !reminders.length ? (
        <div className="bg-white rounded-md shadow-sm px-4 py-8 text-center text-sm text-gray-600">Nothing to chase today. ✅</div>
      ) : null}

      {GROUPS.map((g) => {
        const items = reminders.filter((r) => r.kind === g.kind);
        if (!items.length) return null;
        return (
          <section key={g.kind} className="bg-white rounded-md shadow-sm">
            <div className="px-4 pt-3 pb-2 border-b border-slate-100">
              <h2 className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">
                {g.title} <span className="text-[#1A2930]">({items.length})</span>
              </h2>
              <p className="text-[11px] text-gray-500">{g.hint}</p>
            </div>
            <ul className="divide-y divide-slate-100">
              {items.map((r) => (
                <li key={r.key} className={`px-4 py-3 border-l-4 ${SEV[r.severity] || SEV.medium}`}>
                  <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm text-[#1A2930]">
                        {r.customerId ? (
                          <Link to={`/users/${r.customerId}`} className="font-semibold hover:underline">
                            {r.customer}
                          </Link>
                        ) : (
                          <span className="font-semibold">{r.customer}</span>
                        )}{" "}
                        ·{" "}
                        <Link to={r.kind === "sailing" ? "/calendar" : `/shipments/${r.shipmentId}`} className="font-mono text-xs hover:underline">
                          {r.referenceNo}
                        </Link>
                      </p>
                      <p className="text-xs text-gray-700">
                        {r.title} <span className="text-gray-500">– {r.detail}</span>
                      </p>
                      {r.message && !r.phone ? (
                        <p className="text-[11px] text-amber-700">No WhatsApp number on file – WhatsApp will ask who to send it to.</p>
                      ) : null}
                      {r.message ? (
                        <button
                          type="button"
                          onClick={() => setOpen((o) => ({ ...o, [r.key]: !o[r.key] }))}
                          className="text-[11px] text-gray-500 underline mt-0.5"
                        >
                          {open[r.key] ? "Hide message" : "Show message"}
                        </button>
                      ) : null}
                      {open[r.key] ? (
                        <pre className="mt-1 whitespace-pre-wrap text-[11px] text-gray-700 bg-slate-50 border border-slate-200 rounded-md p-2 font-sans">
                          {r.message}
                        </pre>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap gap-1.5 shrink-0">
                      {!r.message ? (
                        <Link
                          to={r.kind === "sailing" ? "/calendar" : `/shipments/${r.shipmentId}`}
                          className="px-3 py-1.5 text-xs font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#FFA500]"
                          title={r.kind === "supplier" ? "Open the shipment and tick the cost as paid in Job money" : r.kind === "sailing" ? "See the sailing on the calendar" : "Open the shipment's checklist"}
                        >
                          {r.kind === "supplier" ? "Open Job money" : r.kind === "sailing" ? "Open calendar" : "Open checklist"}
                        </Link>
                      ) : (
                        <button
                          type="button"
                          disabled={busy === r.key}
                          onClick={() => sendWhatsApp(r)}
                          className="px-3 py-1.5 text-xs font-semibold rounded-md bg-[#15803D] text-white hover:brightness-110 disabled:opacity-50"
                        >
                          Send WhatsApp
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy === r.key}
                        onClick={() => mark(r, "snoozed", 1)}
                        className="px-2.5 py-1.5 text-xs rounded-md border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                      >
                        Tomorrow
                      </button>
                      <button
                        type="button"
                        disabled={busy === r.key}
                        onClick={() => mark(r, "done")}
                        className="px-2.5 py-1.5 text-xs rounded-md border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                        title="Already handled another way"
                      >
                        Done
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
