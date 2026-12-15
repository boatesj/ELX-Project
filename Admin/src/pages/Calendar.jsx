import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import PageShell from "../components/PageShell";
import { authRequest } from "../requestMethods";
import CarrierSchedulesBar from "../components/CarrierSchedulesBar";

// ---------------- Carrier sailing details ----------------

const CUTOFF_NAMES = {
  DCO: "Documentation cut-off",
  VCO: "VGM cut-off",
  FCO: "FCL delivery cut-off",
  PCO: "Port cut-off",
  ECP: "Empty pick-up from",
  EFC: "Earliest full delivery",
  CUA: "Customs acceptance",
};
const dt = (v) =>
  v
    ? new Date(v).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" })
    : "–";

function SailingDetails({ s }) {
  return (
    <div className="space-y-1">
      <p>
        <span className="text-gray-500">Vessel: </span>
        {s.vessel}
        {s.voyage ? ` · voyage ${s.voyage}` : ""}
        {s.service ? ` · ${s.service}` : ""}
      </p>
      <p>
        <span className="text-gray-500">ETD: </span>
        {dt(s.departure)} <span className="text-gray-500">· ETA: </span>
        {dt(s.arrival)}
        {s.transitDays ? ` (${s.transitDays} days)` : ""}
      </p>
      <p>
        <span className="text-gray-500">Routing: </span>
        {s.transhipPorts?.length ? `via ${s.transhipPorts.join(", ")}` : "direct"}
      </p>
      {s.cutOffs?.length ? (
        <ul className="text-[12px] text-gray-300">
          {s.cutOffs.map((c) => (
            <li key={`${c.code}-${c.at}`}>
              {CUTOFF_NAMES[c.code] || c.code}: {dt(c.at)}
            </li>
          ))}
        </ul>
      ) : null}
      {s.changes?.length ? (
        <div className="text-[12px]">
          <span className="text-amber-300 font-semibold">Changes: </span>
          {s.changes
            .map((c) =>
              c.field === "removed"
                ? `dropped (${dt(c.at)})`
                : c.field === "back"
                  ? `back on schedule (${dt(c.at)})`
                  : `${c.field === "departure" ? "ETD" : "ETA"} ${dt(c.from)} → ${dt(c.to)}`,
            )
            .join("; ")}
        </div>
      ) : null}
      <p>
        <span className="text-gray-500">Our bookings: </span>
        {s.bookings?.length ? (
          s.bookings.map((b, i) => (
            <span key={b.id}>
              {i ? ", " : ""}
              <Link className="underline" to={`/shipments/${b.id}`}>
                {b.referenceNo}
              </Link>
            </span>
          ))
        ) : (
          <span className="text-gray-500">none on this vessel</span>
        )}
      </p>
      {s.status === "removed" ? <p className="text-red-300 font-semibold">No longer on the carrier’s schedule.</p> : null}
    </div>
  );
}

// ---------------- Categories & filters ----------------

const CATEGORIES = {
  sailing: { label: "Carrier sailings", chip: "bg-teal-500/15 text-teal-100 border-teal-400/30", dot: "bg-teal-400" },
  milestone: { label: "Shipment dates", chip: "bg-sky-500/15 text-sky-200 border-sky-400/30", dot: "bg-sky-400" },
  deadline: { label: "Agent cut-offs", chip: "bg-amber-500/15 text-amber-100 border-amber-400/40", dot: "bg-amber-400" },
  customer_due: { label: "Customer due dates", chip: "bg-violet-500/15 text-violet-100 border-violet-400/30", dot: "bg-violet-400" },
  event: { label: "My events", chip: "bg-[#FFA500]/15 text-orange-100 border-[#FFA500]/40", dot: "bg-[#FFA500]" },
  holiday: { label: "Holidays", chip: "bg-white/5 text-gray-400 border-white/10", dot: "bg-gray-500" },
};

