// Admin/src/pages/Users.jsx
import { useEffect, useState, useMemo } from "react";
import { DataGrid } from "@mui/x-data-grid";
import { FaTrash, FaEye, FaEdit, FaUndo } from "react-icons/fa";
import { Link, useNavigate, useLocation } from "react-router-dom";

const API_BASE = import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";
const USERS_API = `${API_BASE}/api/v1/users`;

// Normalize status (backend tends to be "pending/active/suspended")
const normalizeStatus = (status) => {
  const s = String(status || "pending")
    .trim()
    .toLowerCase();
  if (s === "active") return "active";
  if (s === "suspended") return "suspended";
  return "pending";
};

const statusLabel = (status) => {
  const s = normalizeStatus(status);
  return s.replace(/^\w/, (c) => c.toUpperCase());
};

const getStatusClasses = (status) => {
  const s = normalizeStatus(status);
  switch (s) {
    case "active":
      return "bg-green-100 text-green-700 border border-green-300";
    case "pending":
      return "bg-yellow-100 text-yellow-700 border border-yellow-300";
    case "suspended":
      return "bg-red-100 text-red-700 border border-red-300";
    default:
      return "bg-gray-100 text-gray-700 border border-gray-300";
  }
};

// Pick array from many possible API shapes
const pickUsersArray = (payload) => {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.users)) return payload.users;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.results)) return payload.results;
  return [];
};

