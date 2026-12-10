import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { authRequest } from "../requestMethods";

// ---------------- Formatting ----------------

const DAY = 24 * 60 * 60 * 1000;

function relative(iso) {
  if (!iso) return "";
  const diff = new Date(iso).getTime() - Date.now();
  const abs = Math.abs(diff);
  const h = Math.round(abs / (60 * 60 * 1000));
  const d = Math.round(abs / DAY);
  const span = h < 1 ? "under 1h" : h < 48 ? `${h}h` : `${d}d`;
  return diff < 0 ? `${span} ago` : `in ${span}`;
}

const fmtWhen = (iso) =>
  new Date(iso).toLocaleString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const gbp = (n) =>
  Number.isFinite(n) ? `£${Math.round(n).toLocaleString("en-GB")}` : "—";

const SEVERITY = {
  critical: { bar: "bg-red-500", badge: "bg-red-500/20 text-red-200 border-red-400/40", label: "Critical" },
  high: { bar: "bg-orange-400", badge: "bg-orange-500/15 text-orange-200 border-orange-400/40", label: "High" },
  medium: { bar: "bg-amber-300/80", badge: "bg-amber-400/10 text-amber-100 border-amber-300/30", label: "Medium" },
  low: { bar: "bg-slate-500", badge: "bg-white/5 text-slate-300 border-white/10", label: "Low" },
};

// ---------------- Building blocks ----------------

const Card = ({ title, subtitle, right, children, className = "" }) => (
  <section
    className={`relative rounded-2xl border border-white/10 bg-gradient-to-b from-[#0E1B20] to-[#0A1418] p-4 sm:p-5 shadow-[0_18px_60px_-28px_rgba(0,0,0,0.8)] ${className}`}
  >
    <div className="flex items-start justify-between gap-3 mb-3">
      <div>
        <h3 className="text-[15px] font-semibold tracking-wide text-white">{title}</h3>
        {subtitle ? <p className="mt-0.5 text-[11px] text-white/50">{subtitle}</p> : null}
      </div>
      {right}
    </div>
    {children}
  </section>
);

function Delta({ now, prev, betterWhen = "up", suffix = "", format }) {
  if (!Number.isFinite(now) || !Number.isFinite(prev)) {
    return <span className="text-[11px] text-white/40">no data for the previous 30 days</span>;
  }
  if (now === prev) {
    return <span className="text-[11px] text-white/40">same as previous 30 days</span>;
  }
  const up = now > prev;
  const good = betterWhen === "up" ? up : !up;
  const diff = Math.abs(Math.round((now - prev) * 10) / 10);
  return (
    <span className={`text-[11px] font-semibold ${good ? "text-emerald-300" : "text-red-300"}`}>
      {up ? "▲" : "▼"} {format ? format(diff) : diff}
      {suffix} vs previous 30 days
    </span>
  );
}

function Kpi({ label, value, hint, children, tone = "default" }) {
  const toneCls =
    tone === "bad" ? "border-red-400/40" : tone === "good" ? "border-emerald-400/30" : "border-white/10";
  return (
    <div className={`rounded-xl border ${toneCls} bg-white/[0.03] p-3.5`}>
      <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/50">{label}</p>
      <p className="mt-1.5 text-2xl font-bold text-white">{value}</p>
      <div className="mt-1 min-h-[16px]">{children}</div>
      {hint ? <p className="mt-1 text-[10px] text-white/40">{hint}</p> : null}
    </div>
  );
}

// ---------------- Page ----------------