const DEFAULT_FILTERS = {
  sailing: true,
  milestone: true,
  deadline: true,
  customer_due: true,
  event: true,
  holidayGB: false,
  holidayGH: false,
};
const FILTER_KEY = "elx_calendar_filters";

function readFilters() {
  try {
    const saved = JSON.parse(localStorage.getItem(FILTER_KEY) || "null");
    return saved ? { ...DEFAULT_FILTERS, ...saved } : DEFAULT_FILTERS;
  } catch {
    return DEFAULT_FILTERS;
  }
}

// ---------------- Date helpers (local dates, Monday-first weeks) ----------------

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = (s) => {
  const [y, m, d] = String(s).split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
};
const startOfMonth = (d) => new Date(d.getFullYear(), d.getMonth(), 1);
const addMonths = (d, n) => new Date(d.getFullYear(), d.getMonth() + n, 1);
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

function monthGrid(month) {
  const first = startOfMonth(month);
  const offset = (first.getDay() + 6) % 7; // Monday = 0
  const start = addDays(first, -offset);
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

const fmtDayLong = (s) =>
  parseYmd(s).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const fmtMonth = (d) => d.toLocaleDateString("en-GB", { month: "long", year: "numeric" });

// ---------------- Small UI pieces ----------------

const Btn = ({ variant = "ghost", className = "", ...props }) => (
  <button
    type="button"
    {...props}
    className={`rounded-xl px-3.5 py-2 text-[13px] font-semibold transition disabled:opacity-50 disabled:cursor-not-allowed ${
      variant === "primary"
        ? "bg-[#FFA500] text-[#0B1118] hover:brightness-110"
        : variant === "danger"
          ? "bg-red-500/15 text-red-200 border border-red-400/30 hover:bg-red-500/25"
          : "bg-white/5 text-gray-100 border border-white/10 hover:bg-white/10"
    } ${className}`}
  />
);

function ItemChip({ item, onOpen, compact = false }) {
  const cat = CATEGORIES[item.category] || CATEGORIES.event;
  const state = item.overdue
    ? "bg-red-500/20 text-red-100 border-red-400/50"
    : item.done
      ? "bg-emerald-500/10 text-emerald-200/70 border-emerald-400/20 line-through"
      : cat.chip;
  // "VGM cut-off – ELX-FCL-261207-0001" -> what = "VGM cut-off", ref = "FCL-261207-0001"
  const [whatRaw, refRaw] = String(item.title || "").split(" – ");
  const what = String(whatRaw || "").replace(/^Customer: /, "");
  const ref = refRaw ? refRaw.replace(/^ELX-/, "") : "";
  const mark = item.overdue ? "⚠ " : item.done ? "✓ " : "";

  if (compact) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onOpen(item);
        }}
        title={item.title}
        className={`w-full text-left rounded-md border px-1.5 py-0.5 text-[10px] leading-tight ${state} hover:brightness-125`}
      >
        <span className="block truncate font-semibold">
          {mark}
          {item.category === "customer_due" ? "◆ " : ""}
          {what}
        </span>
        {ref || item.time ? (
          <span className="block truncate opacity-70">
            {item.time}
            {item.time && ref ? " · " : ""}
            {ref}
          </span>
        ) : null}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      title={item.title}
      className={`w-full text-left rounded-md border px-1.5 py-1 text-[11px] truncate ${state} hover:brightness-125`}
    >
      {item.time ? <span className="opacity-70 mr-1">{item.time}</span> : null}
      {mark}
      {item.title}
    </button>
  );
}

function Modal({ title, onClose, children, footer }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-black/60" onClick={onClose} aria-hidden />
      <div className="relative w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl bg-[#0F1720] border border-white/10 shadow-2xl">
        <div className="p-5 border-b border-white/5 flex items-start justify-between gap-4">
          <h3 className="text-white font-semibold text-[15px]">{title}</h3>
          <button type="button" onClick={onClose} className="text-gray-400 hover:text-white text-lg leading-none" aria-label="Close">
            ×
          </button>
        </div>
        <div className="p-5 space-y-3 text-[13px] text-gray-200">{children}</div>
        {footer ? <div className="p-5 border-t border-white/5 flex flex-wrap justify-end gap-2">{footer}</div> : null}
      </div>
    </div>
  );
}

