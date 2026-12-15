import { useState } from "react";
import { authRequest } from "../requestMethods";

// After a container is booked: the same steps every time, in order.
// Each tick records who and when; anything stuck shows in Reminders.
// Mirrors Backend/utils/containerChecklist.js.

const STEPS = [
  { key: "release_ok", label: "Booking number works at the depot", hint: "Depot has released the empty box against the booking number." },
  { key: "haulage_on_site", label: "Haulier on site on time", hint: "Only when we arranged the haulage.", haulageOnly: true },
  { key: "container_seal", label: "Container and seal numbers received", hint: "From the customer once the box is loaded and sealed.", values: ["containerNo", "sealNo"] },
  { key: "ucr_sent", label: "UCR sent to the booking agent", hint: "Prepare the UCR and send it to the agent before the cut-off.", values: ["ucr"] },
  { key: "draft_bl_received", label: "Draft B/L received from the agent", hint: "Check it against the shipper's details." },
  { key: "draft_bl_shipper_ok", label: "Shipper approved the draft B/L" },
  { key: "draft_bl_agent_ok", label: "Approval confirmed to the agent" },
  { key: "final_bl_received", label: "Final B/L received", values: ["blNumber"] },
  { key: "bl_released", label: "Final B/L sent to the shipper", hint: "Held until the job is paid, unless you choose to release it early." },
];

const VALUE_LABELS = { containerNo: "Container no.", sealNo: "Seal no.", ucr: "UCR", blNumber: "B/L no." };
const PLACEHOLDERS = { containerNo: "MSCU1234567", sealNo: "Seal number", ucr: "e.g. 6GB123456789000-ELX123", blNumber: "Final B/L number" };

const inputCls = "border border-gray-300 rounded px-2 py-1 text-xs bg-white w-full";

