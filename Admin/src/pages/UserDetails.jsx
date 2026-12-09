// Admin/src/pages/UserDetails.jsx
import { useEffect, useMemo, useState } from "react";
import { useParams, useNavigate, useLocation, Link } from "react-router-dom";
import CustomerShipments from "../components/CustomerShipments";
import LoginLinkPanel from "../components/LoginLinkPanel";

const API_BASE = import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";
const USERS_API = `${API_BASE}/api/v1/users`; // v2

const normalizeStatus = (status) => {
  const s = String(status || "pending")
    .trim()
    .toLowerCase();
  if (s === "active") return "active";
  if (s === "suspended") return "suspended";
  return "pending";
};

const getUserStatusClasses = (status) => {
  const s = normalizeStatus(status);
  switch (s) {
    case "active":
      return "bg-green-100 text-green-700 border border-green-300";
    case "suspended":
      return "bg-red-100 text-red-700 border border-red-300";
    case "pending":
    default:
      return "bg-gray-100 text-gray-700 border border-gray-300";
  }
};

const getStatusLabel = (status) => {
  const s = normalizeStatus(status);
  return s.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
};

const displayDate = (iso) =>
  iso ? new Date(iso).toISOString().slice(0, 10) : "—";

const isRateActive = (rate) => {
  if (!rate?.amount || !rate?.validUntil) return false;
  return new Date(rate.validUntil) > new Date();
};

const FieldRow = ({ label, value, mono = false }) => (
  <div className="flex items-start justify-between gap-4 py-1">
    <span className="text-gray-500 text-xs">{label}</span>
    <span
      className={`text-gray-900 text-sm font-medium text-right break-all ${
        mono ? "font-mono text-xs" : ""
      }`}
    >
      {value || "—"}
    </span>
  </div>
);

const SectionCard = ({ title, subtitle, children }) => (
  <section className="rounded-xl border border-gray-200 bg-slate-50 p-3 sm:p-4">
    <div className="mb-2">
      <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-gray-500">
        {title}
      </h3>
      {subtitle ? (
        <p className="mt-1 text-[11px] text-gray-500">{subtitle}</p>
      ) : null}
    </div>
    {children}
  </section>
);

