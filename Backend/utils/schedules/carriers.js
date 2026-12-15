// Backend/utils/schedules/carriers.js
// Carriers we read schedules from. A carrier is "connected" once its keys are
// in the server's environment (Render > Environment) - never in the code.
// More carriers (MSC, Maersk, CMA CGM) slot in here with their own headers.

const CARRIERS = [
  {
    code: "HLAG",
    scac: "HLCU",
    name: "Hapag-Lloyd",
    envKeys: ["HLAG_CLIENT_ID", "HLAG_CLIENT_SECRET"],
    baseUrl: () => (process.env.HLAG_API_BASE || "https://api.hlag.com/hlag/external/v1").replace(/\/$/, ""),
    headers: () => ({
      "X-IBM-Client-Id": process.env.HLAG_CLIENT_ID,
      "X-IBM-Client-Secret": process.env.HLAG_CLIENT_SECRET,
      "API-Version": "1",
      Accept: "application/json",
    }),
  },
];

const isConnected = (c) => c.envKeys.every((k) => String(process.env[k] || "").trim());

function carrierStatus() {
  return CARRIERS.map((c) => ({
    code: c.code,
    name: c.name,
    connected: isConnected(c),
    missing: c.envKeys.filter((k) => !String(process.env[k] || "").trim()),
  }));
}

module.exports = { CARRIERS, isConnected, carrierStatus };