function when(value) {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function valuesFrom(shipment) {
  return {
    containerNo: shipment?.cargo?.container?.containerNo || "",
    sealNo: shipment?.cargo?.container?.sealNo || "",
    ucr: shipment?.ops?.ucr || "",
    blNumber: shipment?.ops?.blNumber || "",
  };
}

export default function ContainerChecklistPanel({ shipment, onSaved }) {
  const [ops, setOps] = useState(shipment?.ops || {});
  const [values, setValues] = useState(() => valuesFrom(shipment));
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [release, setRelease] = useState(null); // { outstandingGBP, reason }
  const [query, setQuery] = useState("");
  const [answers, setAnswers] = useState({});
  const [open, setOpen] = useState(true);

  const steps = STEPS.filter((s) => !s.haulageOnly || ops.boxOnly === false);
  const done = new Map((ops.checklist || []).filter((c) => c.doneAt).map((c) => [c.key, c]));
  const nextKey = steps.find((s) => !done.has(s.key))?.key;
  const openQueries = (ops.agentQueries || []).filter((q) => !q.answeredAt);

  const send = async (body, busyKey) => {
    setBusy(busyKey);
    setError("");
    try {
      const res = await authRequest.patch(`/shipments/${shipment._id}/checklist`, body);
      setOps(res.data.ops || {});
      setValues({
        containerNo: res.data.container?.containerNo || "",
        sealNo: res.data.container?.sealNo || "",
        ucr: res.data.ops?.ucr || "",
        blNumber: res.data.ops?.blNumber || "",
      });
      onSaved?.(res.data);
      return true;
    } catch (err) {
      const data = err.response?.data;
      if (data?.code === "BALANCE_OUTSTANDING") {
        setRelease({ outstandingGBP: data.outstandingGBP, reason: "" });
      } else {
        setError(data?.message || "Couldn't save.");
      }
      return false;
    } finally {
      setBusy("");
    }
  };

  const tick = (step, isDone) => {
    const body = { step: step.key, done: isDone };
    if (isDone && step.values) body.values = Object.fromEntries(step.values.map((k) => [k, values[k]]));
    return send(body, step.key);
  };

  const saveValues = (step) =>
    send({ step: step.key, done: done.has(step.key), values: Object.fromEntries(step.values.map((k) => [k, values[k]])) }, `v-${step.key}`);

  return (
    <div className="bg-white rounded-md shadow-sm" data-testid="container-checklist">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-start justify-between gap-4 px-4 py-3 text-left border-b border-slate-100"
      >
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">After booking: checklist</h3>
          <p className="text-[11px] text-gray-500 mt-1">
            {done.size} of {steps.length} done
            {openQueries.length ? ` · ${openQueries.length} agent ${openQueries.length === 1 ? "query" : "queries"} open` : ""}
            {nextKey ? ` · next: ${STEPS.find((s) => s.key === nextKey)?.label}` : " · all done"}
          </p>
        </div>
        <span className="text-xs text-gray-400">{open ? "Hide" : "Show"}</span>
      </button>

      {open ? (
        <div className="px-4 py-3 space-y-3">
          {error ? <p className="text-[11px] text-red-600">{error}</p> : null}

          <ol className="space-y-2">
            {steps.map((step, i) => {
              const d = done.get(step.key);
              const isNext = step.key === nextKey;
              return (
                <li
                  key={step.key}
                  className={`rounded-md border px-3 py-2 ${
                    d ? "border-emerald-200 bg-emerald-50/50" : isNext ? "border-[#FFA500] bg-amber-50/40" : "border-slate-200"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={!!d}
                      disabled={busy === step.key}
                      onChange={(e) => tick(step, e.target.checked)}
                      aria-label={step.label}
                      className="mt-0.5 h-4 w-4 accent-[#1A2930]"
                    />
                    <div className="flex-1 min-w-0">
                      <p className={`text-xs font-semibold ${d ? "text-gray-500" : "text-[#1A2930]"}`}>
                        {i + 1}. {step.label}
                      </p>
                      {d ? (
                        <p className="text-[11px] text-emerald-700">
                          Done {when(d.doneAt)}
                          {d.by ? ` by ${d.by}` : ""}
                          {d.note ? ` – ${d.note}` : ""}
                        </p>
                      ) : step.hint ? (
                        <p className="text-[11px] text-gray-500">{step.hint}</p>
                      ) : null}

                      {step.values ? (
                        <div className="mt-1.5 flex flex-wrap items-end gap-2">
                          {step.values.map((k) => (
                            <label key={k} className="text-[10px] text-gray-500 w-44">
                              {VALUE_LABELS[k]}
                              <input
                                className={inputCls}
                                value={values[k]}
                                placeholder={PLACEHOLDERS[k]}
                                onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}
                              />
                            </label>
                          ))}
                          {d ? (
                            <button
                              type="button"
                              onClick={() => saveValues(step)}
                              disabled={busy === `v-${step.key}`}
                              className="px-2.5 py-1 text-[11px] rounded border border-gray-300 hover:bg-gray-50"
                            >
                              Save
                            </button>
                          ) : null}
                        </div>
                      ) : null}

                      {step.key === "bl_released" && release && !d ? (
                        <div className="mt-2 rounded border border-amber-300 bg-amber-50 p-2 space-y-1.5">
                          <p className="text-[11px] text-amber-800 font-semibold">
                            £{Number(release.outstandingGBP).toLocaleString("en-GB")} is still owed on this job.
                          </p>
                          <input
                            className={inputCls}
                            value={release.reason}
                            placeholder="Why release it now? e.g. account customer, pays monthly"
                            onChange={(e) => setRelease((r) => ({ ...r, reason: e.target.value }))}
                          />
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={!release.reason.trim() || busy === step.key}
                              onClick={async () => {
                                if (await send({ step: step.key, done: true, releaseReason: release.reason }, step.key)) setRelease(null);
                              }}
                              className="px-2.5 py-1 text-[11px] rounded bg-amber-600 text-white disabled:opacity-50"
                            >
                              Release anyway
                            </button>
                            <button type="button" onClick={() => setRelease(null)} className="px-2.5 py-1 text-[11px] rounded border border-gray-300">
                              Hold it
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>

          <div className="rounded-md border border-slate-200 px-3 py-2">
            <p className="text-xs font-semibold text-[#1A2930]">Booking agent queries</p>
            <p className="text-[11px] text-gray-500">Log each question from the agent. Open ones show in Reminders until answered.</p>
            <ul className="mt-2 space-y-1.5">
              {(ops.agentQueries || []).map((q) => (
                <li key={q._id} className="text-[11px]">
                  <div className="flex items-start justify-between gap-2">
                    <span className={q.answeredAt ? "text-gray-500 line-through" : "text-[#1A2930]"}>
                      {q.text} <span className="text-gray-400">({when(q.raisedAt)})</span>
                    </span>
                    {q.answeredAt ? (
                      <button type="button" className="text-gray-500 underline shrink-0" onClick={() => send({ reopenQuery: q._id }, `q-${q._id}`)}>
                        Reopen
                      </button>
                    ) : null}
                  </div>
                  {q.answeredAt ? (
                    <p className="text-emerald-700">
                      Answered {when(q.answeredAt)}
                      {q.by ? ` by ${q.by}` : ""}
                      {q.answer ? ` – ${q.answer}` : ""}
                    </p>
                  ) : (
                    <div className="mt-1 flex gap-2">
                      <input
                        className={inputCls}
                        placeholder="What did you tell them? (optional)"
                        value={answers[q._id] || ""}
                        onChange={(e) => setAnswers((a) => ({ ...a, [q._id]: e.target.value }))}
                      />
                      <button
                        type="button"
                        disabled={busy === `q-${q._id}`}
                        onClick={() => send({ answerQuery: { id: q._id, answer: answers[q._id] || "" } }, `q-${q._id}`)}
                        className="px-2.5 py-1 text-[11px] rounded bg-[#1A2930] text-white shrink-0"
                      >
                        Answered
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <form
              className="mt-2 flex gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (query.trim() && (await send({ addQuery: query }, "add-query"))) setQuery("");
              }}
            >
              <input className={inputCls} placeholder="New query from the agent" value={query} onChange={(e) => setQuery(e.target.value)} />
              <button
                type="submit"
                disabled={!query.trim() || busy === "add-query"}
                className="px-2.5 py-1 text-[11px] rounded border border-gray-300 hover:bg-gray-50 disabled:opacity-50 shrink-0"
              >
                Add
              </button>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
