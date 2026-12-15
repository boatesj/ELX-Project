// Backend/utils/schedules/dcsa.js
// Turn a DCSA Commercial Schedules point-to-point response into flat sailings.
// Same standard for Hapag-Lloyd, MSC, Maersk and CMA CGM, so one reader serves all.

const DAY = 24 * 60 * 60 * 1000;

const isVessel = (leg) => {
  const m = String(leg?.transport?.modeOfTransport || "").toUpperCase();
  return m === "VESSEL" || m === "BARGE" || (!m && !!leg?.transport?.vessel);
};

const unloc = (place) => String(place?.location?.UNLocationCode || "").toUpperCase();
const nameOf = (place) => String(place?.location?.locationName || "").trim();

function asDate(v) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The carrier's own voyage number for the leg, falling back to the DCSA universal one. */
function voyageOf(transport, carrierCode) {
  const partners = Array.isArray(transport?.servicePartners) ? transport.servicePartners : [];
  const mine =
    partners.find((p) => String(p.carrierCode || "").toUpperCase() === carrierCode) || partners[0] || {};
  return String(
    mine.carrierExportVoyageNumber || mine.carrierImportVoyageNumber || transport?.universalExportVoyageReference || "",
  ).trim();
}

function serviceOf(transport, carrierCode) {
  const partners = Array.isArray(transport?.servicePartners) ? transport.servicePartners : [];
  const mine =
    partners.find((p) => String(p.carrierCode || "").toUpperCase() === carrierCode) || partners[0] || {};
  return { code: String(mine.carrierServiceCode || "").trim(), name: String(mine.carrierServiceName || "").trim() };
}

/**
 * @param {object[]} routes PointToPoint[] from GET /point-to-point-routes
 * @param {{ carrier: string, from: string, to: string }} lane carrier = SCAC (HLCU, MAEU...) used to pick the voyage number
 * @returns {object[]} sailings ready for CarrierSailing (without carrier name/key)
 */
function sailingsFromPointToPoint(routes, { carrier, from, to }) {
  const out = [];
  const seen = new Set();
  for (const r of Array.isArray(routes) ? routes : []) {
    const legs = (Array.isArray(r?.legs) ? r.legs : [])
      .slice()
      .sort((a, b) => (a.sequenceNumber || 0) - (b.sequenceNumber || 0));
    const sea = legs.filter(isVessel);
    if (!sea.length) continue;
    // The ocean leg that leaves the UK load port
    const first = sea.find((l) => unloc(l.departure) === from) || sea[0];
    const last = sea[sea.length - 1];
    const vessel = first.transport?.vessel || {};
    const departure = asDate(first.departure?.dateTime) || asDate(r.placeOfReceipt?.dateTime);
    const arrival = asDate(r.placeOfDelivery?.dateTime) || asDate(last.arrival?.dateTime);
    if (!departure) continue;

    const voyage = voyageOf(first.transport, carrier);
    const vesselName = String(vessel.name || "").trim();
    const dedupe = `${vesselName}|${voyage}|${departure.toISOString().slice(0, 10)}`;
    if (seen.has(dedupe)) continue; // same sailing offered as several "solutions"
    seen.add(dedupe);

    const svc = serviceOf(first.transport, carrier);
    const tranship = sea.slice(0, -1).map((l) => unloc(l.arrival)).filter(Boolean);
    const cut = [...(r.cutOffTimes || []), ...(first.cutOffTimes || [])]
      .map((c) => ({ code: String(c.cutOffDateTimeCode || "").toUpperCase(), at: asDate(c.cutOffDateTime) }))
      .filter((c) => c.code && c.at);

    out.push({
      from,
      to,
      fromName: nameOf(first.departure) || nameOf(r.placeOfReceipt),
      toName: nameOf(r.placeOfDelivery) || nameOf(last.arrival),
      vesselName: vesselName || "TBC",
      vesselIMO: String(vessel.vesselIMONumber || "").trim(),
      voyage,
      serviceCode: svc.code,
      serviceName: svc.name,
      departure,
      arrival,
      transitDays:
        Number.isFinite(r.transitTime) ? r.transitTime : arrival ? Math.round((arrival - departure) / DAY) : undefined,
      transhipments: tranship.length,
      transhipPorts: tranship,
      cutOffs: cut,
    });
  }
  return out;
}

const sailingKey = (carrier, s) =>
  [carrier, s.vesselIMO || s.vesselName, s.voyage || s.departure.toISOString().slice(0, 10), s.from, s.to]
    .join("|")
    .toUpperCase();

module.exports = { sailingsFromPointToPoint, sailingKey };
