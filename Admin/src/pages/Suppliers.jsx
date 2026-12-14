import { useCallback, useEffect, useState } from "react";
import { authRequest } from "../requestMethods";

// The companies ELX pays: sea booking agents, airfreight companies,
// customs/clearing agents, hauliers.

const SUPPLIER_TYPES = [
  { value: "booking_agent", label: "Booking agent (sea)" },
  { value: "airfreight", label: "Airfreight company" },
  { value: "customs_agent", label: "Customs / clearing agent" },
  { value: "haulier", label: "Haulier" },
  { value: "other", label: "Other" },
];
const TERMS = [
  { value: "before_action", label: "Before they act" },
  { value: "before_bl_release", label: "Before final BL release" },
  { value: "before_goods_release", label: "Before goods release" },
  { value: "none", label: "No reminders" },
];
const DEFAULT_TERM = {
  booking_agent: "before_bl_release",
  airfreight: "before_action",
  customs_agent: "before_goods_release",
  haulier: "before_action",
  other: "none",
};
const typeLabel = (v) => SUPPLIER_TYPES.find((t) => t.value === v)?.label || v;
const termLabel = (v) => TERMS.find((t) => t.value === v)?.label || "—";

const inputCls = "border border-gray-300 rounded px-2 py-1.5 text-xs w-full bg-white";
const blank = {
  name: "",
  type: "airfreight",
  contactName: "",
  email: "",
  phone: "",
  country: "",
  paymentTerm: "before_action",
  cutoffBufferHours: "",
  isDefault: false,
  notes: "",
  active: true,
};

