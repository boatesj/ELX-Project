import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { authRequest } from "../requestMethods";
import CustomerPicker from "../components/CustomerPicker";

// Shipping reports for a month or any dates: booked value, costs, margin,
// payments - by customer, by route, and job by job. Download as PDF.

const gbp = (n) =>
  n === null || n === undefined || !Number.isFinite(Number(n))
    ? "—"
    : `${n < 0 ? "-" : ""}£${Math.abs(Math.round(Number(n))).toLocaleString("en-GB")}`;
const pct = (n) => (n === null || n === undefined ? "—" : `${n}%`);
const pad = (x) => String(x).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const ym = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;

function presetRange(key) {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  switch (key) {
    case "this_month":
      return { month: ym(now) };
    case "last_month":
      return { month: ym(new Date(y, m - 1, 1)) };
    case "this_quarter": {
      const q = Math.floor(m / 3) * 3;
      return { from: ymd(new Date(y, q, 1)), to: ymd(now) };
    }
    case "year_to_date":
      return { from: ymd(new Date(y, 0, 1)), to: ymd(now) };
    case "last_12":
      return { from: ymd(new Date(y, m - 11, 1)), to: ymd(now) };
    default:
      return null;
  }
}

const PRESETS = [
  { key: "this_month", label: "This month" },
  { key: "last_month", label: "Last month" },
  { key: "this_quarter", label: "This quarter" },
  { key: "year_to_date", label: "Year to date" },
  { key: "last_12", label: "Last 12 months" },
  { key: "month", label: "Pick a month" },
  { key: "custom", label: "Custom dates" },
];

const card = "bg-white rounded-md shadow-sm";
const th = "px-3 py-2 text-[10px] font-semibold uppercase tracking-wide text-gray-500 whitespace-nowrap";
const td = "px-3 py-2 text-xs text-[#1A2930] whitespace-nowrap";

function Summary({ label, value, sub, accent }) {
  return (
    <div className={`${card} px-4 py-3 border-l-4 ${accent ? "border-[#FFA500]" : "border-[#1A2930]"}`}>
      <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">{label}</p>
      <p className="text-lg font-semibold text-[#1A2930]">{value}</p>
      {sub ? <p className="text-[11px] text-gray-500">{sub}</p> : null}
    </div>
  );
}

