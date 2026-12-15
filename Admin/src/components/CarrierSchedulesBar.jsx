import { useCallback, useEffect, useState } from "react";
import { authRequest } from "../requestMethods";

// Calendar strip: which carriers feed the calendar, when they were last read,
// and a "Refresh now" button.

function when(v) {
  if (!v) return "never";
  const d = new Date(v);
  return Number.isNaN(d.getTime())
    ? "never"
    : d.toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export default function CarrierSchedulesBar({ onRefreshed }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await authRequest.get("/admin/schedules?weeks=1");
      setData(res.data);
    } catch (err) {
      setError(err.response?.data?.message || "Couldn't check carrier schedules.");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const refresh = async () => {
    setBusy(true);
    setError("");
    try {
      await authRequest.post("/admin/schedules/refresh");
      await load();
      onRefreshed?.();
    } catch (err) {
      setError(err.response?.data?.message || "Refresh failed.");
    } finally {
      setBusy(false);
    }
  };

  if (!data && !error) return null;
  const carriers = data?.carriers || [];
  const results = data?.lastResults || [];
  const anyConnected = carriers.some((c) => c.connected);

  return (
    <div
      className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-400/25 bg-teal-500/10 px-3 py-2 text-[12px] text-teal-50"
      data-testid="carrier-schedules"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span className="font-semibold">Carrier schedules</span>
        {carriers.map((c) => {
          const r = results.find((x) => x.carrier === c.code && !x.skipped);
          return (
            <span key={c.code}>
              {c.name}:{" "}
              {!c.connected ? (
                <span className="text-gray-400">not connected (add {c.missing.join(" and ")} in Render)</span>
              ) : r && !r.ok ? (
                <span className="text-red-200">error – {r.error}</span>
              ) : (
                <span className="text-emerald-200">connected{r ? ` · ${r.total} sailings` : ""}</span>
              )}
            </span>
          );
        })}
        <span className="text-gray-400">Last refreshed {when(data?.lastRunAt)}</span>
        {error ? <span className="text-red-200">{error}</span> : null}
      </div>
      {anyConnected ? (
        <button
          type="button"
          onClick={refresh}
          disabled={busy}
          className="rounded-lg border border-teal-300/40 px-3 py-1 font-semibold hover:bg-teal-400/10 disabled:opacity-50"
        >
          {busy ? "Refreshing…" : "Refresh now"}
        </button>
      ) : null}
    </div>
  );
}
