import { useEffect, useMemo, useState } from "react";
import { authRequest } from "../requestMethods";

/**
 * Pick the customer a shipment belongs to.
 * Loads all (non-archived) customers once and filters by name, email or phone.
 *
 * Props:
 *   value        selected customer object (or null)
 *   onChange     (customer|null) => void
 *   initialId    optional customer _id to preselect (e.g. from ?customer=)
 */
function CustomerPicker({ value, onChange, initialId }) {
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await authRequest.get("/users");
        const list = (res.data?.data || res.data || []).filter(
          (u) => u && u.userCategory !== "staff" && u.role !== "admin",
        );
        if (cancelled) return;
        setCustomers(list);
        if (initialId && !value) {
          const found = list.find((u) => String(u._id) === String(initialId));
          if (found) onChange(found);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err.response?.data?.message || "Could not load customers.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // load once; initialId only matters on first load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return customers.slice(0, 8);
    const digits = q.replace(/\D/g, "");
    return customers
      .filter((u) => {
        const name = String(u.fullname || "").toLowerCase();
        const email = String(u.email || "").toLowerCase();
        const phone = String(u.phone || "").replace(/\D/g, "");
        return (
          name.includes(q) ||
          email.includes(q) ||
          (digits.length >= 3 && phone.includes(digits))
        );
      })
      .slice(0, 8);
  }, [customers, query]);

  if (value) {
    return (
      <div className="flex items-start justify-between gap-3 rounded-md border border-[#1A2930]/20 bg-[#1A2930]/5 px-3 py-2">
        <div className="text-xs">
          <p className="font-semibold text-[#1A2930]">{value.fullname}</p>
          <p className="text-gray-600">
            {[value.email, value.phone].filter(Boolean).join(" · ")}
          </p>
          {value.status === "pending" ? (
            <p className="text-[10px] text-amber-700 mt-0.5">
              Hasn’t set a password yet – you can still book for them.
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => {
            onChange(null);
            setQuery("");
          }}
          className="text-[11px] font-semibold text-[#1A2930] hover:underline whitespace-nowrap"
        >
          Change
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <input
        type="text"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder={
          loading ? "Loading customers…" : "Search by name, email or phone"
        }
        disabled={loading}
        className="border border-gray-300 rounded px-3 py-2 text-sm w-full"
      />
      {error ? <p className="text-[11px] text-red-600 mt-1">{error}</p> : null}

      {open && !loading ? (
        <div className="absolute z-20 mt-1 w-full rounded-md border border-gray-200 bg-white shadow-lg max-h-64 overflow-auto">
          {matches.length === 0 ? (
            <p className="px-3 py-2 text-[11px] text-gray-500">
              No match. Create them under Customers → New first.
            </p>
          ) : (
            matches.map((u) => (
              <button
                key={u._id}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange(u);
                  setOpen(false);
                }}
                className="block w-full text-left px-3 py-2 text-xs hover:bg-[#FFA500]/10"
              >
                <span className="font-semibold text-[#1A2930]">
                  {u.fullname}
                </span>
                <span className="text-gray-500">
                  {" "}
                  · {[u.email, u.phone].filter(Boolean).join(" · ")}
                </span>
                {u.status === "pending" ? (
                  <span className="ml-1 text-[10px] text-amber-700">
                    (no login yet)
                  </span>
                ) : null}
              </button>
            ))
          )}
        </div>
      ) : null}
    </div>
  );
}

export default CustomerPicker;