function SupplierForm({ initial, onCancel, onSaved }) {
  const [f, setF] = useState({ ...blank, ...initial, cutoffBufferHours: initial?.cutoffBufferHours ?? "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = (k) => (e) => {
    const v = e.target.type === "checkbox" ? e.target.checked : e.target.value;
    setF((p) => ({ ...p, [k]: v, ...(k === "type" ? { paymentTerm: DEFAULT_TERM[v] } : {}) }));
  };

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const res = initial?._id
        ? await authRequest.put(`/suppliers/${initial._id}`, f)
        : await authRequest.post("/suppliers", f);
      onSaved(res.data);
    } catch (err) {
      setError(err.response?.data?.message || "Couldn't save.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setSaving(true);
    setError("");
    try {
      await authRequest.delete(`/suppliers/${initial._id}`);
      onSaved(null);
    } catch (err) {
      setError(err.response?.data?.message || "Couldn't delete.");
      setConfirmDelete(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <label className="sm:col-span-2">
          <span className="text-[10px] font-semibold uppercase text-gray-500">Name</span>
          <input value={f.name} onChange={set("name")} required className={inputCls} />
        </label>
        <label>
          <span className="text-[10px] font-semibold uppercase text-gray-500">Type</span>
          <select value={f.type} onChange={set("type")} className={inputCls}>
            {SUPPLIER_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="text-[10px] font-semibold uppercase text-gray-500">Contact</span>
          <input value={f.contactName} onChange={set("contactName")} className={inputCls} />
        </label>
        <label>
          <span className="text-[10px] font-semibold uppercase text-gray-500">Email</span>
          <input type="email" value={f.email} onChange={set("email")} className={inputCls} />
        </label>
        <label>
          <span className="text-[10px] font-semibold uppercase text-gray-500">Phone</span>
          <input value={f.phone} onChange={set("phone")} className={inputCls} />
        </label>
        <label>
          <span className="text-[10px] font-semibold uppercase text-gray-500">Pay them</span>
          <select value={f.paymentTerm} onChange={set("paymentTerm")} className={inputCls}>
            {TERMS.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        {f.type === "booking_agent" ? (
          <label>
            <span className="text-[10px] font-semibold uppercase text-gray-500">Customer buffer (hours)</span>
            <input type="number" min="0" max="240" value={f.cutoffBufferHours} onChange={set("cutoffBufferHours")} placeholder="24" className={inputCls} />
          </label>
        ) : null}
        <label>
          <span className="text-[10px] font-semibold uppercase text-gray-500">Country</span>
          <input value={f.country} onChange={set("country")} className={inputCls} />
        </label>
        <label className="sm:col-span-3">
          <span className="text-[10px] font-semibold uppercase text-gray-500">Notes</span>
          <input value={f.notes} onChange={set("notes")} placeholder="e.g. bank details on file, rates agreed Nov 2026" className={inputCls} />
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-4 text-xs text-gray-700">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={f.isDefault} onChange={set("isDefault")} />
            Our usual {typeLabel(f.type).toLowerCase()}
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={f.active} onChange={set("active")} />
            Active
          </label>
        </div>
        <div className="flex gap-2">
          {error ? <span className="text-[11px] text-red-600 self-center">{error}</span> : null}
          {initial?._id ? (
            <button
              type="button"
              onClick={remove}
              onBlur={() => setConfirmDelete(false)}
              disabled={saving}
              className={`px-3 py-1.5 text-xs rounded-md border ${
                confirmDelete ? "border-red-600 bg-red-600 text-white" : "border-red-300 bg-white text-red-700"
              } disabled:opacity-50`}
            >
              {confirmDelete ? "Click again to delete" : "Delete"}
            </button>
          ) : null}
          <button type="button" onClick={onCancel} className="px-3 py-1.5 text-xs rounded-md border border-gray-300 bg-white">
            Cancel
          </button>
          <button type="submit" disabled={saving} className="px-3 py-1.5 text-xs font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#FFA500] disabled:opacity-50">
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </form>
  );
}

export default function Suppliers() {
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(null); // supplier or "new"
  const [importMsg, setImportMsg] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authRequest.get("/suppliers", { params: { all: 1 } });
      setList(Array.isArray(res.data) ? res.data : []);
    } catch (err) {
      setError(err.response?.data?.message || "Couldn't load suppliers.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const runImport = async () => {
    setImportMsg("Looking through Job money…");
    try {
      const res = await authRequest.post("/suppliers/import-from-jobs");
      setImportMsg(`Added ${res.data.created} supplier${res.data.created === 1 ? "" : "s"}, linked ${res.data.linked} cost line${res.data.linked === 1 ? "" : "s"}.`);
      load();
    } catch (err) {
      setImportMsg(err.response?.data?.message || "Import failed.");
    }
  };

  return (
    <div className="bg-[#D9D9D9] rounded-md p-3 sm:p-5 lg:m-[30px] lg:p-[20px] space-y-4">
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[#FFA500]">Suppliers</p>
          <h1 className="text-xl font-semibold text-[#1A2930]">Who we pay</h1>
          <p className="text-xs text-gray-600 mt-0.5">
            Booking agents, airfreight companies, customs agents. "Pay them" decides when an unpaid cost shows on Reminders.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 self-start md:self-auto items-center">
          {importMsg ? <span className="text-[11px] text-gray-600">{importMsg}</span> : null}
          <button type="button" onClick={runImport} className="px-3 py-1.5 text-xs font-semibold rounded-md border border-[#1A2930]/30 text-[#1A2930] bg-white hover:bg-gray-50">
            Import names from Job money
          </button>
          <button type="button" onClick={() => setEditing("new")} className="px-3 py-1.5 text-xs font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#FFA500]">
            + Supplier
          </button>
        </div>
      </div>

      {error ? <p className="text-xs text-red-600 bg-red-50 border border-red-200 px-3 py-2 rounded-md">{error}</p> : null}

      {editing === "new" ? (
        <div className="bg-white rounded-md shadow-sm p-3">
          <SupplierForm
            initial={null}
            onCancel={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              load();
            }}
          />
        </div>
      ) : null}

      {SUPPLIER_TYPES.map((t) => {
        const rows = list.filter((s) => s.type === t.value);
        if (!rows.length) return null;
        return (
          <section key={t.value} className="bg-white rounded-md shadow-sm">
            <h2 className="px-4 pt-3 pb-2 text-xs font-semibold uppercase tracking-[0.18em] text-gray-500 border-b border-slate-100">
              {t.label} <span className="text-[#1A2930]">({rows.length})</span>
            </h2>
            <ul className="divide-y divide-slate-100">
              {rows.map((s) => (
                <li key={s._id} className={`px-4 py-2.5 ${s.active ? "" : "opacity-50"}`}>
                  {editing?._id === s._id ? (
                    <SupplierForm
                      initial={s}
                      onCancel={() => setEditing(null)}
                      onSaved={() => {
                        setEditing(null);
                        load();
                      }}
                    />
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs">
                        <p className="text-sm font-semibold text-[#1A2930]">
                          {s.name}
                          {s.isDefault ? (
                            <span className="ml-2 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[#FFA500]/15 text-[#1A2930] border border-[#FFA500]/40">
                              usual
                            </span>
                          ) : null}
                          {!s.active ? <span className="ml-2 text-[10px] text-gray-500">inactive</span> : null}
                        </p>
                        <p className="text-gray-600">
                          {[s.contactName, s.phone, s.email].filter(Boolean).join(" · ") || "No contact details"}
                        </p>
                        <p className="text-gray-500">
                          Pay: {termLabel(s.paymentTerm)}
                          {s.type === "booking_agent" && s.cutoffBufferHours != null ? ` · customer buffer ${s.cutoffBufferHours}h` : ""}
                        </p>
                      </div>
                      <button type="button" onClick={() => setEditing(s)} className="text-[11px] font-semibold text-[#1A2930] underline">
                        Edit
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      {!loading && !list.length && editing !== "new" ? (
        <div className="bg-white rounded-md shadow-sm px-4 py-8 text-center text-sm text-gray-600">
          No suppliers yet. Add your usual airfreight company, booking agent and Ghana customs agent – or import the names already
          typed into Job money.
        </div>
      ) : null}
    </div>
  );
}