const UserDetails = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();

  const [user, setUser] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(false);
  const [rateForm, setRateForm] = useState({ amount: "", currency: "GBP", description: "", validUntil: "" });
  const [rateSaving, setRateSaving] = useState(false);
  const [rateMsg, setRateMsg] = useState("");
  const [rateEdit, setRateEdit] = useState(false);

  const statusLabel = useMemo(
    () => getStatusLabel(user?.status),
    [user?.status]
  );

  const fetchUser = async () => {
    setLoading(true);
    setLoadError("");

    try {
      const token = localStorage.getItem("token");

      if (!token) {
        setLoadError("Please log in to view this customer profile.");
        navigate(`/login?redirect=${encodeURIComponent(location.pathname)}`);
        setLoading(false);
        return;
      }

      const res = await fetch(`${USERS_API}/${id}`, {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });

      if (res.status === 401) {
        setLoadError("Your session has expired. Please log in again.");
        localStorage.removeItem("token");
        localStorage.removeItem("user");
        navigate(`/login?redirect=${encodeURIComponent(location.pathname)}`);
        setLoading(false);
        return;
      }

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(data?.message || "Failed to load user details");
      }

      setUser(data.user || data);
    } catch (err) {
      console.error(err);
      setLoadError(err.message || "Something went wrong loading this profile.");
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (id) fetchUser();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const title = user?.fullname || user?.name || "Customer Profile";
  const userId = user?._id || id;

  return (
    <div className="m-4 sm:m-[30px] bg-[#D9D9D9] p-4 sm:p-[20px] rounded-md">
      {/* Header bar — mobile-first */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-4 sm:mb-[20px]">
        <div className="flex flex-col gap-1">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="self-start text-xs font-semibold text-[#1A2930] hover:text-[#FFA500] underline-offset-2 hover:underline"
          >
            ← Back to previous view
          </button>

          <h1 className="text-[20px] sm:text-[22px] font-semibold text-[#1A2930]">
            {title}
          </h1>

          <p className="text-xs text-gray-700 max-w-2xl">
            CRM record used for bookings, invoicing and shipment visibility.
          </p>
        </div>

        {/* Status + primary action */}
        {user && (
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2 sm:gap-3">
            <span
              className={`px-2 py-1 rounded-full text-xs font-semibold leading-tight ${getUserStatusClasses(
                user.status
              )}`}
            >
              {statusLabel}
            </span>

            <Link to={`/newshipment?customer=${userId}`}>
              <button className="bg-[#FFA500] text-[#1A2930] px-4 py-2 rounded-md hover:bg-[#1A2930] hover:text-white transition text-xs font-semibold w-full sm:w-auto">
                + New booking
              </button>
            </Link>

            <Link to={`/users/${userId}/edit`}>
              <button className="bg-[#1A2930] text-white px-4 py-2 rounded-md hover:bg-[#FFA500] hover:text-black transition text-xs font-semibold w-full sm:w-auto">
                Edit Customer
              </button>
            </Link>
          </div>
        )}
      </div>

      {loadError && (
        <div className="mb-3 px-4 py-2 rounded-md bg-red-100 text-red-800 text-sm border border-red-300">
          {loadError}
        </div>
      )}

      {/* Main card */}
      <div className="bg-white rounded-md p-4 shadow-md">
        {loading && (
          <p className="text-sm text-gray-600">Loading customer profile…</p>
        )}

        {!loading && !user && !loadError && (
          <p className="text-sm text-gray-600">No customer found.</p>
        )}

        {!loading && user && (
          <div className="space-y-5">
            {/* Summary */}
            <div className="rounded-xl border border-gray-200 bg-white p-3 sm:p-4">
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div>
                  <h2 className="text-base sm:text-lg font-semibold text-[#1A2930]">
                    {user.fullname || user.name || "—"}
                  </h2>
                  <p className="text-xs text-gray-600 mt-1">
                    {(user.accountType || "Account type not set") +
                      " · " +
                      (user.role || "Role not set")}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs text-gray-700 w-full md:w-auto">
                  <div>
                    <p className="uppercase tracking-[0.16em] text-gray-400 mb-1">
                      Registered
                    </p>
                    <p>{displayDate(user.createdAt)}</p>
                  </div>
                  <div>
                    <p className="uppercase tracking-[0.16em] text-gray-400 mb-1">
                      Last updated
                    </p>
                    <p>{displayDate(user.updatedAt)}</p>
                  </div>
                </div>
              </div>
            </div>

            {/* Online account: login status + Send login link */}
            <LoginLinkPanel user={user} />

            {/* All shipments for this customer */}
            <CustomerShipments customerId={userId} customerName={user?.fullname} />

            {/* Details grid */}
            <div className="grid gap-4 md:grid-cols-2">
              {/* Account & role */}
              <SectionCard
                title="Account & Role"
                subtitle="Internal classification for permissions and workflows."
              >
                <div className="divide-y divide-gray-200">
                  <FieldRow
                    label="Account type"
                    value={user.accountType || "Business"}
                  />
                  <FieldRow label="User role" value={user.role || "Shipper"} />
                  <FieldRow
                    label="Status"
                    value={getStatusLabel(user.status)}
                  />
                  <FieldRow label="Ellcworth ID" value={userId} mono />
                </div>
              </SectionCard>

              {/* Contact */}
              <SectionCard
                title="Primary Contact"
                subtitle="Used for notifications, booking updates and invoicing."
              >
                <div className="divide-y divide-gray-200">
                  <FieldRow label="Email" value={user.email} />
                  <FieldRow label="Phone" value={user.phone} />
                  <FieldRow label="Country" value={user.country} />
                  <FieldRow
                    label="City / Postcode"
                    value={`${user.city || "—"}${
                      user.postcode ? ` · ${user.postcode}` : ""
                    }`}
                  />
                </div>
              </SectionCard>

              {/* Contact person + customs IDs (full width) */}
              <div className="md:col-span-2">
                <SectionCard
                  title="Contact Person & Customs IDs"
                  subtitle="Who you deal with, and the IDs customs asks for."
                >
                  <div className="grid md:grid-cols-2 md:gap-x-8 divide-y md:divide-y-0 divide-gray-200">
                    <div className="divide-y divide-gray-200">
                      {user.accountType !== "Individual" ? (
                        <>
                          <FieldRow
                            label="Contact person"
                            value={
                              [user.contactPerson?.name, user.contactPerson?.position]
                                .filter(Boolean)
                                .join(" · ") || "—"
                            }
                          />
                          <FieldRow label="Contact email" value={user.contactPerson?.email || "—"} />
                          <FieldRow label="Contact phone" value={user.contactPerson?.phone || "—"} />
                        </>
                      ) : (
                        <FieldRow label="Contact person" value="(individual customer)" />
                      )}
                    </div>
                    <div className="divide-y divide-gray-200">
                      <FieldRow
                        label="Ghana TIN"
                        value={user.taxIds?.tin || "Not on record – needed for Ghana customs"}
                        mono={Boolean(user.taxIds?.tin)}
                      />
                      <FieldRow label="EORI" value={user.taxIds?.eori || "—"} mono={Boolean(user.taxIds?.eori)} />
                    </div>
                  </div>
                </SectionCard>
              </div>

              {/* Address */}
              <div className="md:col-span-2">
                <SectionCard
                  title="Billing / Collection Address"
                  subtitle="Used for collections, billing, and primary customer record."
                >
                  <div className="text-sm text-gray-800 whitespace-pre-line">
                    {user.address || "No address stored yet."}
                  </div>
                </SectionCard>
              </div>

              {/* Notes */}
              <div className="md:col-span-2">
                <SectionCard
                  title="Internal Notes"
                  subtitle="Free-text notes visible only to the admin team."
                >
                  <div className="text-sm text-gray-800 whitespace-pre-line">
                    {user.notes || "No notes recorded for this customer."}
                  </div>
                </SectionCard>
              </div>

              {/* Agreed Rate */}
              <div className="md:col-span-2">
                <SectionCard
                  title="Agreed Rate"
                  subtitle="Set a pre-agreed rate for this customer. Visible to them on new booking until expiry."
                >
                  {!rateEdit ? (
                    <div>
                      {user.agreedRate?.amount && isRateActive(user.agreedRate) ? (
                        <div className="space-y-2 mb-4">
                          <div className="flex items-center gap-2">
                            <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-700 border border-emerald-300">
                              Active
                            </span>
                            <span className="text-sm font-semibold text-gray-900">
                              {user.agreedRate.currency || "GBP"} {Number(user.agreedRate.amount).toLocaleString()}
                            </span>
                          </div>
                          {user.agreedRate.description && (
                            <p className="text-sm text-gray-600">{user.agreedRate.description}</p>
                          )}
                          <p className="text-xs text-gray-400">
                            Valid until: <span className="font-semibold text-gray-600">{displayDate(user.agreedRate.validUntil)}</span>
                            {user.agreedRate.setBy && ` · Set by ${user.agreedRate.setBy}`}
                          </p>
                        </div>
                      ) : user.agreedRate?.amount ? (
                        <div className="mb-4">
                          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-red-100 text-red-600 border border-red-200">
                            Expired — {displayDate(user.agreedRate.validUntil)}
                          </span>
                        </div>
                      ) : (
                        <p className="text-sm text-gray-400 mb-4">No agreed rate set for this customer.</p>
                      )}
                      <div className="flex gap-2">
                        <button
                          onClick={() => {
                            setRateForm({
                              amount: user.agreedRate?.amount || "",
                              currency: user.agreedRate?.currency || "GBP",
                              description: user.agreedRate?.description || "",
                              validUntil: user.agreedRate?.validUntil ? user.agreedRate.validUntil.slice(0,10) : "",
                            });
                            setRateEdit(true);
                            setRateMsg("");
                          }}
                          className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-[#1A2930] text-white hover:bg-[#FFA500] hover:text-black transition"
                        >
                          {user.agreedRate?.amount ? "Edit rate" : "Set rate"}
                        </button>
                        {user.agreedRate?.amount && (
                          <button
                            disabled={rateSaving}
                            onClick={async () => {
                              if (!window.confirm("Clear the agreed rate for this customer?")) return;
                              setRateSaving(true); setRateMsg("");
                              try {
                                const token = localStorage.getItem("token");
                                const res = await fetch(`${USERS_API}/${userId}/agreed-rate`, {
                                  method: "PATCH",
                                  headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
                                  body: JSON.stringify({ clear: true }),
                                });
                                const data = await res.json();
                                if (!res.ok) throw new Error(data?.message || "Failed");
                                setUser(data.user);
                                setRateMsg("Rate cleared.");
                              } catch (err) {
                                setRateMsg(err.message);
                              } finally {
                                setRateSaving(false);
                              }
                            }}
                            className="px-4 py-1.5 rounded-lg text-xs font-semibold border border-red-300 text-red-500 hover:bg-red-50 transition disabled:opacity-40"
                          >
                            Clear rate
                          </button>
                        )}
                      </div>
                      {rateMsg && <p className="text-xs mt-2 text-emerald-600">{rateMsg}</p>}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs text-gray-500 mb-1">Amount</label>
                          <input
                            type="number"
                            value={rateForm.amount}
                            onChange={(e) => setRateForm((p) => ({ ...p, amount: e.target.value }))}
                            placeholder="e.g. 750"
                            className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#FFA500]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-gray-500 mb-1">Currency</label>
                          <select
                            value={rateForm.currency}
                            onChange={(e) => setRateForm((p) => ({ ...p, currency: e.target.value }))}
                            className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#FFA500]"
                          >
                            <option value="GBP">GBP</option>
                            <option value="USD">USD</option>
                            <option value="EUR">EUR</option>
                            <option value="GHS">GHS</option>
                          </select>
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs text-gray-500 mb-1">Description</label>
                        <input
                          value={rateForm.description}
                          onChange={(e) => setRateForm((p) => ({ ...p, description: e.target.value }))}
                          placeholder="e.g. RoRo to Tema — per unit"
                          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#FFA500]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-gray-500 mb-1">Valid until</label>
                        <input
                          type="date"
                          value={rateForm.validUntil}
                          onChange={(e) => setRateForm((p) => ({ ...p, validUntil: e.target.value }))}
                          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm outline-none focus:border-[#FFA500]"
                        />
                      </div>
                      {rateMsg && <p className="text-xs text-red-500">{rateMsg}</p>}
                      <div className="flex gap-2 pt-1">
                        <button
                          disabled={rateSaving || !rateForm.amount || !rateForm.validUntil}
                          onClick={async () => {
                            setRateSaving(true); setRateMsg("");
                            try {
                              const token = localStorage.getItem("token");
                              const res = await fetch(`${USERS_API}/${userId}/agreed-rate`, {
                                method: "PATCH",
                                headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
                                body: JSON.stringify({ ...rateForm, setBy: "Admin" }),
                              });
                              const data = await res.json();
                              if (!res.ok) throw new Error(data?.message || "Failed");
                              setUser(data.user);
                              setRateEdit(false);
                              setRateMsg("Rate saved.");
                            } catch (err) {
                              setRateMsg(err.message);
                            } finally {
                              setRateSaving(false);
                            }
                          }}
                          className="px-5 py-2 rounded-full bg-[#1A2930] text-white text-xs font-semibold hover:bg-[#FFA500] hover:text-black transition disabled:opacity-40"
                        >
                          {rateSaving ? "Saving…" : "Save rate"}
                        </button>
                        <button
                          onClick={() => { setRateEdit(false); setRateMsg(""); }}
                          className="px-5 py-2 rounded-full border border-gray-300 text-gray-500 text-xs font-semibold hover:bg-gray-50 transition"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </SectionCard>
              </div>
            </div>

            {/* Footer actions */}
            <div className="flex flex-col sm:flex-row gap-2 sm:justify-end pt-2">
              <button
                type="button"
                onClick={() => navigate("/users")}
                className="w-full sm:w-auto px-4 py-2 rounded-md text-xs font-semibold border border-gray-300 bg-white hover:bg-gray-50 transition"
              >
                Back to Users
              </button>
              {user.isDeleted ? (
                <div className="flex gap-2 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={async () => {
                      const token = localStorage.getItem("token");
                      const res = await fetch(`${USERS_API}/${userId}/restore`, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                      });
                      const data = await res.json();
                      if (res.ok) setUser(data.user);
                    }}
                    className="px-4 py-2 rounded-md bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition"
                  >
                    Restore Customer
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const deleteUrl = USERS_API + "/" + userId + "?force=true&hard=true";
                      if (!window.confirm("Permanently delete this customer?\n\nURL: " + deleteUrl)) return;
                      const token = localStorage.getItem("token");
                      const res = await fetch(deleteUrl, {
                        method: "DELETE",
                        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
                      });
                      if (res.ok) navigate("/users");
                    }}
                    className="px-4 py-2 rounded-md bg-red-600 text-white text-xs font-semibold hover:bg-red-700 transition"
                  >
                    Permanently delete
                  </button>
                </div>
              ) : (
                <Link to={`/users/${userId}/edit`} className="w-full sm:w-auto">
                  <button
                    type="button"
                    className="w-full sm:w-auto bg-[#1A2930] text-white px-4 py-2 rounded-md hover:bg-[#FFA500] hover:text-black transition text-xs font-semibold"
                  >
                    Edit Customer
                  </button>
                </Link>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default UserDetails;
