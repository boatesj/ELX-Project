// Backend/utils/schedules/sync.js
// Fetch each connected carrier's sailings for our lanes and keep CarrierSailing
// up to date: new sailings added, moved dates recorded as changes, sailings that
// vanish from the schedule marked "removed".

const CarrierSailing = require("../../models/CarrierSailing");
const { CARRIERS, isConnected } = require("./carriers");
const { sailingsFromPointToPoint, sailingKey } = require("./dcsa");

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const WEEKS_AHEAD = 10;
const MAX_PAGES = 5;
const MOVE_THRESHOLD_MS = 6 * HOUR; // smaller wobbles aren't worth an alert

const DEFAULT_LANES = [{ from: "GBLGP", to: "GHTEM" }]; // London Gateway -> Tema

const ymd = (d) => d.toISOString().slice(0, 10);

async function fetchRoutes(carrier, { from, to }, now, fetchImpl) {
  const params = new URLSearchParams({
    placeOfReceipt: from,
    placeOfDelivery: to,
    departureStartDate: ymd(now),
    departureEndDate: ymd(new Date(now.getTime() + WEEKS_AHEAD * 7 * DAY)),
    limit: "50",
  });
  const all = [];
  let url = `${carrier.baseUrl()}/point-to-point-routes?${params}`;
  for (let page = 0; page < MAX_PAGES && url; page++) {
    const res = await fetchImpl(url, { headers: carrier.headers(), signal: AbortSignal.timeout(30000) });
    if (!res.ok) {
      let detail = "";
      try {
        const body = await res.json();
        detail = body?.errors?.[0]?.errorCodeMessage || body?.statusCodeMessage || body?.moreInformation || "";
      } catch {
        /* not JSON */
      }
      const why =
        res.status === 401 || res.status === 403
          ? "keys refused - check the Client ID/Secret and that the subscription is approved"
          : res.status === 429
            ? "rate limit reached - will try again later"
            : `HTTP ${res.status}`;
      throw new Error(detail ? `${why} (${detail})` : why);
    }
    const body = await res.json();
    if (Array.isArray(body)) all.push(...body);
    const cursor = res.headers.get("Next-Page-Cursor");
    url = cursor ? `${carrier.baseUrl()}/point-to-point-routes?cursor=${encodeURIComponent(cursor)}` : "";
  }
  return all;
}

/** Save one carrier/lane's sailings. Returns counts. */
async function saveSailings(carrier, lane, sailings, now) {
  let added = 0;
  let changed = 0;
  const seenKeys = [];
  for (const s of sailings) {
    const key = sailingKey(carrier.code, s);
    seenKeys.push(key);
    const existing = await CarrierSailing.findOne({ key });
    if (!existing) {
      await CarrierSailing.create({ ...s, key, carrier: carrier.code, carrierName: carrier.name, firstSeenAt: now, lastSeenAt: now });
      added += 1;
      continue;
    }
    const changes = [];
    for (const field of ["departure", "arrival"]) {
      const before = existing[field] ? existing[field].getTime() : NaN;
      const after = s[field] ? s[field].getTime() : NaN;
      if (Number.isFinite(before) && Number.isFinite(after) && Math.abs(after - before) >= MOVE_THRESHOLD_MS) {
        changes.push({ at: now, field, from: existing[field], to: s[field] });
      }
    }
    if (existing.status === "removed") changes.push({ at: now, field: "back" });
    Object.assign(existing, s, { status: "active", lastSeenAt: now, carrierName: carrier.name });
    if (changes.length) {
      existing.changes = [...(existing.changes || []), ...changes].slice(-20);
      existing.lastChangeAt = now;
      changed += 1;
    }
    await existing.save();
  }

  // Future sailings on this lane that the carrier no longer lists
  const gone = await CarrierSailing.find({
    carrier: carrier.code,
    from: lane.from,
    to: lane.to,
    status: "active",
    departure: { $gt: now, $lt: new Date(now.getTime() + WEEKS_AHEAD * 7 * DAY) },
    key: { $nin: seenKeys },
  });
  for (const g of gone) {
    g.status = "removed";
    g.changes = [...(g.changes || []), { at: now, field: "removed" }].slice(-20);
    g.lastChangeAt = now;
    await g.save();
  }
  return { added, changed, removed: gone.length, total: sailings.length };
}

/**
 * Refresh all connected carriers for all lanes.
 * @returns {object[]} one result per carrier/lane: { carrier, lane, ok, error?, added, changed, removed, total }
 */
async function syncSchedules({ lanes = DEFAULT_LANES, now = new Date(), fetchImpl = fetch } = {}) {
  const results = [];
  for (const carrier of CARRIERS) {
    if (!isConnected(carrier)) {
      results.push({ carrier: carrier.code, name: carrier.name, ok: false, skipped: true, error: "not connected" });
      continue;
    }
    for (const lane of lanes) {
      try {
        const routes = await fetchRoutes(carrier, lane, now, fetchImpl);
        const sailings = sailingsFromPointToPoint(routes, { carrier: carrier.scac, from: lane.from, to: lane.to });
        const counts = await saveSailings(carrier, lane, sailings, now);
        results.push({ carrier: carrier.code, name: carrier.name, lane: `${lane.from}-${lane.to}`, ok: true, ...counts });
      } catch (err) {
        results.push({ carrier: carrier.code, name: carrier.name, lane: `${lane.from}-${lane.to}`, ok: false, error: err.message });
      }
    }
  }
  return results;
}

module.exports = { syncSchedules, saveSailings, fetchRoutes, DEFAULT_LANES, WEEKS_AHEAD };