const Users = () => {
  const navigate = useNavigate();
  const location = useLocation();

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [deleteError, setDeleteError] = useState("");
  const [archiveWarning, setArchiveWarning] = useState(null); // { id, totalCount, activeCount, message }
  const [showArchived, setShowArchived] = useState(false);

  const fallbackRows = useMemo(
    () => [
      {
        id: "demo-1",
        name: "OceanGate Logistics Ltd",
        email: "ops@oceangate.co.uk",
        phone: "+44 20 8801 9900",
        type: "Shipper",
        accountType: "Business",
        country: "United Kingdom",
        city: "London",
        postcode: "EC1A 1BB",
        address: "1 Example Street, London",
        notes: "Demo record",
        status: "active",
        registered: "2024-01-08",
      },
      {
        id: "demo-2",
        name: "Global Tech Supplies Inc.",
        email: "contact@globaltechsupplies.com",
        phone: "+1 415 227 9002",
        type: "Shipper",
        accountType: "Business",
        country: "United States",
        city: "San Francisco",
        postcode: "94105",
        address: "10 Market Street, San Francisco",
        notes: "Demo record",
        status: "active",
        registered: "2023-12-18",
      },
    ],
    []
  );

  const fetchUsers = async () => {
    setLoading(true);
    setLoadError("");
    setDeleteError("");

    try {
      const token = localStorage.getItem("token");

      if (!token) {
        setLoadError("Please log in to view users.");
        navigate(`/login?redirect=${encodeURIComponent(location.pathname)}`);
        setLoading(false);
        return;
      }

      const res = await fetch(`${USERS_API}${showArchived ? "?archived=true" : ""}`, {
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
        throw new Error(data?.message || "Failed to load users");
      }

      const list = pickUsersArray(data);

      const mapped = list.map((user, index) => {
        const id = user._id || user.id || `${index + 1}`;
        const name = user.fullname || user.name || "—";

        return {
          id,
          name,
          email: user.email || "—",
          phone: user.phone || "—",
          type: user.role || "N/A",
          accountType: user.accountType || "",
          country: user.country || "",
          city: user.city || "",
          postcode: user.postcode || "",
          address: user.address || "",
          notes: user.notes || "",
          status: normalizeStatus(user.status),
          registered: user.createdAt
            ? new Date(user.createdAt).toISOString().slice(0, 10)
            : "",
        };
      });

      // If backend returns empty, show "No users found" instead of demo
      setRows(mapped);
    } catch (err) {
      console.error(err);
      setLoadError(err.message || "Something went wrong loading users.");
      // Only use fallback if the API failed (not merely empty)
      setRows(fallbackRows);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchUsers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showArchived]);

  const handleView = (id) => {
    if (!id) return;
    navigate(`/users/${id}`);
  };

  const handleEdit = (id) => {
    if (!id) return;
    navigate(`/users/${id}/edit`);
  };

  const handleDelete = async (id) => {
    if (showArchived) {
      if (!window.confirm("Permanently delete this customer? This cannot be undone.")) return;
      const token = localStorage.getItem("token");
      const url = USERS_API + "/" + id + "?force=true&hard=true";
      try {
        const res = await fetch(url, {
          method: "DELETE",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        });
        const data = await res.json().catch(() => ({}));
        if (data.ok) setRows((prev) => prev.filter((row) => row.id !== id));
        else setDeleteError(data.message || "Failed to permanently delete.");
      } catch (err) {
        setDeleteError(err.message || "Something went wrong.");
      }
      return;
    }
    if (!window.confirm("Are you sure you want to delete this user?")) return;

    setDeleteError("");

    try {
      const token = localStorage.getItem("token");

      if (!token) {
        setDeleteError("Please log in to delete users.");
        navigate(`/login?redirect=${encodeURIComponent(location.pathname)}`);
        return;
      }

      const res = await fetch(`${USERS_API}/${id}`, {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
      });

      if (res.status === 401) {
        setDeleteError("Your session has expired. Please log in again.");
        localStorage.removeItem("token");
        localStorage.removeItem("user");
        navigate(`/login?redirect=${encodeURIComponent(location.pathname)}`);
        return;
      }

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(data?.message || "Failed to delete user");
      }

      // Customer has shipments: backend asks for confirmation first
      if (data?.warning) {
        setArchiveWarning({ id, ...data });
        return;
      }

      setRows((prev) => prev.filter((row) => row.id !== id));
    } catch (err) {
      console.error(err);
      setDeleteError(err.message || "Something went wrong deleting the user.");
    }
  };

  // Archive even though the customer has shipments ("Archive anyway")
  const doArchive = async (id, force = false) => {
    setDeleteError("");
    try {
      const token = localStorage.getItem("token");
      const res = await fetch(`${USERS_API}/${id}${force ? "?force=true" : ""}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data?.message || "Failed to archive customer.");
      }
      setArchiveWarning(null);
      setRows((prev) => prev.filter((row) => row.id !== id));
    } catch (err) {
      setArchiveWarning(null);
      setDeleteError(err.message || "Something went wrong archiving the customer.");
    }
  };

  const handleRestore = async (id) => {
    if (!window.confirm("Restore this user to active?")) return;
    try {
      const token = localStorage.getItem("token");
      const res = await fetch(`${USERS_API}/${id}/restore`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (data.ok) setRows((prev) => prev.filter((row) => row.id !== id));
      else setDeleteError(data.message || "Failed to restore.");
    } catch (err) {
      setDeleteError(err.message || "Something went wrong.");
    }
  };

  const columns = useMemo(
    () => [
      {
        field: "name",
        headerName: "Customer",
        flex: 1.6,
        minWidth: 220,
        renderCell: (params) => (
          <div className="flex flex-col justify-center h-full leading-tight py-1 min-w-0">
            <span className="font-semibold text-[#1A2930] truncate">
              {params.value}
            </span>
            <span className="text-[11px] text-gray-500 truncate">
              {params.row.email}
            </span>
          </div>
        ),
      },
      { field: "phone", headerName: "Phone", width: 150 },
      {
        field: "location",
        headerName: "Location",
        flex: 0.8,
        minWidth: 130,
        valueGetter: (value, row) =>
          [row.city, row.country].filter(Boolean).join(", ") || "—",
      },
      {
        field: "status",
        headerName: "Status",
        width: 120,
        renderCell: (params) => (
          <div className="flex items-center h-full">
            <span
              className={`px-2 py-1 rounded-full text-xs font-semibold leading-tight ${getStatusClasses(
                params.value
              )}`}
            >
              {statusLabel(params.value)}
            </span>
          </div>
        ),
      },
      { field: "registered", headerName: "Registered", width: 115 },
      {
        field: "actions",
        headerName: "Actions",
        width: 230,
        sortable: false,
        filterable: false,
        renderCell: (params) => {
          const userId = params.row.id;

          return (
            <div className="flex items-center h-full gap-2">
              <button
                onClick={() => handleView(userId)}
                className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold bg-[#1A2930] text-white hover:bg-[#243746] transition"
              >
                <FaEye className="text-white" />
                View
              </button>

              {!showArchived && (
                <button
                  onClick={() => handleEdit(userId)}
                  className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold bg-[#FFA500] text-[#1A2930] hover:bg-[#ffb733] transition"
                >
                  <FaEdit />
                  Edit
                </button>
              )}

              {showArchived && (
                <button
                  onClick={() => handleRestore(userId)}
                  className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold bg-green-600 text-white hover:bg-green-700 transition"
                >
                  <FaUndo className="text-white" />
                  Restore
                </button>
              )}
              <button
                onClick={() => handleDelete(userId)}
                className="flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold bg-[#E53935] text-white hover:bg-[#c62828] transition"
              >
                <FaTrash className="text-white" />
                {showArchived ? "Perm. Delete" : "Delete"}
              </button>
            </div>
          );
        },
      },
    ],
    [showArchived, handleDelete, handleEdit, handleView, handleRestore]
  );

  return (
    <div className="bg-[#D9D9D9] rounded-md p-3 sm:p-5 lg:p-[20px]">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-4">
        <div className="flex items-center gap-2">
          <h1 className="text-[18px] sm:text-[20px] font-semibold">
            {showArchived ? "Archived Users" : "All Users"}
          </h1>
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            onClick={() => setShowArchived((p) => !p)}
            className={`px-4 py-2.5 rounded-md text-sm font-semibold border transition ${
              showArchived
                ? "bg-amber-500 text-white border-amber-500 hover:bg-amber-600"
                : "bg-white text-gray-600 border-gray-300 hover:bg-gray-50"
            }`}
          >
            {showArchived ? "← Active users" : "Show archived"}
          </button>
          {!showArchived && (
            <Link to="/newuser" className="w-full sm:w-auto">
              <button className="w-full sm:w-auto bg-[#1A2930] text-white px-4 py-2.5 rounded-md hover:bg-[#FFA500] hover:text-black transition font-semibold">
                New User
              </button>
            </Link>
          )}
        </div>
      </div>

      {loadError && (
        <div className="mb-3 px-4 py-2 rounded-md bg-red-100 text-red-800 text-sm border border-red-300">
          {loadError}
        </div>
      )}

      {/* Archive warning modal */}
      {archiveWarning && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center flex-shrink-0">
                <svg className="w-5 h-5 text-amber-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
                </svg>
              </div>
              <div>
                <p className="font-semibold text-gray-900">Archive customer?</p>
                <p className="text-xs text-gray-500 mt-0.5">This action can be undone from the customer record.</p>
              </div>
            </div>
            <p className="text-sm text-gray-700 mb-2">{archiveWarning.message}</p>
            {archiveWarning.activeCount > 0 && (
              <p className="text-xs text-amber-600 font-semibold mb-4">
                ⚠ {archiveWarning.activeCount} shipment{archiveWarning.activeCount !== 1 ? "s" : ""} currently active — archiving will not affect them but they will no longer be linked to an active customer account.
              </p>
            )}
            <div className="flex gap-3 justify-end">
              <button
                onClick={() => setArchiveWarning(null)}
                className="px-4 py-2 rounded-lg text-sm border border-gray-300 text-gray-600 hover:bg-gray-50 transition"
              >
                Cancel
              </button>
              <button
                onClick={() => doArchive(archiveWarning.id, true)}
                className="px-4 py-2 rounded-lg text-sm bg-amber-500 text-white font-semibold hover:bg-amber-600 transition"
              >
                Archive anyway
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteError && (
        <div className="mb-3 px-4 py-2 rounded-md bg-red-100 text-red-800 text-sm border border-red-300">
          {deleteError}
        </div>
      )}

      {/* MOBILE: Card list */}
      <div className="grid gap-3 lg:hidden">
        {rows.length === 0 ? (
          <div className="bg-white rounded-md p-4 shadow-md text-sm text-gray-600">
            No users found.
          </div>
        ) : (
          rows.map((row) => (
            <div
              key={row.id}
              className="bg-white rounded-md p-4 shadow-md border border-slate-100"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 break-words">
                    {row.name || "—"}
                  </div>
                  <div className="text-xs text-slate-500 mt-1 break-words">
                    {row.email || "—"}
                  </div>
                </div>

                <span
                  className={`shrink-0 px-2 py-1 rounded-full text-xs font-semibold leading-tight ${getStatusClasses(
                    row.status
                  )}`}
                >
                  {statusLabel(row.status)}
                </span>
              </div>

              <div className="mt-3 grid gap-2 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500 text-xs">Phone</span>
                  <span className="text-slate-900 text-sm font-medium text-right break-words">
                    {row.phone || "—"}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500 text-xs">Type</span>
                  <span className="text-slate-900 text-sm font-medium text-right break-words">
                    {row.type || "—"}{" "}
                    {row.accountType ? `(${row.accountType})` : ""}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500 text-xs">Location</span>
                  <span className="text-slate-900 text-sm font-medium text-right break-words">
                    {[row.city, row.country].filter(Boolean).join(", ") || "—"}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500 text-xs">Registered</span>
                  <span className="text-slate-900 text-sm font-medium text-right">
                    {row.registered || "—"}
                  </span>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2">
                <button
                  onClick={() => handleView(row.id)}
                  className="flex items-center justify-center gap-1 px-2 py-2 rounded-md text-xs font-semibold bg-[#1A2930] text-white hover:bg-[#243746] transition"
                >
                  <FaEye className="text-white" />
                  View
                </button>

                <button
                  onClick={() => handleEdit(row.id)}
                  className="flex items-center justify-center gap-1 px-2 py-2 rounded-md text-xs font-semibold bg-[#FFA500] text-[#1A2930] hover:bg-[#ffb733] transition"
                >
                  <FaEdit />
                  Edit
                </button>

                <button
                  onClick={() => handleDelete(row.id)}
                  className="flex items-center justify-center gap-1 px-2 py-2 rounded-md text-xs font-semibold bg-[#E53935] text-white hover:bg-[#c62828] transition"
                >
                  <FaTrash className="text-white" />
                  Delete
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* DESKTOP: DataGrid */}
      <div className="hidden lg:block bg-white rounded-md p-4 shadow-md">
        <DataGrid
          rows={rows}
          columns={columns}
          autoHeight
          rowHeight={60}
          loading={loading}
          disableRowSelectionOnClick
          onRowDoubleClick={(params) => handleView(params.row.id)}
          pageSizeOptions={[10, 25, 50]}
          initialState={{
            pagination: { paginationModel: { pageSize: 25, page: 0 } },
            sorting: { sortModel: [{ field: "name", sort: "asc" }] },
          }}
        />
      </div>
    </div>
  );
};

export default Users;
