import { useEffect, useMemo, useState } from "react";
import { authRequest } from "../requestMethods";

// Job money: what we charge, what suppliers charge us, what the customer has paid.
// Internal only - never shown to customers.

const inputCls = "border border-gray-300 rounded px-2 py-1.5 text-xs w-full bg-white";
const labelCls = "block text-[10px] font-semibold uppercase tracking-wide text-gray-500 mb-0.5";

const CATEGORY_FALLBACK = [
  { value: "pickup", label: "Pickup / collection" },
  { value: "freight", label: "Freight (air or sea)" },
  { value: "origin_charges", label: "UK charges & docs" },
  { value: "customs", label: "Destination customs & duty" },
  { value: "delivery", label: "Local delivery" },
  { value: "agent_fees", label: "Agent fees" },
  { value: "other", label: "Other" },
];
const METHOD_LABELS = {
  bank_transfer: "Bank transfer",
  card: "Card",
  cash: "Cash",
  mobile_money: "Mobile money",
  cheque: "Cheque",
  other: "Other",
};

const AIR_PRESET = [
  { category: "pickup", description: "Collection from producer" },
  { category: "freight", description: "Airline freight" },
  { category: "customs", description: "Ghana customs, duty & clearance", foreignCurrency: "GHS" },
  { category: "delivery", description: "Delivery to institution", foreignCurrency: "GHS" },
];
const SEA_PRESET = [
  { category: "freight", description: "Ocean freight (agent invoice)" },
  { category: "origin_charges", description: "UK charges, VGM & docs" },
  { category: "customs", description: "Destination clearance", foreignCurrency: "GHS" },
];