export default function Home() {
  const navigate = useNavigate();
  const location = useLocation();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await authRequest.get("/shipments/ops-dashboard");
      setData(res.data);
    } catch (err) {
      if (err?.response?.status === 401) {
        const redirect = encodeURIComponent(location.pathname + location.search);
        navigate(`/login?redirect=${redirect}`, { replace: true });
        return;
      }
      setError(err?.response?.data?.message || "Could not load the dashboard.");
    } finally {
      setLoading(false);
    }
  }, [location.pathname, location.search, navigate]);

  useEffect(() => {
    load();
  }, [load]);

  const attention = data?.attention || [];
  const shown = showAll ? attention : attention.slice(0, 8);
  const cur = data?.kpis?.current || {};
  const prev = data?.kpis?.previous || {};
  const turnaround = cur.medianQuoteHours;

  return (
    <div className="min-h-[calc(100dvh-64px)] bg-[#0B1118] px-3 sm:px-6 py-5 sm:py-7">
      <div className="max-w-[1400px] mx-auto space-y-4">
        {/* Header */}
        <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[#FFA500]">Operations</p>
            <h1 className="text-xl sm:text-2xl font-semibold text-white">
              {new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}
            </h1>
            <p className="text-[12px] text-white/55 mt-0.5">
              {loading && !data
                ? "Loading…"
                : data
                  ? `${data.summary.open} open booking${data.summary.open === 1 ? "" : "s"} · ${
                      data.summary.critical + data.summary.high
                    } urgent item${data.summary.critical + data.summary.high === 1 ? "" : "s"}`
                  : ""}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              to="/newshipment"
              className="rounded-xl bg-[#FFA500] px-3.5 py-2 text-[13px] font-semibold text-[#0B1118] hover:brightness-110"
            >
              + New booking
            </Link>
            <Link
              to="/newuser"
              className="rounded-xl border border-white/10 bg-white/5 px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-white/10"
            >
              + New customer
            </Link>
            <Link
              to="/calendar"
              className="rounded-xl border border-white/10 bg-white/5 px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-white/10"
            >
              Calendar
            </Link>
            <button
              type="button"
              onClick={load}
              disabled={loading}
              className="rounded-xl border border-white/10 bg-white/5 px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-white/10 disabled:opacity-50"
            >
              {loading ? "Refreshing…" : "Refresh"}
            </button>
          </div>
        </div>

        {error ? (
          <div className="rounded-xl border border-red-300/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">{error}</div>
        ) : null}

        {data ? (
          <>
            {/* Pipeline */}
            <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-2">
              {data.pipeline.map((p, i) => (
                <Link
                  key={p.key}
                  to="/shipments"
                  className={`relative rounded-xl border px-3 py-3 transition hover:border-[#FFA500]/60 ${
                    p.key === "delivered"
                      ? "border-emerald-400/25 bg-emerald-500/[0.06]"
                      : i < 2
                        ? "border-sky-400/25 bg-sky-500/[0.06]"
                        : "border-white/10 bg-white/[0.03]"
                  }`}
                >
                  <p className="text-2xl font-bold text-white">{p.count}</p>
                  <p className="text-[11px] text-white/60 leading-tight">{p.label}</p>
                  {i < data.pipeline.length - 1 ? (
                    <span className="hidden xl:block absolute -right-[9px] top-1/2 -translate-y-1/2 text-white/25 text-xs z-10">
                      ▶
                    </span>
                  ) : null}
                </Link>
              ))}
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
              {/* Needs attention */}
              <Card
                className="xl:col-span-2"
                title="Needs attention"
                subtitle="Missed or near cut-offs, customers to chase, quotes waiting, and bookings missing key details – most urgent first."
                right={
                  attention.length ? (
                    <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] text-white/70">
                      {attention.length}
                    </span>
                  ) : null
                }
              >
                {attention.length ? (
                  <ul className="space-y-2">
                    {shown.map((a, idx) => {
                      const sev = SEVERITY[a.severity] || SEVERITY.low;
                      const href = a.shipmentId ? `/shipments/${a.shipmentId}` : a.customerId ? `/users/${a.customerId}` : null;
                      const body = (
                        <div className="relative flex gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 pl-4 hover:bg-white/[0.06] transition">
                          <span className={`absolute left-0 top-2 bottom-2 w-1 rounded-full ${sev.bar}`} />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${sev.badge}`}>
                                {sev.label}
                              </span>
                              <span className="text-[13px] font-semibold text-white">{a.title}</span>
                            </div>
                            <p className="mt-1 text-[11px] text-white/60 truncate">
                              {[a.shipmentId ? a.referenceNo : null, a.customer, a.route].filter(Boolean).join(" · ")}
                            </p>
                            {a.detail ? <p className="mt-0.5 text-[11px] text-white/45">{a.detail}</p> : null}
                          </div>
                          {a.at ? (
                            <span
                              className={`shrink-0 self-start text-[11px] font-semibold ${
                                new Date(a.at).getTime() < Date.now() ? "text-red-300" : "text-white/60"
                              }`}
                              title={fmtWhen(a.at)}
                            >
                              {relative(a.at)}
                            </span>
                          ) : null}
                        </div>
                      );
                      return <li key={`${a.kind}-${a.shipmentId || a.customerId}-${idx}`}>{href ? <Link to={href}>{body}</Link> : body}</li>;
                    })}
                  </ul>
                ) : (
                  <div className="rounded-xl border border-emerald-400/25 bg-emerald-500/[0.06] p-4 text-[13px] text-emerald-100">
                    ✓ Nothing needs attention right now.
                  </div>
                )}
                {attention.length > 8 ? (
                  <button
                    type="button"
                    onClick={() => setShowAll((v) => !v)}
                    className="mt-3 text-[12px] font-semibold text-[#FFA500] hover:underline"
                  >
                    {showAll ? "Show fewer" : `Show all ${attention.length}`}
                  </button>
                ) : null}
              </Card>

              {/* Next 7 days */}
              <Card
                title="Next 7 days"
                subtitle="Departures, arrivals and open agent cut-offs."
                right={
                  <Link to="/calendar" className="text-[12px] font-semibold text-[#FFA500] hover:underline">
                    Calendar →
                  </Link>
                }
              >
                {data.week.length ? (
                  <ul className="divide-y divide-white/5">
                    {data.week.map((w, i) => (
                      <li key={`${w.shipmentId}-${w.type}-${i}`}>
                        <Link to={`/shipments/${w.shipmentId}`} className="flex items-start gap-3 py-2 hover:bg-white/[0.03] rounded-lg px-1">
                          <span className="w-[76px] shrink-0 text-[11px] text-white/55 leading-tight">{fmtWhen(w.at)}</span>
                          <span className="min-w-0">
                            <span className="block text-[12px] font-semibold text-white truncate">
                              {w.type} · {w.referenceNo}
                            </span>
                            <span className="block text-[11px] text-white/50 truncate">
                              {[w.customer, w.route].filter(Boolean).join(" · ")}
                            </span>
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[12px] text-white/50">Nothing scheduled in the next 7 days.</p>
                )}
              </Card>
            </div>

            {/* KPIs */}
            <Card title="Last 30 days" subtitle="Compared with the 30 days before.">
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <Kpi label="New bookings" value={cur.newBookings ?? "—"}>
                  <Delta now={cur.newBookings} prev={prev.newBookings} />
                </Kpi>
                <Kpi
                  label="Quote turnaround"
                  value={turnaround === null || turnaround === undefined ? "—" : turnaround < 1 ? "<1h" : `${turnaround}h`}
                  hint="Median time from request to quote sent. Aim for under a working day."
                  tone={turnaround === null || turnaround === undefined ? "default" : turnaround > 24 ? "bad" : turnaround <= 8 ? "good" : "default"}
                >
                  <Delta now={cur.medianQuoteHours} prev={prev.medianQuoteHours} betterWhen="down" suffix="h" />
                </Kpi>
                <Kpi
                  label="Quote → booking"
                  value={cur.conversionPct === null || cur.conversionPct === undefined ? "—" : `${cur.conversionPct}%`}
                  hint={`${cur.quotesSent ?? 0} quote${cur.quotesSent === 1 ? "" : "s"} sent`}
                >
                  <Delta now={cur.conversionPct} prev={prev.conversionPct} suffix=" pts" />
                </Kpi>
                <Kpi label="Booked value" value={gbp(cur.bookedValueGBP)} hint="Quoted totals of new bookings (GBP).">
                  <Delta now={cur.bookedValueGBP} prev={prev.bookedValueGBP} format={gbp} />
                </Kpi>
                <Kpi label="Delivered" value={cur.delivered ?? "—"}>
                  <Delta now={cur.delivered} prev={prev.delivered} />
                </Kpi>
              </div>
            </Card>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* Top customers */}
              <Card className="lg:col-span-2" title="Busiest customers" subtitle="Open bookings, and bookings in the last 90 days.">
                {data.topCustomers.length ? (
                  <ul className="divide-y divide-white/5">
                    {data.topCustomers.map((c) => (
                      <li key={c.customerId}>
                        <Link to={`/users/${c.customerId}`} className="flex items-center justify-between gap-3 py-2 px-1 rounded-lg hover:bg-white/[0.03]">
                          <span className="text-[13px] font-semibold text-white truncate">{c.name}</span>
                          <span className="text-[11px] text-white/60 whitespace-nowrap">
                            <span className="text-emerald-300 font-semibold">{c.open} open</span> · {c.last90} in 90 days
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[12px] text-white/50">No bookings yet.</p>
                )}
              </Card>

              {/* Sea vs air */}
              <Card title="Open bookings by mode">
                {(() => {
                  const total = (data.modes.sea || 0) + (data.modes.air || 0);
                  const pct = (n) => (total ? Math.round((n / total) * 100) : 0);
                  return (
                    <div className="space-y-3">
                      {[
                        ["Sea", data.modes.sea, "bg-sky-400"],
                        ["Air", data.modes.air, "bg-[#FFA500]"],
                      ].map(([label, n, bar]) => (
                        <div key={label}>
                          <div className="flex justify-between text-[12px] text-white/80 mb-1">
                            <span>{label}</span>
                            <span className="font-semibold">{n}</span>
                          </div>
                          <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                            <div className={`h-full ${bar}`} style={{ width: `${pct(n)}%` }} />
                          </div>
                        </div>
                      ))}
                    </div>
                  );
                })()}
              </Card>
            </div>

            <p className="text-[10px] text-white/35">Updated {fmtWhen(data.generatedAt)}.</p>
          </>
        ) : null}
      </div>
    </div>
  );
}
