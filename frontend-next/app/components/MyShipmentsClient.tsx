"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  readCustomerSession,
  clearCustomerAuth,
  readCustomerToken,
  API_BASE_URL,
  type CustomerUser,
} from "../lib/customerAuth";
import RequireCustomerAuth from "./RequireCustomerAuth";

const API_V1 = `${API_BASE_URL}/api/v1`;

// ---------------- Types (only the fields this page uses) ----------------

type Deadline = {
  type?: string;
  at?: string;
  customerDueAt?: string;
  completedAt?: string | null;
};

type Shipment = {
  _id?: string;
  id?: string;
  referenceNo?: string;
  status?: string;
  mode?: string;
  serviceType?: string;
  createdAt?: string;
  shippingDate?: string;
  eta?: string;
  ports?: { originPort?: string; destinationPort?: string };
  cargo?: { container?: { size?: string }; description?: string };
  vessel?: { name?: string; voyage?: string };
  ops?: { deadlines?: Deadline[] };
};

// ---------------- Status groups and wording ----------------

const QUOTE_STATUSES = [
  "request_received",
  "under_review",
  "quoted",
  "customer_requested_changes",
  "customer_approved",
];
const DONE_STATUSES = ["delivered", "cancelled"];

const STATUS_LABELS: Record<string, string> = {
  request_received: "Request received",
  under_review: "Being reviewed",
  quoted: "Quote ready",
  customer_requested_changes: "Changes requested",
  customer_approved: "Quote accepted",
  pending: "Booking pending",
  booked: "Booked",
  at_origin_yard: "At the port",
  loaded: "Loaded",
  sailed: "On the water",
  arrived: "Arrived",
  cleared: "Cleared customs",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

// Progress tracker stages for active shipments (same statuses, air wording differs)
const SEA_STAGES = [
  { label: "Booked", statuses: ["pending", "booked"] },
  { label: "At port", statuses: ["at_origin_yard"] },
  { label: "Loaded", statuses: ["loaded"] },
  { label: "On the water", statuses: ["sailed"] },
  { label: "Arrived", statuses: ["arrived", "cleared"] },
  { label: "Delivered", statuses: ["delivered"] },
];
const AIR_STAGES = [
  { label: "Booked", statuses: ["pending", "booked"] },
  { label: "At airport", statuses: ["at_origin_yard"] },
  { label: "Loaded", statuses: ["loaded"] },
  { label: "In flight", statuses: ["sailed"] },
  { label: "Landed", statuses: ["arrived", "cleared"] },
  { label: "Delivered", statuses: ["delivered"] },
];
const AIR_STATUS_LABELS: Record<string, string> = {
  at_origin_yard: "At the airport",
  loaded: "Loaded on aircraft",
  sailed: "In flight",
  arrived: "Landed",
};
const isAir = (s: Shipment) =>
  s.serviceType === "air_freight" || /air/i.test(String(s.mode || ""));

// What we need from the customer, by deadline type
const DEADLINE_ACTIONS: Record<string, string> = {
  si_cutoff: "Send consignee & BL details",
  vgm_cutoff: "Send VGM (loaded box weight)",
  fcl_cutoff: "Return the loaded box to the port",
};

const statusOf = (s: Shipment) => String(s.status || "pending").toLowerCase();
const labelOf = (status: string, air = false) =>
  (air ? AIR_STATUS_LABELS[status] : undefined) ||
  STATUS_LABELS[status] ||
  status.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

function pickArray(payload: unknown): Shipment[] {
  if (Array.isArray(payload)) return payload as Shipment[];
  const p = payload as Record<string, unknown>;
  if (p && Array.isArray(p.data)) return p.data as Shipment[];
  if (p && Array.isArray(p.shipments)) return p.shipments as Shipment[];
  return [];
}

function fmtDate(val?: string | null, withTime = false): string {
  if (!val) return "";
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("en-GB", {
    timeZone: "Europe/London",
    weekday: withTime ? "short" : undefined,
    day: "numeric",
    month: "short",
    year: withTime ? undefined : "numeric",
    hour: withTime ? "2-digit" : undefined,
    minute: withTime ? "2-digit" : undefined,
  });
}

function routeOf(s: Shipment): string {
  const parts = [s.ports?.originPort, s.ports?.destinationPort].filter(Boolean);
  return parts.length ? parts.join(" → ") : "Route to be confirmed";
}

function cargoOf(s: Shipment): string {
  const size = s.cargo?.container?.size;
  if (s.mode === "Container") return size ? `Container · ${size}` : "Container";
  return s.mode || "Shipment";
}

// The customer's next open deadline (earliest due first)
function nextAction(s: Shipment): { text: string; due: Date; overdue: boolean } | null {
  const open = (s.ops?.deadlines || [])
    .filter((d) => d && !d.completedAt && DEADLINE_ACTIONS[d.type || ""])
    .map((d) => ({ d, due: new Date(d.customerDueAt || d.at || "") }))
    .filter((x) => !Number.isNaN(x.due.getTime()))
    .sort((a, b) => a.due.getTime() - b.due.getTime());
  if (!open.length) return null;
  const { d, due } = open[0];
  return {
    text: DEADLINE_ACTIONS[d.type || ""],
    due,
    overdue: due.getTime() < Date.now(),
  };
}

// ---------------- Pieces ----------------

function ProgressTracker({ status, air }: { status: string; air: boolean }) {
  const STAGES = air ? AIR_STAGES : SEA_STAGES;
  const current = Math.max(
    0,
    STAGES.findIndex((st) => st.statuses.includes(status)),
  );
  return (
    <ol className="flex items-start w-full mt-4" aria-label="Shipment progress">
      {STAGES.map((stage, i) => {
        const done = i < current;
        const here = i === current;
        return (
          <li key={stage.label} className="flex-1 flex flex-col items-center relative">
            {i > 0 && (
              <span
                aria-hidden
                className={`absolute top-[7px] right-1/2 w-full h-[2px] ${
                  i <= current ? "bg-emerald-400" : "bg-white/15"
                }`}
              />
            )}
            <span
              className={`relative z-10 h-4 w-4 rounded-full border-2 ${
                here
                  ? "bg-emerald-400 border-emerald-200 shadow-[0_0_0_4px_rgba(52,211,153,0.25)]"
                  : done
                    ? "bg-emerald-400 border-emerald-400"
                    : "bg-[#1A2930] border-white/25"
              }`}
            />
            <span
              className={`mt-1.5 text-[10px] md:text-[11px] text-center leading-tight ${
                here ? "text-emerald-300 font-semibold" : done ? "text-slate-300" : "text-slate-500"
              }`}
            >
              {stage.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function LiveDot() {
  return (
    <span className="relative inline-flex h-2.5 w-2.5" aria-hidden>
      <span className="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60" />
      <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
    </span>
  );
}

function DetailsLink({ id }: { id?: string }) {
  if (!id) return null;
  return (
    <Link
      href={`/shipmentdetails/${id}`}
      className="text-xs md:text-sm px-3 py-1.5 rounded-full border border-[#9A9EAB]/70 text-slate-100 hover:border-[#FFA500] hover:text-[#FFA500] hover:bg-[#FFA500]/10 transition whitespace-nowrap"
    >
      View details
    </Link>
  );
}

function ActiveCard({ s }: { s: Shipment }) {
  const status = statusOf(s);
  const action = nextAction(s);
  const vessel = [s.vessel?.name, s.vessel?.voyage].filter(Boolean).join(" / ");
  return (
    <article className="rounded-xl bg-[#111827] border border-emerald-400/30 border-l-4 border-l-emerald-400 p-4 md:p-5 shadow-[0_0_0_1px_rgba(52,211,153,0.05)] hover:border-emerald-300/60 transition">
      <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold tracking-[0.16em] uppercase text-slate-400">
            {s.referenceNo || "—"}
          </p>
          <p className="mt-1 text-base md:text-lg font-semibold text-slate-50">{routeOf(s)}</p>
          <p className="text-xs md:text-sm text-slate-300 mt-0.5">
            {cargoOf(s)}
            {vessel ? ` · ${vessel}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-3 md:flex-col md:items-end">
          <span className="inline-flex items-center gap-2 rounded-full bg-emerald-400/15 border border-emerald-400/50 px-3 py-1 text-xs md:text-sm font-semibold text-emerald-300">
            <LiveDot />
            {labelOf(status, isAir(s))}
          </span>
          <DetailsLink id={s._id || s.id} />
        </div>
      </div>

      <ProgressTracker status={status} air={isAir(s)} />

      <div className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-300">
        <span>
          <span className="text-slate-500">Booked </span>
          {fmtDate(s.createdAt) || "—"}
        </span>
        <span>
          <span className="text-slate-500">Sailing </span>
          {fmtDate(s.shippingDate) || "to be confirmed"}
        </span>
        {s.eta ? (
          <span>
            <span className="text-slate-500">ETA </span>
            {fmtDate(s.eta)}
          </span>
        ) : null}
      </div>

      {action ? (
        <div
          className={`mt-4 rounded-lg px-3 py-2 text-xs md:text-sm font-medium border ${
            action.overdue
              ? "bg-red-500/10 border-red-400/50 text-red-200"
              : "bg-[#FFA500]/10 border-[#FFA500]/50 text-[#FFD27A]"
          }`}
        >
          <span className="font-semibold">{action.overdue ? "Overdue: " : "Action needed: "}</span>
          {action.text} by {fmtDate(action.due.toISOString(), true)}
        </div>
      ) : null}
    </article>
  );
}

function QuoteCard({ s }: { s: Shipment }) {
  const status = statusOf(s);
  return (
    <article className="rounded-xl bg-[#111827] border border-sky-400/25 border-l-4 border-l-sky-400 p-4 md:p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
      <div>
        <p className="text-[11px] font-semibold tracking-[0.16em] uppercase text-slate-400">
          {s.referenceNo || "—"}
        </p>
        <p className="mt-1 text-sm md:text-base font-semibold text-slate-50">{routeOf(s)}</p>
        <p className="text-xs text-slate-400 mt-0.5">
          {cargoOf(s)} · requested {fmtDate(s.createdAt) || "—"}
        </p>
      </div>
      <div className="flex items-center gap-3">
        <span className="rounded-full bg-sky-400/15 border border-sky-400/50 px-3 py-1 text-xs md:text-sm font-semibold text-sky-300">
          {labelOf(status)}
        </span>
        <DetailsLink id={s._id || s.id} />
      </div>
    </article>
  );
}

function CompletedRow({ s }: { s: Shipment }) {
  const status = statusOf(s);
  const delivered = status === "delivered";
  return (
    <li className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 border-b border-white/5 last:border-0">
      <div className="min-w-0">
        <p className={`text-sm font-medium ${delivered ? "text-slate-200" : "text-slate-500 line-through"}`}>
          {routeOf(s)}
        </p>
        <p className="text-[11px] text-slate-500">
          {s.referenceNo || "—"} · {cargoOf(s)} · {fmtDate(s.shippingDate || s.createdAt) || "—"}
        </p>
      </div>
      <div className="flex items-center gap-3">
        <span
          className={`inline-flex items-center gap-1 text-xs font-semibold ${
            delivered ? "text-emerald-300" : "text-slate-500"
          }`}
        >
          {delivered ? "✓ Delivered" : "Cancelled"}
        </span>
        <DetailsLink id={s._id || s.id} />
      </div>
    </li>
  );
}

function SectionHeading({ id, title, count, tone }: { id: string; title: string; count: number; tone: string }) {
  return (
    <h2 id={id} className="scroll-mt-24 flex items-center gap-2 text-sm md:text-base font-semibold text-slate-100 mb-3">
      <span className={`h-2.5 w-2.5 rounded-full ${tone}`} aria-hidden />
      {title}
      <span className="text-slate-500 font-normal">({count})</span>
    </h2>
  );
}

// ---------------- Page ----------------

function MyShipmentsInner() {
  const router = useRouter();
  // RequireCustomerAuth only renders this on the client, so reading storage up front is safe
  const [auth, setAuth] = useState<ReturnType<typeof readCustomerSession> | null>(() =>
    typeof window === "undefined" ? null : readCustomerSession(),
  );
  const [items, setItems] = useState<Shipment[]>([]);
  const [loading, setLoading] = useState(true);
  const [errMsg, setErrMsg] = useState("");
  const [showAllDone, setShowAllDone] = useState(false);

  useEffect(() => {
    const onStorage = () => setAuth(readCustomerSession());
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    const token = readCustomerToken();
    if (!token) {
      router.replace("/login"); // page is leaving; no need to clear the loading state
      return;
    }

    const ac = new AbortController();

    (async () => {
      setLoading(true);
      setErrMsg("");
      try {
        const resp = await fetch(`${API_V1}/shipments/me/list`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: ac.signal,
        });

        if (resp.status === 401 || resp.status === 403) {
          clearCustomerAuth();
          router.replace("/login");
          return;
        }

        const payload = await resp.json().catch(() => ({}));
        setItems(pickArray(payload));
      } catch (e: unknown) {
        if ((e as Error)?.name === "AbortError") return;
        setItems([]);
        setErrMsg("We couldn't load your shipments right now. Please refresh and try again.");
      } finally {
        setLoading(false);
      }
    })();

    return () => ac.abort();
  }, [router, auth?.token]);

  const signedInLabel = useMemo(() => {
    const u = auth?.user as CustomerUser | null;
    return (u?.accountHolderName as string) || (u?.fullname as string) || (u?.email as string) || "My Account";
  }, [auth]);

  const { active, quotes, done } = useMemo(() => {
    const byNewest = (a: Shipment, b: Shipment) =>
      new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
    const all = [...items].sort(byNewest);
    return {
      active: all.filter((s) => !QUOTE_STATUSES.includes(statusOf(s)) && !DONE_STATUSES.includes(statusOf(s))),
      quotes: all.filter((s) => QUOTE_STATUSES.includes(statusOf(s))),
      done: all.filter((s) => DONE_STATUSES.includes(statusOf(s))),
    };
  }, [items]);

  const DONE_PREVIEW = 5;
  const doneShown = showAllDone ? done : done.slice(0, DONE_PREVIEW);

  const tiles = [
    { href: "#in-progress", label: "In progress", count: active.length, cls: "border-emerald-400/50 text-emerald-300 bg-emerald-400/10" },
    { href: "#quotes", label: "Quotes & requests", count: quotes.length, cls: "border-sky-400/50 text-sky-300 bg-sky-400/10" },
    { href: "#completed", label: "Completed", count: done.length, cls: "border-white/15 text-slate-300 bg-white/5" },
  ];

  return (
    <div className="bg-[#1A2930] text-slate-100 min-h-[60vh]">
      <div className="max-w-6xl mx-auto px-4 md:px-8 lg:px-10 py-8 md:py-10">
        <div className="mb-6 flex flex-col md:flex-row md:items-end md:justify-between gap-4">
          <div>
            <h1 className="text-xl md:text-2xl font-semibold tracking-wide">My Shipments</h1>
            <p className="text-xs md:text-sm text-slate-200 mt-1">
              Your shipments with Ellcworth Express — what&apos;s moving now, what&apos;s waiting on a quote, and what&apos;s done.
            </p>
            <p className="text-[11px] md:text-xs text-slate-400 mt-2">
              Signed in as <span className="text-slate-200">{signedInLabel}</span>
            </p>
          </div>
          <Link
            href="/newbooking"
            className="inline-flex items-center justify-center rounded-full px-4 py-2 text-xs md:text-sm font-semibold bg-[#FFA500] text-[#1A2930] hover:bg-[#ffb733] transition"
          >
            Create a booking
          </Link>
        </div>

        {loading && (
          <div className="rounded-lg border border-white/10 bg-[#111827] p-6 text-sm text-slate-200">
            Loading your shipments…
          </div>
        )}

        {!loading && errMsg && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-6 text-sm text-red-100">
            {errMsg}
          </div>
        )}

        {!loading && !errMsg && items.length === 0 && (
          <div className="rounded-lg border border-dashed border-[#9A9EAB]/60 bg-[#111827] p-6 text-sm text-slate-200">
            You don&apos;t have any shipments yet for this account. Create a booking to get started — or contact Ellcworth Operations for assistance.
          </div>
        )}

        {!loading && !errMsg && items.length > 0 && (
          <div className="space-y-8">
            {/* Summary */}
            <div className="grid grid-cols-3 gap-2 md:gap-4">
              {tiles.map((t) => (
                <a
                  key={t.href}
                  href={t.href}
                  className={`rounded-xl border px-3 py-3 md:px-5 md:py-4 hover:brightness-125 transition ${t.cls}`}
                >
                  <span className="block text-2xl md:text-3xl font-semibold">{t.count}</span>
                  <span className="block text-[11px] md:text-sm text-slate-300">{t.label}</span>
                </a>
              ))}
            </div>

            {/* In progress */}
            <section>
              <SectionHeading id="in-progress" title="In progress" count={active.length} tone="bg-emerald-400" />
              {active.length ? (
                <div className="space-y-4">
                  {active.map((s) => (
                    <ActiveCard key={String(s._id || s.id || s.referenceNo)} s={s} />
                  ))}
                </div>
              ) : (
                <p className="text-sm text-slate-400">Nothing on the move right now.</p>
              )}
            </section>

            {/* Quotes & requests */}
            {quotes.length > 0 && (
              <section>
                <SectionHeading id="quotes" title="Quotes & requests" count={quotes.length} tone="bg-sky-400" />
                <div className="space-y-3">
                  {quotes.map((s) => (
                    <QuoteCard key={String(s._id || s.id || s.referenceNo)} s={s} />
                  ))}
                </div>
              </section>
            )}

            {/* Completed */}
            <section>
              <SectionHeading id="completed" title="Completed" count={done.length} tone="bg-slate-500" />
              {done.length ? (
                <>
                  <ul className="rounded-xl bg-[#111827]/70 border border-white/10">
                    {doneShown.map((s) => (
                      <CompletedRow key={String(s._id || s.id || s.referenceNo)} s={s} />
                    ))}
                  </ul>
                  {done.length > DONE_PREVIEW && (
                    <button
                      type="button"
                      onClick={() => setShowAllDone((v) => !v)}
                      className="mt-3 text-xs md:text-sm font-semibold text-[#FFA500] hover:underline"
                    >
                      {showAllDone ? "Show fewer" : `Show all ${done.length} completed shipments`}
                    </button>
                  )}
                </>
              ) : (
                <p className="text-sm text-slate-400">No completed shipments yet.</p>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

export default function MyShipmentsClient() {
  return (
    <RequireCustomerAuth>
      <MyShipmentsInner />
    </RequireCustomerAuth>
  );
}