const gbp = (n) =>
  Number.isFinite(Number(n)) && n !== null && n !== ""
    ? `£${Number(n).toLocaleString("en-GB", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
    : "—";
const toDay = (v) => (v ? new Date(v).toISOString().slice(0, 10) : "");
const today = () => new Date().toISOString().slice(0, 10);
const n = (v) => (v === "" || v === null || v === undefined ? 0 : Number(v) || 0);
const lineGBP = (c) => (n(c.amountGBP) > 0 ? n(c.amountGBP) : n(c.quotedGBP));

const omitKey = (row) => {
  const copy = { ...row };
  delete copy.key; // React list key only
  return copy;
};

const blankCost = (over = {}) => ({
  key: Math.random().toString(36).slice(2),
  category: "other",
  supplier: "",
  description: "",
  quotedGBP: "",
  amountGBP: "",
  foreignCurrency: "",
  foreignAmount: "",
  fxRate: "",
  invoiceRef: "",
  paidAt: "",
  ...over,
});
const blankPayment = () => ({
  key: Math.random().toString(36).slice(2),
  amountGBP: "",
  receivedAt: today(),
  method: "bank_transfer",
  reference: "",
});

function fromServer(fin) {
  return {
    priceGBP: fin?.priceGBP ?? "",
    notes: fin?.notes || "",
    costs: (fin?.costs || []).map((c) =>
      blankCost({
        ...c,
        key: c._id,
        quotedGBP: c.quotedGBP ?? "",
        amountGBP: c.amountGBP ?? "",
        foreignAmount: c.foreignAmount ?? "",
        fxRate: c.fxRate ?? "",
        paidAt: toDay(c.paidAt),
      }),
    ),
    payments: (fin?.payments || []).map((p) => ({ ...p, key: p._id, receivedAt: toDay(p.receivedAt) })),
  };
}

function Stat({ label, value, sub, tone = "default" }) {
  const tones = {
    default: "text-[#1A2930]",
    good: "text-emerald-700",
    bad: "text-red-700",
    warn: "text-amber-700",
  };
  return (
    <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">{label}</p>
      <p className={`text-sm font-semibold ${tones[tone]}`}>{value}</p>
      {sub ? <p className="text-[10px] text-gray-500">{sub}</p> : null}
    </div>
  );
}

export default function JobMoneyPanel({ shipment, onSaved }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const [form, setForm] = useState({ priceGBP: "", notes: "", costs: [], payments: [] });
  const [quoteTotal, setQuoteTotal] = useState(0);
  const [categories, setCategories] = useState(CATEGORY_FALLBACK);
  const [dirty, setDirty] = useState(false);
  const [suppliers, setSuppliers] = useState([]);

  const isAir = shipment?.serviceType === "air_freight" || /air/i.test(String(shipment?.mode || ""));

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await authRequest.get(`/shipments/${shipment._id}/finance`);
        if (!alive) return;
        setForm(fromServer(res.data.finance));
        setQuoteTotal(res.data.quoteTotalGBP || 0);
        if (res.data.costCategories?.length) setCategories(res.data.costCategories);
        if ((res.data.finance?.costs || []).length || (res.data.finance?.payments || []).length) setOpen(true);
        try {
          const sup = await authRequest.get("/suppliers");
          if (alive && Array.isArray(sup.data)) setSuppliers(sup.data);
        } catch {
          /* Suppliers list is optional - free text still works */
        }
      } catch (err) {
        if (alive) setError(err.response?.data?.message || "Could not load job money.");
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [shipment._id]);

  // Live totals while typing
  const t = useMemo(() => {
    const price = n(form.priceGBP) > 0 ? n(form.priceGBP) : quoteTotal;
    const cost = form.costs.reduce((s, c) => s + lineGBP(c), 0);
    const costPaid = form.costs.filter((c) => c.paidAt).reduce((s, c) => s + lineGBP(c), 0);
    const received = form.payments.reduce((s, p) => s + n(p.amountGBP), 0);
    const margin = price - cost;
    return {
      price,
      cost,
      costPaid,
      received,
      owed: Math.max(0, price - received),
      margin,
      marginPct: price > 0 ? Math.round((margin / price) * 1000) / 10 : null,
      ahead: Math.max(0, costPaid - received),
      hasCosts: form.costs.length > 0,
    };
  }, [form, quoteTotal]);

  const set = (patch) => {
    setForm((f) => ({ ...f, ...patch }));
    setDirty(true);
    setOk("");
  };
  const setCost = (key, patch) => set({ costs: form.costs.map((c) => (c.key === key ? { ...c, ...patch } : c)) });
  const setPayment = (key, patch) => set({ payments: form.payments.map((p) => (p.key === key ? { ...p, ...patch } : p)) });

  // Which supplier type normally does each cost, by service
  const typeFor = (category) =>
    category === "customs" || category === "delivery"
      ? "customs_agent"
      : isAir
        ? "airfreight"
        : "booking_agent";
  const usualSupplier = (category) => {
    const t = typeFor(category);
    // A sea job's own booking agent wins over the usual one
    if (t === "booking_agent" && shipment?.ops?.agent) {
      const own = suppliers.find((x) => String(x._id) === String(shipment.ops.agent));
      if (own) return own;
    }
    return suppliers.find((x) => x.type === t && x.isDefault) || null;
  };

  const addPreset = () => {
    const preset = isAir ? AIR_PRESET : SEA_PRESET;
    const have = new Set(form.costs.map((c) => c.category));
    set({
      costs: [
        ...form.costs,
        ...preset
          .filter((p) => !have.has(p.category))
          .map((p) => {
            const sup = usualSupplier(p.category);
            return blankCost({ ...p, ...(sup ? { supplier: sup.name, supplierId: sup._id } : {}) });
          }),
      ],
    });
  };

  // Typing a name that matches a saved supplier links it; anything else stays free text
  const setSupplierName = (key, name) => {
    const match = suppliers.find((x) => x.name.trim().toLowerCase() === name.trim().toLowerCase());
    setCost(key, { supplier: name, supplierId: match ? match._id : undefined });
  };

  const save = async () => {
    setSaving(true);
    setError("");
    setOk("");
    try {
      const payload = {
        priceGBP: form.priceGBP === "" ? null : Number(form.priceGBP),
        notes: form.notes,
        costs: form.costs.map(omitKey).map((c) => ({
          ...c,
          quotedGBP: c.quotedGBP === "" ? null : c.quotedGBP,
          amountGBP: c.amountGBP === "" ? null : c.amountGBP,
          foreignAmount: c.foreignAmount === "" ? null : c.foreignAmount,
          fxRate: c.fxRate === "" ? null : c.fxRate,
          paidAt: c.paidAt || null,
        })),
        payments: form.payments.map(omitKey),
      };
      const res = await authRequest.put(`/shipments/${shipment._id}/finance`, payload);
      setForm(fromServer(res.data.finance));
      setDirty(false);
      setOk("Saved.");
      onSaved?.(res.data);
    } catch (err) {
      setError(err.response?.data?.message || "Save failed.");
    } finally {
      setSaving(false);
    }
  };

  const headerLine = loading
    ? "Loading…"
    : t.price
      ? `Price ${gbp(t.price)} · ${t.hasCosts ? `margin ${gbp(t.margin)} (${t.marginPct ?? "—"}%)` : "no costs yet"} · ${t.owed ? `owed ${gbp(t.owed)}` : "paid in full"}`
      : "Price, supplier costs, payments received. Internal only.";

  return (
    <div className="bg-white rounded-md shadow-sm">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-start justify-between gap-4 px-4 py-3 text-left border-b border-slate-100"
      >
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">Job money</h3>
          <p className="text-[11px] text-gray-500 mt-1">{headerLine}</p>
        </div>
        <span className="text-xs font-semibold text-[#1A2930]">{open ? "Hide" : "Show"}</span>
      </button>

      {open && !loading ? (
        <div className="px-4 pb-4 pt-3 space-y-5">
          {/* Totals */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            <Stat label="We charge" value={gbp(t.price)} sub={n(form.priceGBP) > 0 ? "job price" : quoteTotal ? "from quote" : "not set"} />
            <Stat label="Costs" value={gbp(t.cost)} sub={`${gbp(t.costPaid)} paid`} />
            <Stat
              label="Margin"
              value={t.hasCosts ? gbp(t.margin) : "—"}
              sub={t.hasCosts ? `${t.marginPct ?? "—"}% of price` : "add costs"}
              tone={!t.hasCosts ? "default" : t.margin < 0 ? "bad" : "good"}
            />
            <Stat label="Received" value={gbp(t.received)} />
            <Stat label="Owed to us" value={gbp(t.owed)} tone={t.owed > 0 ? "warn" : "good"} />
            <Stat
              label="Paid out ahead"
              value={gbp(t.ahead)}
              sub="paid to suppliers, not yet paid by customer"
              tone={t.ahead > 0 ? "warn" : "default"}
            />
          </div>

          {/* Price */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="text-xs font-medium text-gray-700">
              We charge the customer (£)
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.priceGBP}
                placeholder={quoteTotal ? `Quote total ${gbp(quoteTotal)}` : "e.g. 8000"}
                onChange={(e) => set({ priceGBP: e.target.value })}
                className={`${inputCls} mt-1`}
              />
              <span className="block text-[10px] text-gray-500 mt-1">Leave blank to use the quote total.</span>
            </label>
          </div>

          {/* Costs */}
          <section>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <h4 className="text-[11px] font-semibold uppercase tracking-wide text-[#1A2930]">What suppliers charge us</h4>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={addPreset}
                  className="px-2.5 py-1 text-[11px] font-semibold rounded-md border border-[#1A2930]/30 text-[#1A2930] hover:bg-[#1A2930] hover:text-white transition"
                >
                  + Standard {isAir ? "air" : "sea"} lines
                </button>
                <button
                  type="button"
                  onClick={() => set({ costs: [...form.costs, blankCost()] })}
                  className="px-2.5 py-1 text-[11px] font-semibold rounded-md border border-[#1A2930]/30 text-[#1A2930] hover:bg-[#1A2930] hover:text-white transition"
                >
                  + Cost
                </button>
              </div>
            </div>

            {form.costs.length ? (
              <div className="space-y-2">
                {form.costs.map((c) => {
                  const converted =
                    n(c.foreignAmount) > 0 && n(c.fxRate) > 0 ? Math.round((n(c.foreignAmount) / n(c.fxRate)) * 100) / 100 : null;
                  return (
                    <div key={c.key} className="rounded-md border border-slate-200 p-2.5">
                      <div className="grid grid-cols-2 md:grid-cols-12 gap-2">
                        <label className="col-span-2 md:col-span-3">
                          <span className={labelCls}>Type</span>
                          <select value={c.category} onChange={(e) => setCost(c.key, { category: e.target.value })} className={inputCls}>
                            {categories.map((o) => (
                              <option key={o.value} value={o.value}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="col-span-2 md:col-span-3">
                          <span className={labelCls}>Supplier</span>
                          <input
                            value={c.supplier}
                            onChange={(e) => setSupplierName(c.key, e.target.value)}
                            list="elx-suppliers"
                            className={`${inputCls} ${c.supplierId ? "border-emerald-400" : ""}`}
                            placeholder="Pick or type a supplier"
                          />
                        </label>
                        <label className="col-span-2 md:col-span-4">
                          <span className={labelCls}>Description</span>
                          <input value={c.description} onChange={(e) => setCost(c.key, { description: e.target.value })} className={inputCls} />
                        </label>
                        <label className="col-span-2 md:col-span-2">
                          <span className={labelCls}>Invoice ref</span>
                          <input value={c.invoiceRef} onChange={(e) => setCost(c.key, { invoiceRef: e.target.value })} className={inputCls} />
                        </label>

                        <label className="md:col-span-2">
                          <span className={labelCls}>Quoted £</span>
                          <input type="number" min="0" step="0.01" value={c.quotedGBP} onChange={(e) => setCost(c.key, { quotedGBP: e.target.value })} className={inputCls} />
                        </label>
                        <label className="md:col-span-2">
                          <span className={labelCls}>Actual £</span>
                          <input type="number" min="0" step="0.01" value={c.amountGBP} onChange={(e) => setCost(c.key, { amountGBP: e.target.value })} className={inputCls} />
                        </label>
                        <div className="col-span-2 md:col-span-4">
                          <span className={labelCls}>Reference amount (e.g. cedi) and rate per £1</span>
                          <div className="flex gap-1">
                            <input
                              value={c.foreignCurrency}
                              onChange={(e) => setCost(c.key, { foreignCurrency: e.target.value.toUpperCase().slice(0, 3) })}
                              className={`${inputCls} w-16`}
                              placeholder="GHS"
                            />
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={c.foreignAmount}
                              onChange={(e) => setCost(c.key, { foreignAmount: e.target.value })}
                              className={inputCls}
                              placeholder="amount"
                            />
                            <input
                              type="number"
                              min="0"
                              step="0.0001"
                              value={c.fxRate}
                              onChange={(e) => setCost(c.key, { fxRate: e.target.value })}
                              className={`${inputCls} w-24`}
                              placeholder="rate"
                            />
                          </div>
                          {converted !== null ? (
                            <button
                              type="button"
                              onClick={() => setCost(c.key, c.amountGBP === "" ? { amountGBP: String(converted) } : { quotedGBP: String(converted) })}
                              className="mt-1 text-[10px] font-semibold text-[#1A2930] underline"
                            >
                              = {gbp(converted)} · use as {c.amountGBP === "" ? "actual" : "quoted"} £
                            </button>
                          ) : null}
                        </div>
                        <label className="md:col-span-3">
                          <span className={labelCls}>Paid to supplier on</span>
                          <input type="date" value={c.paidAt} onChange={(e) => setCost(c.key, { paidAt: e.target.value })} className={inputCls} />
                        </label>
                        <div className="md:col-span-1 flex items-end justify-end">
                          <button
                            type="button"
                            onClick={() => set({ costs: form.costs.filter((x) => x.key !== c.key) })}
                            className="text-[11px] font-semibold text-red-600 hover:underline py-1.5"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-[11px] text-gray-500">
                No costs yet. Add the pickup, freight, customs and delivery quotes as they come in – margin appears once costs are recorded.
              </p>
            )}
          </section>

          <datalist id="elx-suppliers">
            {suppliers.map((x) => (
              <option key={x._id} value={x.name} />
            ))}
          </datalist>

          {/* Payments */}
          <section>
            <div className="flex items-center justify-between gap-2 mb-2">
              <h4 className="text-[11px] font-semibold uppercase tracking-wide text-[#1A2930]">Payments from the customer</h4>
              <button
                type="button"
                onClick={() => set({ payments: [...form.payments, blankPayment()] })}
                className="px-2.5 py-1 text-[11px] font-semibold rounded-md border border-[#1A2930]/30 text-[#1A2930] hover:bg-[#1A2930] hover:text-white transition"
              >
                + Payment
              </button>
            </div>
            {form.payments.length ? (
              <div className="space-y-2">
                {form.payments.map((p) => (
                  <div key={p.key} className="grid grid-cols-2 md:grid-cols-12 gap-2 rounded-md border border-slate-200 p-2.5">
                    <label className="md:col-span-2">
                      <span className={labelCls}>Amount £</span>
                      <input type="number" min="0" step="0.01" value={p.amountGBP} onChange={(e) => setPayment(p.key, { amountGBP: e.target.value })} className={inputCls} />
                    </label>
                    <label className="md:col-span-3">
                      <span className={labelCls}>Received on</span>
                      <input type="date" value={p.receivedAt} onChange={(e) => setPayment(p.key, { receivedAt: e.target.value })} className={inputCls} />
                    </label>
                    <label className="md:col-span-3">
                      <span className={labelCls}>Method</span>
                      <select value={p.method} onChange={(e) => setPayment(p.key, { method: e.target.value })} className={inputCls}>
                        {Object.entries(METHOD_LABELS).map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="col-span-2 md:col-span-3">
                      <span className={labelCls}>Reference</span>
                      <input value={p.reference} onChange={(e) => setPayment(p.key, { reference: e.target.value })} className={inputCls} />
                    </label>
                    <div className="col-span-2 md:col-span-1 flex items-end justify-end">
                      <button
                        type="button"
                        onClick={() => set({ payments: form.payments.filter((x) => x.key !== p.key) })}
                        className="text-[11px] font-semibold text-red-600 hover:underline py-1.5"
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-gray-500">Nothing received yet. Payment status updates itself from these.</p>
            )}
          </section>

          <label className="block text-xs font-medium text-gray-700">
            Money notes (internal)
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => set({ notes: e.target.value })}
              className={`${inputCls} mt-1`}
              placeholder="e.g. agreed to ship before payment because of graduation deadline"
            />
          </label>

          {error ? <p className="text-xs text-red-600 bg-red-50 border border-red-200 px-3 py-2 rounded-md">{error}</p> : null}

          <div className="flex items-center justify-end gap-3">
            {ok ? <span className="text-xs text-emerald-700">{ok}</span> : dirty ? <span className="text-xs text-amber-700">Unsaved changes</span> : null}
            <button
              type="button"
              onClick={save}
              disabled={saving || !dirty}
              className="px-4 py-2 text-xs font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#FFA500] transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {saving ? "Saving…" : "Save job money"}
            </button>
          </div>
        </div>
      ) : null}
      {open && loading ? <p className="px-4 py-3 text-xs text-gray-500">Loading…</p> : null}
      {!open && error ? <p className="px-4 py-2 text-xs text-red-600">{error}</p> : null}
    </div>
  );
}
