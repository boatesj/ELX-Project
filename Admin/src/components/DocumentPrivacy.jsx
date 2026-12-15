import { useCallback, useEffect, useState } from "react";
import { authRequest } from "../requestMethods";

/** Settings card: move older public shipment uploads to private storage. */
export default function DocumentPrivacy() {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await authRequest.get("/shipments/documents/privacy");
      setStatus(res.data);
    } catch (err) {
      setError(err.response?.data?.message || "Couldn't check documents");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const run = async () => {
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const res = await authRequest.post("/shipments/documents/make-private");
      setResult(res.data);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || "Couldn't update documents");
    } finally {
      setBusy(false);
    }
  };

  const count = status?.publicCount ?? null;

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-4 p-4 rounded-xl bg-white/5 border border-white/10">
        <div>
          <p className="text-gray-100 text-[13px] font-semibold">Private document storage</p>
          <p className="text-gray-400 text-[12px] mt-1">
            New uploads are private: they only open for you or the customer the shipment belongs to, through a link
            that expires after 5 minutes.
          </p>
          <p className="text-[12px] mt-2" data-testid="doc-privacy-status">
            {count === null ? (
              <span className="text-gray-400">Checking older uploads…</span>
            ) : count === 0 ? (
              <span className="text-emerald-400">All uploaded documents are private.</span>
            ) : (
              <span className="text-amber-300">
                {count} older upload{count === 1 ? "" : "s"} on {status.shipments} shipment
                {status.shipments === 1 ? "" : "s"} still need{count === 1 ? "s" : ""} making private.
              </span>
            )}
          </p>
          {result ? (
            <p className="text-[12px] mt-1 text-gray-300">
              Made private: {result.moved}.
              {result.failed?.length ? ` Couldn't move ${result.failed.length}: ${result.failed.map((f) => `${f.referenceNo} – ${f.name}`).join("; ")}` : ""}
            </p>
          ) : null}
          {error ? <p className="text-[12px] mt-1 text-red-400">{error}</p> : null}
        </div>
        {count ? (
          <button
            type="button"
            onClick={run}
            disabled={busy}
            className="shrink-0 rounded-xl px-4 py-2 text-[12px] font-semibold bg-[#FFA500] text-[#0B1118] hover:brightness-110 disabled:opacity-50"
          >
            {busy ? "Working…" : "Make them private"}
          </button>
        ) : null}
      </div>
    </div>
  );
}
