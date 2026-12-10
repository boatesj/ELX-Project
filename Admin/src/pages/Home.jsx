import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { authRequest } from "../requestMethods";

// Director's snapshot: "are we on track this month, and if not, where?"
// Detail lives one click away (Today's work, Shipments, customer pages).

// ---------------- Formatting ----------------

const gbp = (n) => (Number.isFinite(n) ? `£${Math.round(n).toLocaleString("en-GB")}` : "—");
const gbpShort = (n) => {
  if (!Number.isFinite(n)) return "—";
  if (Math.abs(n) >= 1e6) return `£${(n / 1e6).toFixed(1)}M`;
  if (Math.abs(n) >= 1e4) return `£${Math.round(n / 1e3)}K`;
  return gbp(n);
};
const hours = (h) => (h === null || h === undefined ? "—" : h < 1 ? "<1h" : h >= 48 ? `${Math.round(h / 24)}d` : `${Math.round(h)}h`);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Status palette: reserved for state, always paired with an icon and a word.
const STATUS = {
  good: { color: "#0aac23", text: "text-[#53c556]", icon: "✓" },
  warning: { color: "#fbb315", text: "text-[#fbb315]", icon: "!" },
  critical: { color: "#dc3c3d", text: "text-[#ff7b7b]", icon: "✕" },
  neutral: { color: "rgba(255,255,255,0.25)", text: "text-white/55", icon: "–" },
};

// ---------------- Building blocks ----------------