const inputCls =
  "w-full rounded-xl bg-[#0B1118] border border-white/10 px-3 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-[#FFA500]/40";

// ---------------- Page ----------------

export default function Calendar() {
  const todayStr = ymd(new Date());
  const [view, setView] = useState("month"); // month | agenda
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [selectedDay, setSelectedDay] = useState(todayStr);
  const [filters, setFilters] = useState(readFilters);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [openItem, setOpenItem] = useState(null);
  const [editing, setEditing] = useState(null); // { id?, title, date, time, meta }
  const [saving, setSaving] = useState(false);

  const grid = useMemo(() => monthGrid(month), [month]);
  const range = useMemo(() => ({ from: ymd(grid[0]), to: ymd(grid[grid.length - 1]) }), [grid]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const hol = [filters.holidayGB && "GB", filters.holidayGH && "GH"].filter(Boolean).join(",");
      const res = await authRequest.get(
        `/admin/calendar/feed?from=${range.from}&to=${range.to}${hol ? `&holidays=${hol}` : ""}`,
      );
      setItems(Array.isArray(res.data?.items) ? res.data.items : []);
    } catch (err) {
      setError(err.response?.data?.message || "Could not load the calendar.");
    } finally {
      setLoading(false);
    }
  }, [range.from, range.to, filters.holidayGB, filters.holidayGH]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    try {
      localStorage.setItem(FILTER_KEY, JSON.stringify(filters));
    } catch {
      /* storage unavailable – filters just won't be remembered */
    }
  }, [filters]);

  const visibleItems = useMemo(
    () =>
      items.filter((i) =>
        i.category === "holiday" ? true : filters[i.category] !== false,
      ),
    [items, filters],
  );

  const byDay = useMemo(() => {
    const map = new Map();
    for (const i of visibleItems) {
      if (!map.has(i.date)) map.set(i.date, []);
      map.get(i.date).push(i);
    }
    return map;
  }, [visibleItems]);

  const overdue = useMemo(() => visibleItems.filter((i) => i.overdue), [visibleItems]);

  const monthKey = `${month.getFullYear()}-${pad(month.getMonth() + 1)}`;
  const agendaDays = useMemo(
    () => [...byDay.keys()].filter((d) => d.startsWith(monthKey)).sort(),
    [byDay, monthKey],
  );

  const goToDate = (dateStr) => {
    setMonth(startOfMonth(parseYmd(dateStr)));
    setSelectedDay(dateStr);
  };

  // ----- manual events -----
  const openNew = (dateStr) =>
    setEditing({ title: "", date: dateStr || selectedDay || todayStr, time: "", meta: "" });

  const saveEvent = async () => {
    if (!editing.title.trim() || !editing.date) {
      setError("Title and date are required.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const body = {
        title: editing.title.trim(),
        date: editing.date,
        time: editing.time || "",
        meta: editing.meta || "",
        kind: "event",
        source: "manual",
      };
      if (editing.id) await authRequest.put(`/admin/calendar/events/${editing.id}`, body);
      else await authRequest.post("/admin/calendar/events", body);
      const savedDate = editing.date;
      setEditing(null);
      setOpenItem(null);
      // Jump to the event's date so it's always in view after saving
      goToDate(savedDate);
      setNotice(`${editing.id ? "Event updated" : "Event added"} for ${fmtDayLong(savedDate)}.`);
      if (startOfMonth(parseYmd(savedDate)).getTime() === month.getTime()) await load();
    } catch (err) {
      setError(err.response?.data?.message || "Could not save the event.");
    } finally {
      setSaving(false);
    }
  };

  const deleteEvent = async (item) => {
    if (!window.confirm(`Delete “${item.title}”?`)) return;
    try {
      await authRequest.delete(`/admin/calendar/events/${item.id}`);
      setOpenItem(null);
      setNotice("Event deleted.");
      await load();
    } catch (err) {
      setError(err.response?.data?.message || "Could not delete the event.");
    }
  };

  const toggle = (key) => setFilters((f) => ({ ...f, [key]: !f[key] }));
  const filterBtn = (key, label, dot) => (
    <button
      key={key}
      type="button"
      onClick={() => toggle(key)}
      aria-pressed={Boolean(filters[key])}
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold transition ${
        filters[key] ? "border-white/25 bg-white/10 text-white" : "border-white/10 text-gray-500 hover:text-gray-300"
      }`}
    >
      <span className={`h-2 w-2 rounded-full ${filters[key] ? dot : "bg-gray-600"}`} />
      {label}
    </button>
  );

  const selectedItems = byDay.get(selectedDay) || [];

  return (
    <div className="min-h-[calc(100dvh-64px)] bg-[#0B1118]">
      <PageShell
        title="Calendar"
        subtitle="Sailings, flights, ETAs, agent cut-offs and customer due dates – read live from your shipments."
        right={
          <div className="flex gap-2">
            <Btn variant={view === "month" ? "primary" : "ghost"} onClick={() => setView("month")}>
              Month
            </Btn>
            <Btn variant={view === "agenda" ? "primary" : "ghost"} onClick={() => setView("agenda")}>
              Agenda
            </Btn>
            <Btn variant="primary" onClick={() => openNew()}>
              + New event
            </Btn>
          </div>
        }
      >
        {/* Toolbar */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Btn onClick={() => setMonth((m) => addMonths(m, -1))} aria-label="Previous month">
              ◀
            </Btn>
            <Btn onClick={() => goToDate(todayStr)}>Today</Btn>
            <Btn onClick={() => setMonth((m) => addMonths(m, 1))} aria-label="Next month">
              ▶
            </Btn>
            <h2 className="ml-2 text-white font-semibold text-[16px]">{fmtMonth(month)}</h2>
            {loading ? <span className="text-[11px] text-gray-500">Loading…</span> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {["sailing", "milestone", "deadline", "customer_due", "event"].map((k) =>
              filterBtn(k, CATEGORIES[k].label, CATEGORIES[k].dot),
            )}
            {filterBtn("holidayGB", "UK holidays", "bg-gray-400")}
            {filterBtn("holidayGH", "Ghana holidays", "bg-gray-400")}
          </div>
        </div>

        <CarrierSchedulesBar onRefreshed={load} />

        {error ? (
          <div className="mb-3 rounded-xl border border-red-400/30 bg-red-500/10 px-3 py-2 text-[12px] text-red-100">{error}</div>
        ) : null}
        {notice ? (
          <div className="mb-3 flex items-center justify-between rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-[12px] text-emerald-100">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice("")} className="text-emerald-200/70 hover:text-white">
              ×
            </button>
          </div>
        ) : null}

        {/* Needs attention */}
        {overdue.length ? (
          <div className="mb-4 rounded-2xl border border-red-400/40 bg-red-500/10 p-3">
            <p className="text-[12px] font-semibold text-red-100 mb-2">
              ⚠ {overdue.length} overdue {overdue.length === 1 ? "item" : "items"} in this view
            </p>
            <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
              {overdue.map((i) => (
                <ItemChip key={i.id} item={i} onOpen={setOpenItem} />
              ))}
            </div>
          </div>
        ) : null}

        {view === "month" ? (
          <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-4">
            {/* Month grid */}
            <div className="rounded-2xl bg-[#0F1720] border border-white/5 overflow-hidden">
              <div className="grid grid-cols-7 border-b border-white/5 text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
                  <div key={d} className="px-2 py-2">
                    {d}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7">
                {grid.map((d) => {
                  const key = ymd(d);
                  const inMonth = d.getMonth() === month.getMonth();
                  const dayItems = byDay.get(key) || [];
                  const isToday = key === todayStr;
                  const isSel = key === selectedDay;
                  const hasOverdue = dayItems.some((i) => i.overdue);
                  return (
                    <div
                      key={key}
                      onClick={() => setSelectedDay(key)}
                      onDoubleClick={() => openNew(key)}
                      className={`min-h-[116px] border-b border-r border-white/5 p-1.5 cursor-pointer transition ${
                        inMonth ? "" : "opacity-40"
                      } ${isSel ? "bg-white/[0.06] ring-1 ring-inset ring-[#FFA500]/60" : "hover:bg-white/[0.03]"}`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span
                          className={`text-[11px] font-semibold ${
                            isToday ? "rounded-full bg-[#FFA500] text-[#0B1118] px-1.5" : "text-gray-400"
                          }`}
                        >
                          {d.getDate()}
                        </span>
                        {hasOverdue ? <span className="h-1.5 w-1.5 rounded-full bg-red-400" /> : null}
                      </div>
                      <div className="space-y-0.5">
                        {dayItems.slice(0, 3).map((i) => (
                          <ItemChip key={i.id} item={i} onOpen={setOpenItem} compact />
                        ))}
                        {dayItems.length > 3 ? (
                          <p className="text-[10px] text-gray-400 pl-1">+{dayItems.length - 3} more</p>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Selected day */}
            <div className="rounded-2xl bg-[#0F1720] border border-white/5 p-4 h-fit">
              <div className="flex items-start justify-between gap-2 mb-3">
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-gray-500">Selected day</p>
                  <p className="text-white font-semibold text-[14px]">{fmtDayLong(selectedDay)}</p>
                </div>
                <Btn onClick={() => openNew(selectedDay)} className="!px-2.5 !py-1.5 text-[12px]">
                  + Add
                </Btn>
              </div>
              {selectedItems.length ? (
                <div className="space-y-1.5">
                  {selectedItems.map((i) => (
                    <ItemChip key={i.id} item={i} onOpen={setOpenItem} />
                  ))}
                </div>
              ) : (
                <p className="text-[12px] text-gray-500">Nothing scheduled. Double-click a day to add an event.</p>
              )}
            </div>
          </div>
        ) : (
          /* Agenda for the month */
          <div className="rounded-2xl bg-[#0F1720] border border-white/5 p-4 space-y-4">
            {agendaDays.length ? (
              agendaDays.map((day) => (
                <div key={day} className={day < todayStr ? "opacity-60" : ""}>
                  <p className={`text-[12px] font-semibold mb-1.5 ${day === todayStr ? "text-[#FFA500]" : "text-gray-300"}`}>
                    {fmtDayLong(day)}
                    {day === todayStr ? " · Today" : ""}
                  </p>
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {byDay.get(day).map((i) => (
                      <ItemChip key={i.id} item={i} onOpen={setOpenItem} />
                    ))}
                  </div>
                </div>
              ))
            ) : (
              <p className="text-[12px] text-gray-500">Nothing in {fmtMonth(month)} with the current filters.</p>
            )}
          </div>
        )}

        {/* Legend */}
        <p className="mt-3 text-[11px] text-gray-500">
          <span className="text-violet-300">◆</span> = something we need from the customer. Agent cut-offs turn{" "}
          <span className="text-red-300">red</span> when overdue and{" "}
          <span className="text-emerald-300">green</span> once ticked off in the shipment’s deadlines panel. Customer due dates are
          set ahead of the agent’s cut-off.
        </p>

        {/* Item details */}
        {openItem && !editing ? (
          <Modal
            title={openItem.title}
            onClose={() => setOpenItem(null)}
            footer={
              <>
                {openItem.shipmentId && openItem.source === "shipment" ? (
                  <Link
                    to={`/shipments/${openItem.shipmentId}`}
                    className="rounded-xl px-3.5 py-2 text-[13px] font-semibold bg-[#FFA500] text-[#0B1118] hover:brightness-110"
                  >
                    Open shipment
                  </Link>
                ) : null}
                {openItem.editable ? (
                  <>
                    <Btn variant="danger" onClick={() => deleteEvent(openItem)}>
                      Delete
                    </Btn>
                    <Btn
                      onClick={() =>
                        setEditing({
                          id: openItem.id,
                          title: openItem.title,
                          date: openItem.date,
                          time: openItem.time || "",
                          meta: openItem.meta || "",
                        })
                      }
                    >
                      Edit
                    </Btn>
                  </>
                ) : null}
                <Btn onClick={() => setOpenItem(null)}>Close</Btn>
              </>
            }
          >
            <p>
              <span className="text-gray-500">When: </span>
              {fmtDayLong(openItem.date)}
              {openItem.time ? `, ${openItem.time}` : " (all day)"}
            </p>
            <p>
              <span className="text-gray-500">Type: </span>
              {(CATEGORIES[openItem.category] || CATEGORIES.event).label}
              {openItem.overdue ? <span className="ml-2 text-red-300 font-semibold">Overdue</span> : null}
              {openItem.done ? <span className="ml-2 text-emerald-300 font-semibold">Done</span> : null}
            </p>
            {openItem.customer ? (
              <p>
                <span className="text-gray-500">Customer: </span>
                {openItem.customer}
              </p>
            ) : null}
            {openItem.route ? (
              <p>
                <span className="text-gray-500">Route: </span>
                {openItem.route}
                {openItem.sailing ? "" : ` (${openItem.mode === "air" ? "air" : "sea"})`}
              </p>
            ) : null}
            {openItem.sailing ? <SailingDetails s={openItem.sailing} /> : null}
            {openItem.location ? (
              <p>
                <span className="text-gray-500">Location: </span>
                {openItem.location}
              </p>
            ) : null}
            {openItem.meta ? <p className="whitespace-pre-wrap text-gray-300">{openItem.meta}</p> : null}
            {openItem.category === "deadline" || openItem.category === "customer_due" ? (
              <p className="text-[11px] text-gray-500">
                Tick it off in the shipment’s “Carrier booking & deadlines” panel.
              </p>
            ) : null}
          </Modal>
        ) : null}

        {/* Create / edit event */}
        {editing ? (
          <Modal
            title={editing.id ? "Edit event" : "New event"}
            onClose={() => setEditing(null)}
            footer={
              <>
                <Btn onClick={() => setEditing(null)}>Cancel</Btn>
                <Btn variant="primary" onClick={saveEvent} disabled={saving}>
                  {saving ? "Saving…" : "Save event"}
                </Btn>
              </>
            }
          >
            <label className="block">
              <span className="block text-xs font-semibold text-gray-400 mb-1">Title</span>
              <input
                className={inputCls}
                value={editing.title}
                onChange={(e) => setEditing((v) => ({ ...v, title: e.target.value }))}
                placeholder="e.g. Call Hapag about January rates"
                autoFocus
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="block text-xs font-semibold text-gray-400 mb-1">Date</span>
                <input
                  type="date"
                  className={inputCls}
                  value={editing.date}
                  onChange={(e) => setEditing((v) => ({ ...v, date: e.target.value }))}
                />
              </label>
              <label className="block">
                <span className="block text-xs font-semibold text-gray-400 mb-1">Time (optional)</span>
                <input
                  type="time"
                  className={inputCls}
                  value={editing.time}
                  onChange={(e) => setEditing((v) => ({ ...v, time: e.target.value }))}
                />
              </label>
            </div>
            <label className="block">
              <span className="block text-xs font-semibold text-gray-400 mb-1">Notes (optional)</span>
              <textarea
                rows={3}
                className={inputCls}
                value={editing.meta}
                onChange={(e) => setEditing((v) => ({ ...v, meta: e.target.value }))}
              />
            </label>
          </Modal>
        ) : null}
      </PageShell>
    </div>
  );
}
