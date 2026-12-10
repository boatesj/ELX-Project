import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { authRequest } from "../requestMethods";

// Quote estimator: what similar past jobs were charged and actually cost.
// A guide for pricing – the final quote is always yours.

const gbp = (n) => (n === null || n === undefined ? "—" : `£${Math.round(n).toLocaleString("en-GB")}`);

export default function SimilarJobsPanel({ shipmentId, onUsePrice }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await authRequest.get(`/shipments/${shipmentId}/similar`);
        if (alive) setData(res.data);
      } catch (err) {
        if (alive) setError(err.response?.data?.message || "Couldn't load similar jobs.");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [shipmentId]);

  if (loading) return <p className="text-[11px] text-gray-500">Looking for similar past jobs…</p>;
  if (error) return <p className="text-[11px] text-red-600">{error}</p>;
  const s = data?.summary;
  if (!s || !s.found) {
    return (
      <div className="rounded-md border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-[11px] text-gray-600">
        <span className="font-semibold text-[#1A2930]">Price guide:</span> no similar priced jobs yet. As jobs get a price and costs
        under Job money, comparable ones will show here.
      </div>
    );
  }

  const marginAtSuggested =
    s.suggestedPrice && s.expectedCost ? Math.round(((s.suggestedPrice - s.expectedCost) / s.suggestedPrice) * 1000) / 10 : null;
  const basis =
    s.suggestedBasis === "per_kg"
      ? `£${s.medianPricePerKg}/kg × ${Math.round(s.thisJobKg)} kg, from ${s.closeMatches} close match${s.closeMatches === 1 ? "" : "es"}`
      : `typical price of ${s.closeMatches} close match${s.closeMatches === 1 ? "" : "es"}`;
  const jobs = showAll ? data.jobs : data.jobs.slice(0, 4);

  return (
    <div className="rounded-md border border-[#FFA500]/40 bg-[#FFA500]/[0.06] px-3 py-3 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Price guide · similar past jobs</p>
          <p className="text-lg font-semibold text-[#1A2930] leading-tight">
            {gbp(s.suggestedPrice)}
            <span className="text-[11px] font-normal text-gray-600"> suggested</span>
          </p>
          <p className="text-[10px] text-gray-500">{basis}</p>
        </div>
        {s.suggestedPrice && onUsePrice ? (
          <button
            type="button"
            onClick={() => onUsePrice(s.suggestedPrice)}
            className="px-2.5 py-1.5 text-[11px] font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#FFA500] hover:text-[#1A2930] transition"
          >
            Add {gbp(s.suggestedPrice)} as a quote line
          </button>
        ) : null}
      </div>

      <div className="grid grid-cols-3 gap-2 text-[11px]">
        <div>
          <p className="text-gray-500">Price range</p>
          <p className="font-semibold text-[#1A2930]">
            {s.priceMin === s.priceMax ? gbp(s.priceMin) : `${gbp(s.priceMin)} – ${gbp(s.priceMax)}`}
          </p>
        </div>
        <div>
          <p className="text-gray-500">Expected cost</p>
          <p className="font-semibold text-[#1A2930]">{gbp(s.expectedCost)}</p>
        </div>
        <div>
          <p className="text-gray-500">Margin at suggested</p>
          <p className={`font-semibold ${marginAtSuggested !== null && marginAtSuggested < 10 ? "text-red-700" : "text-[#1A2930]"}`}>
            {marginAtSuggested === null ? "—" : `${marginAtSuggested}%`}
          </p>
        </div>
      </div>

      {s.typicalCosts?.length ? (
        <div className="text-[11px]">
          <p className="text-gray-500 mb-0.5">Typical costs to get quotes for</p>
          <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[#1A2930]">
            {s.typicalCosts.map((c) => (
              <span key={c.category}>
                {c.label}: <span className="font-semibold">{gbp(c.medianGBP)}</span>
              </span>
            ))}
          </div>
        </div>
      ) : (
        <p className="text-[10px] text-gray-500">No costs recorded on these jobs yet – add them under Job money to see expected costs.</p>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-[11px]">
          <thead>
            <tr className="text-left text-[10px] uppercase tracking-wide text-gray-500">
              <th className="py-1 pr-2 font-semibold">Job</th>
              <th className="py-1 pr-2 font-semibold">Customer</th>
              <th className="py-1 pr-2 font-semibold">Cargo</th>
              <th className="py-1 pr-2 font-semibold text-right">Price</th>
              <th className="py-1 pr-2 font-semibold text-right">Cost</th>
              <th className="py-1 font-semibold text-right">Margin</th>
            </tr>
          </thead>
          <tbody>
            {jobs.map((j) => (
              <tr key={j.id} className={`border-t border-[#FFA500]/20 ${j.closeMatch ? "" : "text-gray-500"}`} title={j.reasons.join(", ")}>
                <td className="py-1 pr-2 whitespace-nowrap">
                  <Link to={`/shipments/${j.id}`} className={`hover:underline ${j.closeMatch ? "font-semibold text-[#1A2930]" : ""}`}>
                    {j.referenceNo}
                  </Link>
                  <span className="block text-[10px] text-gray-500">
                    {j.bookedAt ? new Date(j.bookedAt).toLocaleDateString("en-GB", { month: "short", year: "numeric" }) : ""}
                  </span>
                </td>
                <td className="py-1 pr-2 max-w-[140px] truncate">{j.customer}</td>
                <td className="py-1 pr-2 whitespace-nowrap">{j.cargo || "—"}</td>
                <td className="py-1 pr-2 text-right whitespace-nowrap">{gbp(j.priceGBP)}</td>
                <td className="py-1 pr-2 text-right whitespace-nowrap">{gbp(j.costGBP)}</td>
                <td className="py-1 text-right whitespace-nowrap">{j.marginPct === null ? "—" : `${j.marginPct}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex justify-between items-center">
        <p className="text-[10px] text-gray-500">Bold = closest matches (used for the suggestion). Hover a row to see why it matched.</p>
        {data.jobs.length > 4 ? (
          <button type="button" onClick={() => setShowAll((v) => !v)} className="text-[10px] font-semibold text-[#1A2930] underline">
            {showAll ? "Show fewer" : `Show all ${data.jobs.length}`}
          </button>
        ) : null}
      </div>
    </div>
  );
}