function Status({ tone = "neutral", children }) {
  const s = STATUS[tone];
  return (
    <span className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${s.text}`}>
      <span
        aria-hidden
        className="grid h-4 w-4 place-items-center rounded-full text-[10px] font-bold text-[#0B1118]"
        style={{ background: s.color }}
      >
        {s.icon}
      </span>
      {children}
    </span>
  );
}

function Tile({ label, children, action, className = "" }) {
  return (
    <section
      className={`flex flex-col rounded-2xl border border-white/10 bg-gradient-to-b from-[#0E1B20] to-[#0A1418] p-4 sm:p-5 shadow-[0_18px_60px_-28px_rgba(0,0,0,0.8)] ${className}`}
    >
      <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-white/55">{label}</p>
      <div className="mt-2 flex-1">{children}</div>
      {action ? (
        <Link to={action.to} className="mt-3 self-start text-[12px] font-semibold text-[#FFA500] hover:underline">
          {action.label} →
        </Link>
      ) : null}
    </section>
  );
}

const Big = ({ children }) => <p className="text-[30px] leading-none font-semibold text-white">{children}</p>;
const Line = ({ children }) => <p className="mt-1.5 text-[12px] text-white/60">{children}</p>;

function Change({ now, before, betterWhen = "up", format = (v) => v, period }) {
  if (!Number.isFinite(now) || !Number.isFinite(before)) return <Line>Nothing to compare with yet</Line>;
  if (Math.round(now) === Math.round(before)) return <Line>Same as {period}</Line>;
  const up = now > before;
  const good = betterWhen === "up" ? up : !up;
  return (
    <p className={`mt-1.5 text-[12px] font-semibold ${good ? "text-[#53c556]" : "text-[#ff7b7b]"}`}>
      {up ? "▲" : "▼"} {format(Math.abs(now - before))} <span className="font-normal text-white/55">vs {period}</span>
    </p>
  );
}

/** Six monthly bars, current month in the accent. Hover shows the value. */
function MonthBars({ months }) {
  const max = Math.max(1, ...months.map((m) => m.valueGBP));
  return (
    <div className="mt-4">
      <p className="text-[11px] text-white/50 mb-1.5">Booked value by month</p>
      <div className="flex items-end gap-1.5 h-[64px]" role="img" aria-label="Booked value, last six months">
        {months.map((m) => {
          const h = m.valueGBP > 0 ? Math.max(4, Math.round((m.valueGBP / max) * 64)) : 0;
          return (
            <div key={m.label} className="group relative flex-1 h-full flex items-end">
              <div
                className="w-full rounded-t-[4px]"
                style={{ height: h, background: m.current ? "#FFA500" : "rgba(255,255,255,0.22)" }}
              />
              <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-md border border-white/10 bg-[#0B1118] px-2 py-1 text-[11px] text-white group-hover:block">
                {m.label}: {gbp(m.valueGBP)} · {plural(m.bookings, "booking")}
                {m.current ? " (so far)" : ""}
              </span>
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex gap-1.5">
        {months.map((m) => (
          <span key={m.label} className={`flex-1 text-center text-[10px] ${m.current ? "text-white" : "text-white/40"}`}>
            {m.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Progress to target with a marker for where the month is heading. */
function TargetMeter({ value, projected, target, dayOfMonth, daysInMonth }) {
  const scale = Math.max(target, projected, value) * 1.05;
  const pct = (n) => `${Math.min(100, (n / scale) * 100)}%`;
  const onPace = projected >= target;
  const tone = onPace ? "good" : projected >= target * 0.9 ? "warning" : "critical";
  return (
    <div className="mt-4">
      <div className="relative h-2.5 rounded-full bg-white/10">
        <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: pct(value), background: STATUS[tone].color }} />
        <div
          className="absolute -top-1 -bottom-1 w-[2px] bg-white/70"
          style={{ left: pct(target) }}
          title={`Target ${gbp(target)}`}
        />
        <div
          className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#0B1118]"
          style={{ left: pct(projected), background: "rgba(255,255,255,0.55)" }}
          title={`Heading for ${gbp(projected)}`}
        />
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <Status tone={tone}>
          {onPace ? "On course for target" : `Heading for ${gbpShort(projected)} – ${gbpShort(target - projected)} short`}
        </Status>
        <span className="text-[11px] text-white/50">
          Target {gbp(target)} · day {dayOfMonth} of {daysInMonth}
        </span>
      </div>
    </div>
  );
}

function TargetsDialog({ targets, onClose, onSaved }) {
  const [form, setForm] = useState({
    monthlyRevenueGBP: targets.monthlyRevenueGBP || "",
    quoteTurnaroundHours: targets.quoteTurnaroundHours || 24,
    conversionPct: targets.conversionPct || 30,
  });
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setErr("");
    try {
      await authRequest.put("/admin/settings", {
        targets: {
          monthlyRevenueGBP: Number(form.monthlyRevenueGBP) || 0,
          quoteTurnaroundHours: Number(form.quoteTurnaroundHours) || 24,
          conversionPct: Number(form.conversionPct) || 30,
        },
      });
      onSaved();
    } catch (e2) {
      setErr(e2?.response?.data?.message || "Could not save targets.");
      setSaving(false);
    }
  };

  const field = (key, label, suffix, hint) => (
    <label className="block">
      <span className="text-[12px] font-semibold text-white/80">{label}</span>
      <div className="mt-1 flex items-center rounded-xl border border-white/15 bg-white/5 focus-within:border-[#FFA500]/70">
        {suffix === "£" ? <span className="pl-3 text-white/50">£</span> : null}
        <input
          type="number"
          min="0"
          inputMode="numeric"
          value={form[key]}
          onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
          className="w-full bg-transparent px-3 py-2 text-[14px] text-white outline-none"
        />
        {suffix !== "£" ? <span className="pr-3 text-white/50">{suffix}</span> : null}
      </div>
      {hint ? <span className="mt-1 block text-[11px] text-white/45">{hint}</span> : null}
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onClick={onClose}>
      <form
        onSubmit={save}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm space-y-4 rounded-2xl border border-white/10 bg-[#0E1B20] p-5"
      >
        <h2 className="text-[16px] font-semibold text-white">Targets</h2>
        {field("monthlyRevenueGBP", "Monthly booked value", "£", "Leave blank to compare with last month only.")}
        {field("quoteTurnaroundHours", "Quote turnaround", "hours")}
        {field("conversionPct", "Quotes that become bookings", "%")}
        {err ? <p className="text-[12px] text-[#ff7b7b]">{err}</p> : null}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-white/10 px-3.5 py-2 text-[13px] text-white/80 hover:bg-white/5">
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-[#FFA500] px-3.5 py-2 text-[13px] font-semibold text-[#0B1118] hover:brightness-110 disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save targets"}
          </button>
        </div>
      </form>
    </div>
  );
}

const HEALTH = {
  green: { tone: "good", title: "On track", border: "border-[#0aac23]/40", bg: "bg-[#0aac23]/[0.07]" },
  amber: { tone: "warning", title: "Watch", border: "border-[#fbb315]/40", bg: "bg-[#fbb315]/[0.06]" },
  red: { tone: "critical", title: "Act today", border: "border-[#dc3c3d]/50", bg: "bg-[#dc3c3d]/[0.08]" },
};
const SEV_TONE = { critical: "critical", high: "critical", medium: "warning", low: "neutral" };

// ---------------- Page ----------------

export default function Home() {
  const navigate = useNavigate();
  const location = useLocation();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editTargets, setEditTargets] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await authRequest.get("/shipments/exec-snapshot");
      setData(res.data);
    } catch (err) {
      if (err?.response?.status === 401) {
        navigate(`/login?redirect=${encodeURIComponent(location.pathname + location.search)}`, { replace: true });
        return;
      }
      setError(err?.response?.data?.message || "Could not load the snapshot.");
    } finally {
      setLoading(false);
    }
  }, [location.pathname, location.search, navigate]);

  useEffect(() => {
    load();
  }, [load]);

  const d = data;
  const health = d ? HEALTH[d.health.state] : null;
  const urgent = d ? d.health.critical + d.health.high : 0;
  const totalIssues = d ? d.health.byKind.reduce((s, k) => s + k.count, 0) : 0;

  return (
    <div className="min-h-[calc(100dvh-64px)] bg-[#0B1118] px-3 sm:px-6 py-5 sm:py-7">
      <div className="max-w-[1400px] mx-auto space-y-4">
        {/* Header */}
        <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[#FFA500]">State of affairs</p>
            <h1 className="text-xl sm:text-2xl font-semibold text-white">
              {new Date().toLocaleDateString("en-GB", { month: "long", year: "numeric" })}
            </h1>
            <p className="text-[12px] text-white/55 mt-0.5">
              {d
                ? `Day ${d.revenue.dayOfMonth} of ${d.revenue.daysInMonth} · updated ${new Date(d.asOf).toLocaleTimeString("en-GB", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}`
                : loading
                  ? "Loading…"
                  : ""}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              to="/operations"
              className="rounded-xl bg-[#FFA500] px-3.5 py-2 text-[13px] font-semibold text-[#0B1118] hover:brightness-110"
            >
              Today's work
            </Link>
            <button
              type="button"
              onClick={() => setEditTargets(true)}
              disabled={!d}
              className="rounded-xl border border-white/10 bg-white/5 px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-white/10 disabled:opacity-50"
            >
              Targets
            </button>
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

        {d ? (
          <>
            {/* Health */}
            <section className={`rounded-2xl border ${health.border} ${health.bg} p-4 sm:p-5`}>
              <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                <div>
                  <Status tone={health.tone}>
                    <span className="text-[13px] uppercase tracking-[0.14em]">{health.title}</span>
                  </Status>
                  <p className="mt-1.5 text-[15px] text-white">
                    {urgent
                      ? `${plural(urgent, "urgent item")} – ${d.health.critical ? `${d.health.critical} critical. ` : ""}Sort these today.`
                      : totalIssues
                        ? `Nothing urgent. ${plural(totalIssues, "item")} to tidy up.`
                        : d.health.reasons?.length
                          ? "No urgent jobs, but keep an eye on the money."
                          : "Nothing needs attention."}
                  </p>
                  {d.health.reasons?.length ? (
                    <ul className="mt-1.5 space-y-0.5">
                      {d.health.reasons.map((r) => (
                        <li key={r} className="text-[13px] text-white/75">
                          · {r}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
                <Link to="/operations" className="text-[12px] font-semibold text-[#FFA500] hover:underline whitespace-nowrap">
                  Open today's work →
                </Link>
              </div>
              {d.health.byKind.length ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {d.health.byKind.map((k) => (
                    <Link
                      key={k.kind}
                      to={`/operations?kind=${k.kind}`}
                      className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#0B1118]/60 px-3 py-1.5 hover:border-[#FFA500]/60"
                    >
                      <span className="text-[16px] font-semibold text-white">{k.count}</span>
                      <Status tone={SEV_TONE[k.severity]}>
                        <span className="font-normal text-white/75">{k.label}</span>
                      </Status>
                    </Link>
                  ))}
                </div>
              ) : null}
            </section>

            {/* Row 1: money */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <Tile label="Booked this month" className="lg:col-span-2" action={{ to: "/shipments", label: "All shipments" }}>
                <p className="text-[48px] leading-none font-semibold text-white">{gbp(d.revenue.mtdGBP)}</p>
                <Change
                  now={d.revenue.mtdGBP}
                  before={d.revenue.lastMonthToDateGBP}
                  format={gbp}
                  period={`last month by day ${d.revenue.dayOfMonth}`}
                />
                {d.revenue.targetGBP > 0 ? (
                  <TargetMeter
                    value={d.revenue.mtdGBP}
                    projected={d.revenue.projectedGBP}
                    target={d.revenue.targetGBP}
                    dayOfMonth={d.revenue.dayOfMonth}
                    daysInMonth={d.revenue.daysInMonth}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditTargets(true)}
                    className="mt-3 text-[12px] font-semibold text-[#FFA500] hover:underline"
                  >
                    Set a monthly target to see whether you're on course →
                  </button>
                )}
                <MonthBars months={d.revenue.months} />
              </Tile>

              <div className="grid grid-cols-1 gap-4">
              <Tile label="Margin this month" action={{ to: "/reports", label: "Reports" }}>
                {d.margin?.current?.costedJobs ? (
                  <>
                    <Big>{gbp(d.margin.current.marginGBP)}</Big>
                    <Line>
                      {d.margin.current.marginPct}% on {d.margin.current.costedJobs} of {plural(d.margin.current.jobs, "job")} with costs recorded
                    </Line>
                    {d.margin.previous?.marginPct !== null && d.margin.previous?.marginPct !== undefined ? (
                      <Change
                        now={d.margin.current.marginPct}
                        before={d.margin.previous.marginPct}
                        format={(v) => `${Math.round(v * 10) / 10} pts`}
                        period="last month"
                      />
                    ) : null}
                  </>
                ) : (
                  <>
                    <Big>—</Big>
                    <Line>
                      {d.margin?.current?.jobs
                        ? `No costs recorded on this month's ${plural(d.margin.current.jobs, "job")} yet. Add them under Job money on each shipment.`
                        : "No jobs booked this month yet."}
                    </Line>
                  </>
                )}
              </Tile>
              <Tile label="Money owed" action={d.owed.oldest ? { to: `/shipments/${d.owed.oldest.shipmentId}`, label: "Chase the oldest" } : null}>
                <Big>{gbp(d.owed.totalGBP)}</Big>
                <Line>
                  {d.owed.jobs
                    ? `${plural(d.owed.jobs, "job")} shipped, not paid in full${d.owed.partPaid ? ` (${d.owed.partPaid} part-paid)` : ""}`
                    : "Every shipped job is marked paid."}
                </Line>
                <div className="mt-3">
                  {d.owed.over30Days ? (
                    <Status tone="critical">{plural(d.owed.over30Days, "job")} over 30 days</Status>
                  ) : d.owed.jobs ? (
                    <Status tone="good">Nothing over 30 days</Status>
                  ) : (
                    <Status tone="good">All clear</Status>
                  )}
                </div>
                {d.owed.oldest ? (
                  <p className="mt-3 text-[12px] text-white/60">
                    Oldest: <span className="text-white">{d.owed.oldest.referenceNo}</span> · {d.owed.oldest.customer} ·{" "}
                    {gbp(d.owed.oldest.valueGBP)} · {d.owed.oldest.days} days
                  </p>
                ) : null}
                {d.owed.suppliersDueGBP ? (
                  <div className="mt-3">
                    <Link to="/reminders" className="hover:opacity-80">
                      <Status tone="warning">
                        {gbp(d.owed.suppliersDueGBP)} due to suppliers now ({plural(d.owed.suppliersDueCount, "cost")})
                      </Status>
                    </Link>
                  </div>
                ) : null}
                {d.owed.outAheadGBP ? (
                  <div className="mt-3">
                    <Status tone="warning">
                      {gbp(d.owed.outAheadGBP)} paid to suppliers ahead of payment ({plural(d.owed.outAheadJobs, "job")})
                    </Status>
                  </div>
                ) : null}
              </Tile>
              </div>
            </div>

            {/* Row 2: the business running */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <Tile label="Live shipments" action={{ to: "/shipments", label: "Shipments" }}>
                <Big>{d.volume.active}</Big>
                <Line>
                  {d.volume.sea} sea · {d.volume.air} air
                </Line>
                <p className="mt-3 text-[12px] text-white/75">
                  {plural(d.volume.bookingsMtd, "new booking")} this month
                </p>
                <Change
                  now={d.volume.bookingsMtd}
                  before={d.volume.bookingsLastMonthToDate}
                  period={`last month by day ${d.revenue.dayOfMonth}`}
                />
              </Tile>

              <Tile label="Quotes · last 30 days" action={{ to: "/operations?kind=quote_waiting", label: "Quotes waiting" }}>
                <Big>{hours(d.quotes.medianHours)}</Big>
                <Line>typical time to send a quote</Line>
                <div className="mt-2">
                  {d.quotes.medianHours === null ? (
                    <Status>No quotes sent yet</Status>
                  ) : d.quotes.medianHours <= d.quotes.targetHours ? (
                    <Status tone="good">Within {d.quotes.targetHours}h target</Status>
                  ) : (
                    <Status tone="critical">Slower than {d.quotes.targetHours}h target</Status>
                  )}
                </div>
                <p className="mt-3 text-[12px] text-white/75">
                  {d.quotes.conversionPct === null ? "—" : `${d.quotes.conversionPct}%`} of {plural(d.quotes.sent || 0, "quote")} became bookings
                </p>
                <div className="mt-1.5">
                  {d.quotes.conversionPct === null ? null : d.quotes.conversionPct >= d.quotes.targetConversionPct ? (
                    <Status tone="good">At or above {d.quotes.targetConversionPct}% target</Status>
                  ) : (
                    <Status tone="warning">Below {d.quotes.targetConversionPct}% target</Status>
                  )}
                </div>
              </Tile>

              <Tile label="Cut-offs · last 30 days" action={{ to: "/calendar", label: "Calendar" }}>
                <Big>{d.service.cutoffPct === null ? "—" : `${d.service.cutoffPct}%`}</Big>
                <Line>
                  {d.service.cutoffsDue
                    ? `${d.service.cutoffsMet} of ${d.service.cutoffsDue} agent cut-offs ticked off in time`
                    : "No agent cut-offs fell due"}
                </Line>
                <div className="mt-3 space-y-1.5">
                  {d.service.missedOpen ? <Status tone="critical">{plural(d.service.missedOpen, "missed cut-off")} still open</Status> : null}
                  {d.service.pastEta ? <Status tone="warning">{plural(d.service.pastEta, "shipment")} past ETA</Status> : null}
                  {d.service.stalled ? <Status tone="neutral">{d.service.stalled} with no update for 7 days</Status> : null}
                  {!d.service.missedOpen && !d.service.pastEta && !d.service.stalled ? <Status tone="good">Nothing running late</Status> : null}
                </div>
              </Tile>

              <Tile label="Biggest customers · 90 days" action={{ to: "/users", label: "Customers" }}>
                {d.customers.top.length ? (
                  <>
                    <ul className="space-y-2">
                      {d.customers.top.map((c, i) => {
                        const row = (
                          <>
                            <div className="flex justify-between gap-2 text-[12px]">
                              <span className="truncate text-white">{c.name}</span>
                              <span className="shrink-0 text-white/60">{c.sharePct}%</span>
                            </div>
                            <div className="mt-1 h-1.5 rounded-full bg-white/10">
                              <div
                                className="h-full rounded-full"
                                style={{ width: `${c.sharePct}%`, background: i === 0 ? "#FFA500" : "rgba(255,255,255,0.35)" }}
                              />
                            </div>
                          </>
                        );
                        return (
                          <li key={c.customerId || c.name} title={`${gbp(c.valueGBP)} · ${plural(c.bookings, "booking")}`}>
                            {c.customerId ? <Link to={`/users/${c.customerId}`} className="block hover:opacity-80">{row}</Link> : row}
                          </li>
                        );
                      })}
                    </ul>
                    <div className="mt-3">
                      {d.customers.biggestSharePct > 40 ? (
                        <Status tone="warning">One customer is {d.customers.biggestSharePct}% of business</Status>
                      ) : (
                        <Status tone="good">No customer over 40%</Status>
                      )}
                    </div>
                  </>
                ) : (
                  <Line>No bookings in the last 90 days.</Line>
                )}
              </Tile>
            </div>

            <p className="text-[11px] text-white/40">
              Booked value = job price (or quote total) in GBP of bookings made in the period. Margin counts only jobs with costs recorded under Job money.
            </p>
          </>
        ) : null}
      </div>

      {editTargets && d ? (
        <TargetsDialog
          targets={d.targets}
          onClose={() => setEditTargets(false)}
          onSaved={() => {
            setEditTargets(false);
            load();
          }}
        />
      ) : null}
    </div>
  );
}
