import { useEffect, useMemo, useState } from "react";
import { authRequest } from "../requestMethods";

// Load the Elements → Ports list once per page load and share it
let portsCache = null;
let portsPromise = null;
function loadPorts() {
  if (portsCache) return Promise.resolve(portsCache);
  if (!portsPromise) {
    portsPromise = authRequest
      .get("/config/ports")
      .then((res) => {
        const list = Array.isArray(res.data) ? res.data : res.data?.data || [];
        portsCache = list.filter((p) => p && p.isActive !== false);
        return portsCache;
      })
      .catch(() => {
        portsPromise = null; // allow a retry next time
        return [];
      });
  }
  return portsPromise;
}

const KIND_LABEL = { airport: "Airport", seaport: "Seaport", both: "Port/Airport" };

/**
 * Origin/destination picker fed by Elements → Ports.
 * Filters by mode (air → airports, sea → seaports; "both" always shows) and
 * direction (origin/destination). Typing a place that isn't listed is allowed.
 *
 * Props: value (string), onChange (string) => void, isAir (bool),
 *        direction ("origin" | "destination"), placeholder, inputClassName
 */
function PortPicker({ value, onChange, isAir, direction, placeholder, inputClassName }) {
  const [ports, setPorts] = useState(portsCache || []);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    loadPorts().then((list) => alive && setPorts(list));
    return () => {
      alive = false;
    };
  }, []);

  const options = useMemo(() => {
    const wantKind = isAir ? "airport" : "seaport";
    return ports.filter((p) => {
      const kind = p.kind || "both";
      const type = p.type || "both";
      return (kind === wantKind || kind === "both") && (type === direction || type === "both");
    });
  }, [ports, isAir, direction]);

  const matches = useMemo(() => {
    const q = String(value || "").trim().toLowerCase();
    if (!q) return options.slice(0, 12);
    return options
      .filter((p) =>
        [p.name, p.code, p.country].some((f) => String(f || "").toLowerCase().includes(q)),
      )
      .slice(0, 12);
  }, [options, value]);

  const exact = options.some(
    (p) => String(p.name || "").toLowerCase() === String(value || "").trim().toLowerCase(),
  );

  return (
    <div className="relative">
      <input
        type="text"
        value={value || ""}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder={placeholder}
        className={inputClassName || "border border-gray-300 rounded px-3 py-2 text-sm w-full"}
        autoComplete="off"
      />

      {open && matches.length > 0 ? (
        <div className="absolute z-30 mt-1 w-full min-w-[16rem] max-h-64 overflow-auto rounded-md border border-gray-200 bg-white shadow-lg">
          {matches.map((p) => (
            <button
              key={p._id || p.code}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onChange(p.name);
                setOpen(false);
              }}
              className="block w-full px-3 py-2 text-left text-xs hover:bg-[#FFA500]/10"
            >
              <span className="flex items-baseline justify-between gap-2">
                <span className="font-semibold text-[#1A2930]">{p.name}</span>
                <span className="font-mono text-[10px] text-gray-500 whitespace-nowrap">{p.code}</span>
              </span>
              <span className="block text-[10px] text-gray-500">
                {p.country} · {KIND_LABEL[p.kind || "both"]}
              </span>
            </button>
          ))}
        </div>
      ) : null}

      {value && !exact ? (
        <p className="mt-1 text-[10px] text-gray-500">
          Not in Elements → Ports. Add it there to pick it next time.
        </p>
      ) : null}
      {!value && ports.length > 0 && options.length === 0 ? (
        <p className="mt-1 text-[10px] text-amber-700">
          No {isAir ? "airports" : "seaports"} set up for {direction} yet – add them in Elements → Ports.
        </p>
      ) : null}
    </div>
  );
}

export default PortPicker;
