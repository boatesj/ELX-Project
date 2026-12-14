import { useMemo, useState } from "react";
import { authRequest } from "../requestMethods";
import DocLink from "./DocLink";

// Commercial invoice vs packing list. Customs (e.g. Ghana) assesses duty from
// these two documents, so they must agree before the cargo moves.

const INCOTERMS = ["", "EXW", "FCA", "FAS", "FOB", "CFR", "CIF", "CPT", "CIP", "DAP", "DPU", "DDP"];

const inputCls = "border border-gray-300 rounded px-2 py-1.5 text-xs w-full bg-white";
const labelCls = "block text-[10px] font-semibold uppercase tracking-wide text-gray-500 mb-0.5";

const toDay = (v) => (v ? new Date(v).toISOString().slice(0, 10) : "");
const n = (v) => (v === "" || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
const t = (v) => String(v ?? "").trim();

const blankInvoice = {
  number: "",
  date: "",
  valueAmount: "",
  currency: "GBP",
  incoterm: "",
  incotermPlace: "",
  commodityCode: "",
  description: "",
  originCountry: "United Kingdom",
  exporterEori: "",
  packageCount: "",
  grossWeightKg: "",
  netWeightKg: "",
  dimensions: "",
  documentUrl: "",
};
const blankPacking = {
  number: "",
  date: "",
  invoiceRef: "",
  packageCount: "",
  grossWeightKg: "",
  netWeightKg: "",
  dimensions: "",
  contents: "",
  documentUrl: "",
};

function fromServer(cd) {
  const inv = cd?.invoice || {};
  const pl = cd?.packingList || {};
  const fill = (blank, src) =>
    Object.fromEntries(Object.keys(blank).map((k) => [k, k === "date" ? toDay(src[k]) : (src[k] ?? blank[k])]));
  return { invoice: fill(blankInvoice, inv), packingList: fill(blankPacking, pl) };
}

// Same rules as Backend/utils/customsDocs.js, for live highlighting while typing
function parseDims(raw) {
  const s = t(raw).toLowerCase();
  const nums = (s.match(/\d+(?:\.\d+)?/g) || []).map(Number);
  if (nums.length < 3) return null;
  let d = nums.slice(0, 3);
  if (/mm/.test(s)) d = d.map((x) => x / 10);
  return d.map((x) => Math.round(x * 10) / 10).sort((a, b) => a - b);
}
const closeWeight = (a, b) => Math.abs(a - b) <= Math.max(0.5, Math.max(a, b) * 0.01);
const normRef = (v) => t(v).replace(/\s|#|no\.?/gi, "").toLowerCase();

function liveMismatches(inv, pl) {
  const bad = {};
  if (n(inv.packageCount) !== null && n(pl.packageCount) !== null && n(inv.packageCount) !== n(pl.packageCount)) bad.packageCount = true;
  if (n(inv.grossWeightKg) !== null && n(pl.grossWeightKg) !== null && !closeWeight(n(inv.grossWeightKg), n(pl.grossWeightKg))) bad.grossWeightKg = true;
  if (n(inv.netWeightKg) !== null && n(pl.netWeightKg) !== null && !closeWeight(n(inv.netWeightKg), n(pl.netWeightKg))) bad.netWeightKg = true;
  const a = parseDims(inv.dimensions);
  const b = parseDims(pl.dimensions);
  if (a && b && !a.every((v, i) => Math.abs(v - b[i]) <= 1)) bad.dimensions = true;
  if (t(inv.number) && t(pl.invoiceRef) && normRef(inv.number) !== normRef(pl.invoiceRef)) bad.invoiceRef = true;
  return bad;
}

function summarise(check) {
  if (!check || check.empty) return { tone: "text-gray-500", text: "Not entered yet" };
  if (check.errors && check.accepted) return { tone: "text-amber-700", text: `${check.errors} difference${check.errors === 1 ? "" : "s"} accepted` };
  if (check.errors) return { tone: "text-red-700", text: `${check.errors} problem${check.errors === 1 ? "" : "s"} – invoice and packing list don't match` };
  if (check.warnings) return { tone: "text-amber-700", text: `Documents match · ${check.warnings} thing${check.warnings === 1 ? "" : "s"} still to add` };
  return { tone: "text-emerald-700", text: "Invoice and packing list match" };
}

export default function CustomsDocsPanel({ shipment, onSaved }) {
  const initial = useMemo(() => fromServer(shipment.customsDocs), [shipment.customsDocs]);
  const [form, setForm] = useState(initial);
  const [check, setCheck] = useState(shipment.customsDocsCheck || null);
  const [review, setReview] = useState(shipment.customsDocs?.review || null);
  const [open, setOpen] = useState(Boolean(shipment.customsDocs));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const [acceptNote, setAcceptNote] = useState("");

  const docs = shipment.documents || [];
  const live = liveMismatches(form.invoice, form.packingList);
  const liveCount = Object.keys(live).length;
  const accepted = Boolean(review?.acceptedAt);

  const setInv = (k) => (e) => {
    setForm((f) => ({ ...f, invoice: { ...f.invoice, [k]: e.target.value } }));
    setDirty(true);
    setOk("");
  };
  const setPl = (k) => (e) => {
    setForm((f) => ({ ...f, packingList: { ...f.packingList, [k]: e.target.value } }));
    setDirty(true);
    setOk("");
  };

  const save = async (withAccept = false) => {
    setSaving(true);
    setError("");
    setOk("");
    try {
      const payload = { invoice: form.invoice, packingList: form.packingList };
      if (withAccept) payload.accept = { note: acceptNote };
      const res = await authRequest.put(`/shipments/${shipment._id}/customs-docs`, payload);
      setForm(fromServer(res.data.customsDocs));
      setCheck(res.data.check);
      setReview(res.data.customsDocs?.review || null);
      setDirty(false);
      setAcceptNote("");
      setOk(withAccept ? "Differences accepted." : "Saved.");
      onSaved?.(res.data);
    } catch (err) {
      setError(err.response?.data?.message || "Save failed.");
    } finally {
      setSaving(false);
    }
  };

  const status = dirty
    ? liveCount
      ? { tone: "text-red-700", text: `${liveCount} difference${liveCount === 1 ? "" : "s"} (unsaved)` }
      : { tone: "text-gray-600", text: "Unsaved changes" }
    : summarise(check);

  // Comparison rows: [label, invoiceKey, packingKey, type]
  const rows = [
    ["Document no.", "number", "number", "text"],
    ["Date", "date", "date", "date"],
    ["Invoice no. shown", null, "invoiceRef", "text"],
    ["Packages", "packageCount", "packageCount", "number"],
    ["Gross weight (kg)", "grossWeightKg", "grossWeightKg", "number"],
    ["Net weight (kg)", "netWeightKg", "netWeightKg", "number"],
    ["Dimensions (L x W x H)", "dimensions", "dimensions", "text"],
    ["Contents", null, "contents", "text"],
  ];
  const rowBad = (invKey, plKey) => live[plKey] || live[invKey] || (plKey === "invoiceRef" && live.invoiceRef);

  const docSelect = (value, onChange) => (
    <select value={value} onChange={onChange} className={inputCls}>
      <option value="">— choose an uploaded file —</option>
      {docs.map((d) => (
        <option key={d.fileUrl} value={d.fileUrl}>
          {d.name}
        </option>
      ))}
    </select>
  );

  return (
    <div className="bg-white rounded-md shadow-sm" id="customs-docs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-start justify-between gap-4 px-4 py-3 text-left border-b border-slate-100"
      >
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">Customs documents</h3>
          <p className={`text-[11px] mt-1 font-medium ${status.tone}`}>{status.text}</p>
        </div>
        <span className="text-xs font-semibold text-[#1A2930]">{open ? "Hide" : "Show"}</span>
      </button>

      {open ? (
        <div className="px-4 pb-4 pt-3 space-y-5">
          <p className="text-[11px] text-gray-500">
            Copy the figures from the commercial invoice and the packing list. Customs works out duty from these, so they must
            agree before the cargo is loaded – a mismatch stops the shipment moving to Loaded.
          </p>

          {/* Saved check result */}
          {!dirty && check && check.issues?.length ? (
            <ul className="space-y-1">
              {check.issues.map((i, k) => (
                <li
                  key={k}
                  className={`text-xs rounded-md px-3 py-1.5 border ${
                    i.severity === "error" ? "bg-red-50 border-red-200 text-red-800" : "bg-amber-50 border-amber-200 text-amber-800"
                  }`}
                >
                  <span className="font-semibold">{i.severity === "error" ? "✕ Mismatch" : "! Check"}</span> · {i.message}
                </li>
              ))}
            </ul>
          ) : null}

          {/* Side-by-side comparison */}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] border border-slate-200 rounded-md">
              <thead className="bg-slate-50">
                <tr>
                  <th className="text-left px-3 py-2 text-[10px] font-semibold uppercase tracking-wide text-gray-500 w-[22%]"> </th>
                  <th className="text-left px-3 py-2 text-[10px] font-semibold uppercase tracking-wide text-gray-500">Commercial invoice</th>
                  <th className="text-left px-3 py-2 text-[10px] font-semibold uppercase tracking-wide text-gray-500">Packing list</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(([label, ik, pk, type]) => {
                  const bad = rowBad(ik, pk);
                  return (
                    <tr key={label} className={`border-t border-slate-100 ${bad ? "bg-red-50" : ""}`}>
                      <td className={`px-3 py-1.5 text-xs font-medium ${bad ? "text-red-700" : "text-gray-700"}`}>
                        {bad ? "✕ " : ""}
                        {label}
                      </td>
                      <td className="px-3 py-1.5">
                        {ik ? (
                          <input
                            type={type}
                            min={type === "number" ? "0" : undefined}
                            step={type === "number" ? "any" : undefined}
                            value={form.invoice[ik]}
                            onChange={setInv(ik)}
                            placeholder={ik === "dimensions" ? "e.g. 80 x 60 x 87 cm" : ""}
                            className={`${inputCls} ${bad ? "border-red-400" : ""}`}
                          />
                        ) : (
                          <span className="text-[11px] text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-1.5">
                        <input
                          type={type}
                          min={type === "number" ? "0" : undefined}
                          step={type === "number" ? "any" : undefined}
                          value={form.packingList[pk]}
                          onChange={setPl(pk)}
                          placeholder={
                            pk === "dimensions" ? "e.g. 800 x 600 x 870 mm" : pk === "contents" ? "e.g. 1,000 blank certificates" : ""
                          }
                          className={`${inputCls} ${bad ? "border-red-400" : ""}`}
                        />
                      </td>
                    </tr>
                  );
                })}
                <tr className="border-t border-slate-100">
                  <td className="px-3 py-1.5 text-xs font-medium text-gray-700">File</td>
                  <td className="px-3 py-1.5">
                    {docSelect(form.invoice.documentUrl, setInv("documentUrl"))}
                    {form.invoice.documentUrl ? (
                      <DocLink shipmentId={shipment._id} fileUrl={form.invoice.documentUrl} className="ml-1 text-[10px] text-[#1A2930] underline">
                        Open
                      </DocLink>
                    ) : null}
                  </td>
                  <td className="px-3 py-1.5">
                    {docSelect(form.packingList.documentUrl, setPl("documentUrl"))}
                    {form.packingList.documentUrl ? (
                      <DocLink shipmentId={shipment._id} fileUrl={form.packingList.documentUrl} className="ml-1 text-[10px] text-[#1A2930] underline">
                        Open
                      </DocLink>
                    ) : null}
                  </td>
                </tr>
              </tbody>
            </table>
            {!docs.length ? (
              <p className="text-[10px] text-gray-500 mt-1">Upload the PDFs under Documents below, then pick them here.</p>
            ) : null}
          </div>

          {/* Invoice-only details */}
          <div>
            <h4 className="text-[11px] font-semibold uppercase tracking-wide text-[#1A2930] mb-2">Invoice details customs need</h4>
            <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
              <label className="md:col-span-1">
                <span className={labelCls}>Value of goods</span>
                <input type="number" min="0" step="0.01" value={form.invoice.valueAmount} onChange={setInv("valueAmount")} className={inputCls} />
              </label>
              <label className="md:col-span-1">
                <span className={labelCls}>Currency</span>
                <input value={form.invoice.currency} onChange={setInv("currency")} maxLength={3} className={inputCls} />
              </label>
              <label className="md:col-span-1">
                <span className={labelCls}>Incoterm</span>
                <select value={form.invoice.incoterm} onChange={setInv("incoterm")} className={inputCls}>
                  {INCOTERMS.map((i) => (
                    <option key={i} value={i}>
                      {i || "—"}
                    </option>
                  ))}
                </select>
              </label>
              <label className="md:col-span-1">
                <span className={labelCls}>Incoterm place</span>
                <input value={form.invoice.incotermPlace} onChange={setInv("incotermPlace")} placeholder="e.g. Kumasi" className={inputCls} />
              </label>
              <label className="col-span-2 md:col-span-2">
                <span className={labelCls}>Commodity code</span>
                <input value={form.invoice.commodityCode} onChange={setInv("commodityCode")} placeholder="e.g. 4907 00 90 00" className={inputCls} />
              </label>
              <label className="col-span-2 md:col-span-3">
                <span className={labelCls}>Description of goods</span>
                <input value={form.invoice.description} onChange={setInv("description")} className={inputCls} />
              </label>
              <label className="md:col-span-1">
                <span className={labelCls}>Country of origin</span>
                <input value={form.invoice.originCountry} onChange={setInv("originCountry")} className={inputCls} />
              </label>
              <label className="md:col-span-2">
                <span className={labelCls}>Exporter EORI</span>
                <input value={form.invoice.exporterEori} onChange={setInv("exporterEori")} placeholder="GB123456789000" className={inputCls} />
              </label>
            </div>
          </div>

          {/* Accepting differences */}
          {accepted ? (
            <div className="text-xs rounded-md px-3 py-2 border bg-amber-50 border-amber-200 text-amber-900">
              <span className="font-semibold">Differences accepted</span>
              {review.acceptedAt ? ` on ${new Date(review.acceptedAt).toLocaleDateString("en-GB")}` : ""}: {review.note}
              <span className="block text-[10px] text-amber-700 mt-0.5">Editing the figures cancels this.</span>
            </div>
          ) : !dirty && check?.errors ? (
            <div className="rounded-md border border-slate-200 p-3 space-y-2">
              <p className="text-xs text-gray-700">
                Best fix: ask the producer for corrected documents and update the figures. If the difference is genuinely fine,
                record why and accept it – the shipment can then move on.
              </p>
              <textarea
                rows={2}
                value={acceptNote}
                onChange={(e) => setAcceptNote(e.target.value)}
                placeholder="e.g. Producer confirmed 14 boxes by email on 10 Dec; packing list was an old draft"
                className={inputCls}
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={saving || !acceptNote.trim()}
                  onClick={() => save(true)}
                  className="px-3 py-1.5 text-xs font-semibold rounded-md border border-amber-600 text-amber-800 hover:bg-amber-50 disabled:opacity-50"
                >
                  Accept differences
                </button>
              </div>
            </div>
          ) : null}

          {error ? <p className="text-xs text-red-600 bg-red-50 border border-red-200 px-3 py-2 rounded-md">{error}</p> : null}

          <div className="flex items-center justify-end gap-3">
            {ok ? <span className="text-xs text-emerald-700">{ok}</span> : null}
            <button
              type="button"
              onClick={() => save(false)}
              disabled={saving || !dirty}
              className="px-4 py-2 text-xs font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#FFA500] transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {saving ? "Saving…" : "Save documents"}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