export default function Reports() {
  const [preset, setPreset] = useState("this_month");
  const [month, setMonth] = useState(ym(new Date()));
  const [from, setFrom] = useState(ymd(new Date(new Date().getFullYear(), new Date().getMonth(), 1)));
  const [to, setTo] = useState(ymd(new Date()));
  const [customer, setCustomer] = useState(null);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [error, setError] = useState("");

  const params = useMemo(() => {
    let p;
    if (preset === "month") p = { month };
    else if (preset === "custom") p = { from, to };
    else p = presetRange(preset);
    if (customer?._id) p = { ...p, customer: customer._id };
    return p;
  }, [preset, month, from, to, customer]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await authRequest.get("/shipments/report", { params });
      setReport(res.data);
    } catch (err) {
      setReport(null);
      setError(err.response?.data?.message || "Could not load the report.");
    } finally {
      setLoading(false);
    }
  }, [params]);

  useEffect(() => {
    load();
  }, [load]);

  const downloadPdf = async () => {
    setPdfBusy(true);
    setError("");
    try {
      const res = await authRequest.get("/shipments/report/pdf", { params, responseType: "blob" });
      const url = URL.createObjectURL(new Blob([res.data], { type: "application/pdf" }));
      const cd = res.headers?.["content-disposition"] || "";
      const match = /filename="([^"]+)"/.exec(cd);
      const a = document.createElement("a");
      a.href = url;
      // The server's filename header isn't readable cross-origin, so name it here too
      const fallback = params.month
        ? `ELX-Report-${params.month}`
        : `ELX-Report-${params.from}-to-${params.to}`;
      const who = customer?.fullname ? `-${customer.fullname.replace(/[^A-Za-z0-9]+/g, "-")}` : "";
      a.download = match ? match[1] : `${fallback}${who}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch {
      setError("Could not create the PDF. Please try again.");
    } finally {
      setPdfBusy(false);
    }
  };

  const s = report?.summary;
  const periodText = report
    ? (() => {
        const f = new Date(report.from);
        const last = new Date(new Date(report.to).getTime() - 86400000);
        const opt = { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" };
        return `${f.toLocaleDateString("en-GB", opt)} – ${last.toLocaleDateString("en-GB", opt)}`;
      })()
    : "";

  return (
    <div className="bg-[#D9D9D9] rounded-md p-3 sm:p-5 lg:m-[30px] lg:p-[20px] space-y-4">
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[#FFA500]">Reports</p>
          <h1 className="text-xl font-semibold text-[#1A2930]">Shipping report</h1>
          <p className="text-xs text-gray-500 mt-0.5">
            Jobs booked in the period, with price, costs, margin and payments. Internal – contains costs.
          </p>
        </div>
        <button
          type="button"
          onClick={downloadPdf}
          disabled={pdfBusy || loading || !report}
          className="self-start md:self-auto px-4 py-2 text-xs font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#FFA500] transition disabled:opacity-50"
        >
          {pdfBusy ? "Creating PDF…" : "Download PDF"}
        </button>
      </div>

      {/* Controls */}
      <div className={`${card} p-4 space-y-3`}>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => setPreset(p.key)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-full border transition ${
                preset === p.key ? "bg-[#1A2930] text-white border-[#1A2930]" : "border-gray-300 text-[#1A2930] hover:border-[#1A2930]"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-start">
          {preset === "month" ? (
            <label className="text-xs font-medium text-gray-700">
              Month
              <input
                type="month"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className="mt-1 border border-gray-300 rounded px-2 py-1.5 text-xs w-full bg-white"
              />
            </label>
          ) : null}
          {preset === "custom" ? (
            <>
              <label className="text-xs font-medium text-gray-700">
                From
                <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="mt-1 border border-gray-300 rounded px-2 py-1.5 text-xs w-full bg-white" />
              </label>
              <label className="text-xs font-medium text-gray-700">
                To (inclusive)
                <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="mt-1 border border-gray-300 rounded px-2 py-1.5 text-xs w-full bg-white" />
              </label>
            </>
          ) : null}
          <div className="text-xs font-medium text-gray-700 md:col-start-3">
            <span>Customer (optional)</span>
            <div className="mt-1">
              <CustomerPicker value={customer} onChange={setCustomer} />
            </div>
          </div>
        </div>
        <p className="text-[11px] text-gray-500">
          {loading ? "Loading…" : report ? `${periodText}${report.customerName ? ` · ${report.customerName}` : " · all customers"}` : ""}
        </p>
      </div>

      {error ? <p className="text-xs text-red-600 bg-red-50 border border-red-200 px-3 py-2 rounded-md">{error}</p> : null}

      {s ? (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            <Summary label="Jobs" value={s.jobs} sub={`${s.sea} sea · ${s.air} air`} />
            <Summary label="Booked value" value={gbp(s.priceGBP)} sub={s.jobs ? `avg ${gbp(s.avgPriceGBP)} per job` : ""} />
            <Summary label="Costs" value={gbp(s.costGBP)} sub={`${s.costedJobs} of ${s.jobs} jobs costed`} />
            <Summary
              label="Margin"
              value={s.costedJobs ? gbp(s.marginGBP) : "—"}
              sub={s.costedJobs ? `${pct(s.marginPct)} on costed jobs` : "no costs recorded"}
              accent
            />
            <Summary label="Owed on these jobs" value={gbp(s.outstandingGBP)} sub={`${gbp(s.receivedGBP)} received`} />
            <Summary label="Cash in / out" value={`${gbp(s.cashInGBP)} / ${gbp(s.cashOutGBP)}`} sub="paid to us / by us in period" />
          </div>

          <section className={card}>
            <h2 className="px-4 pt-3 text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">By customer</h2>
            <div className="overflow-x-auto">
              <table className="w-full mt-2">
                <thead className="bg-slate-50 text-left">
                  <tr>
                    <th className={th}>Customer</th>
                    <th className={`${th} text-right`}>Jobs</th>
                    <th className={`${th} text-right`}>Booked</th>
                    <th className={`${th} text-right`}>Costs</th>
                    <th className={`${th} text-right`}>Margin</th>
                    <th className={`${th} text-right`}>Margin %</th>
                    <th className={`${th} text-right`}>Received</th>
                    <th className={`${th} text-right`}>Owed</th>
                  </tr>
                </thead>
                <tbody>
                  {report.byCustomer.map((g) => (
                    <tr key={g.key} className="border-t border-slate-100">
                      <td className={`${td} font-semibold`}>
                        {g.customerId ? (
                          <Link to={`/users/${g.customerId}`} className="hover:underline">
                            {g.label}
                          </Link>
                        ) : (
                          g.label
                        )}
                      </td>
                      <td className={`${td} text-right`}>{g.jobs}</td>
                      <td className={`${td} text-right`}>{gbp(g.priceGBP)}</td>
                      <td className={`${td} text-right`}>{g.costedJobs ? gbp(g.costGBP) : "—"}</td>
                      <td className={`${td} text-right ${g.marginGBP < 0 ? "text-red-700" : ""}`}>{g.costedJobs ? gbp(g.marginGBP) : "—"}</td>
                      <td className={`${td} text-right`}>{pct(g.marginPct)}</td>
                      <td className={`${td} text-right`}>{gbp(g.receivedGBP)}</td>
                      <td className={`${td} text-right`}>{gbp(g.outstandingGBP)}</td>
                    </tr>
                  ))}
                  {!report.byCustomer.length ? (
                    <tr>
                      <td className={`${td} text-gray-500`} colSpan={8}>
                        No jobs booked in this period.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>

          <section className={card}>
            <h2 className="px-4 pt-3 text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">By route and mode</h2>
            <p className="px-4 text-[11px] text-gray-500">What similar jobs were charged and what they cost – a starting point for new quotes.</p>
            <div className="overflow-x-auto">
              <table className="w-full mt-2">
                <thead className="bg-slate-50 text-left">
                  <tr>
                    <th className={th}>Route</th>
                    <th className={`${th} text-right`}>Jobs</th>
                    <th className={`${th} text-right`}>Booked</th>
                    <th className={`${th} text-right`}>Price range</th>
                    <th className={`${th} text-right`}>Avg cost / job</th>
                    <th className={`${th} text-right`}>Margin %</th>
                  </tr>
                </thead>
                <tbody>
                  {report.byRoute.map((g) => (
                    <tr key={g.key} className="border-t border-slate-100">
                      <td className={`${td} font-semibold`}>{g.label}</td>
                      <td className={`${td} text-right`}>{g.jobs}</td>
                      <td className={`${td} text-right`}>{gbp(g.priceGBP)}</td>
                      <td className={`${td} text-right`}>
                        {g.jobs > 1 ? `${gbp(g.minPriceGBP)} – ${gbp(g.maxPriceGBP)}` : gbp(g.minPriceGBP)}
                      </td>
                      <td className={`${td} text-right`}>{gbp(g.avgCostGBP)}</td>
                      <td className={`${td} text-right`}>{pct(g.marginPct)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {report.bySupplier?.length ? (
            <section className={card}>
              <h2 className="px-4 pt-3 text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">By supplier</h2>
              <p className="px-4 text-[11px] text-gray-500">What each supplier charged on these jobs – useful when negotiating rates.</p>
              <div className="overflow-x-auto">
                <table className="w-full mt-2">
                  <thead className="bg-slate-50 text-left">
                    <tr>
                      <th className={th}>Supplier</th>
                      <th className={`${th} text-right`}>Jobs</th>
                      <th className={`${th} text-right`}>Costs</th>
                      <th className={`${th} text-right`}>Paid</th>
                      <th className={`${th} text-right`}>Unpaid</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.bySupplier.map((g) => (
                      <tr key={g.key} className="border-t border-slate-100">
                        <td className={`${td} font-semibold`}>{g.label}</td>
                        <td className={`${td} text-right`}>{g.jobs}</td>
                        <td className={`${td} text-right`}>{gbp(g.costGBP)}</td>
                        <td className={`${td} text-right`}>{gbp(g.paidGBP)}</td>
                        <td className={`${td} text-right ${g.unpaidGBP ? "text-amber-700" : ""}`}>{g.unpaidGBP ? gbp(g.unpaidGBP) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}

          <section className={card}>
            <h2 className="px-4 pt-3 text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">Jobs</h2>
            <div className="overflow-x-auto">
              <table className="w-full mt-2">
                <thead className="bg-slate-50 text-left">
                  <tr>
                    <th className={th}>Booked</th>
                    <th className={th}>Reference</th>
                    <th className={th}>Customer</th>
                    <th className={th}>Mode · route</th>
                    <th className={th}>Cargo</th>
                    <th className={`${th} text-right`}>Price</th>
                    <th className={`${th} text-right`}>Costs</th>
                    <th className={`${th} text-right`}>Margin</th>
                    <th className={`${th} text-right`}>Owed</th>
                  </tr>
                </thead>
                <tbody>
                  {report.jobs.map((j) => (
                    <tr key={j.id} className="border-t border-slate-100">
                      <td className={td}>{new Date(j.bookedAt).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}</td>
                      <td className={`${td} font-semibold`}>
                        <Link to={`/shipments/${j.id}`} className="hover:underline">
                          {j.referenceNo}
                        </Link>
                      </td>
                      <td className={td}>{j.customer}</td>
                      <td className={td}>
                        {j.mode} · {j.origin} → {j.destination}
                      </td>
                      <td className={td}>{j.packages.text || "—"}</td>
                      <td className={`${td} text-right`}>{gbp(j.money.priceGBP)}</td>
                      <td className={`${td} text-right`}>{j.money.hasCosts ? gbp(j.money.costGBP) : "—"}</td>
                      <td className={`${td} text-right ${j.money.marginGBP < 0 ? "text-red-700" : ""}`}>
                        {j.money.hasCosts ? gbp(j.money.marginGBP) : "—"}
                      </td>
                      <td className={`${td} text-right`}>{j.money.outstandingGBP ? gbp(j.money.outstandingGBP) : "paid"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
