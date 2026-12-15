import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useNavigate, useLocation } from "react-router-dom";
import { authRequest } from "../requestMethods";
import DocLink from "../components/DocLink";
import DuplicateBookingPanel from "../components/DuplicateBookingPanel";
import BookingOpsPanel from "../components/BookingOpsPanel";
import ContainerChecklistPanel from "../components/ContainerChecklistPanel";
import JobMoneyPanel from "../components/JobMoneyPanel";
import CustomsDocsPanel from "../components/CustomsDocsPanel";
import SimilarJobsPanel from "../components/SimilarJobsPanel";
import ChangeCustomerControl from "../components/ChangeCustomerControl";
import ShipmentProgressPanel from "../components/ShipmentProgressPanel";
import PortPicker from "../components/PortPicker";

const STATUS_OPTIONS = [
  "request_received",
  "under_review",
  "quoted",
  "customer_requested_changes",
  "customer_approved",
  "pending",
  "booked",
  "at_origin_yard",
  "loaded",
  "sailed",
  "arrived",
  "cleared",
  "delivered",
  "cancelled",
];

const CARGO_TYPE_OPTIONS = ["vehicle", "container", "lcl"];

const SERVICE_TYPE_OPTIONS = [
  { value: "sea_freight", label: "Sea freight" },
  { value: "air_freight", label: "Air freight" },
];

// payment status options
const PAYMENT_STATUS_OPTIONS = [
  { value: "unpaid", label: "Unpaid" },
  { value: "part_paid", label: "Part paid" },
  { value: "paid", label: "Paid" },
  { value: "on_account", label: "On account" },
];

const MODE_OPTIONS = {
  sea_freight: [
    { value: "roro", label: "RoRo – vehicle shipment" },
    { value: "fcl", label: "FCL – full container" },
    { value: "lcl", label: "LCL – shared container" },
  ],
  air_freight: [
    { value: "air_general", label: "Air freight – general cargo" },
    { value: "air_docs", label: "Air freight – secure documents" },
  ],
};

// ---------- MODE MAPPERS (backend <-> UI) ----------
const backendModeToUiMode = (serviceType, backendMode) => {
  const mode = (backendMode || "").toLowerCase();

  if (serviceType === "air_freight") {
    return mode.includes("doc") ? "air_docs" : "air_general";
  }

  if (mode === "roro") return "roro";
  if (mode === "container") return "fcl";
  if (mode === "lcl") return "lcl";
  return "roro";
};

const uiModeToBackendMode = (serviceType, uiMode) => {
  if (serviceType === "sea_freight") {
    if (uiMode === "roro") return "RoRo";
    if (uiMode === "lcl") return "LCL";
    return "Container";
  }

  if (serviceType === "air_freight") {
    if (uiMode === "air_docs") return "Documents";
    return "Air";
  }

  return "Container";
};

const formatStatusLabel = (status) => {
  if (!status) return "";
  return status
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
};

const getStatusClasses = (status) => {
  switch (status) {
    // Request / Quote pipeline
    case "request_received":
      return "bg-[#1A2930]/10 text-[#1A2930] border border-[#1A2930]/25";
    case "under_review":
      return "bg-blue-100 text-blue-800 border border-blue-200";
    case "quoted":
      return "bg-indigo-100 text-indigo-800 border border-indigo-200";
    case "customer_requested_changes":
      return "bg-amber-100 text-amber-800 border border-amber-200";
    case "customer_approved":
      return "bg-emerald-100 text-emerald-800 border border-emerald-200";

    // Operational
    case "pending":
      return "bg-gray-100 text-gray-700 border border-gray-300";
    case "booked":
      return "bg-[#FFA500]/10 text-[#FFA500] border border-[#FFA500]/40";
    case "at_origin_yard":
      return "bg-blue-100 text-blue-700 border border-blue-300";
    case "loaded":
    case "sailed":
      return "bg-indigo-100 text-indigo-700 border border-indigo-300";
    case "arrived":
    case "cleared":
      return "bg-emerald-100 text-emerald-700 border border-emerald-300";
    case "delivered":
      return "bg-green-100 text-green-700 border border-green-300";
    case "cancelled":
      return "bg-red-100 text-red-700 border border-red-300";
    default:
      return "bg-gray-100 text-gray-700 border border-gray-300";
  }
};

const formatServiceLabelShort = (serviceType) => {
  switch (serviceType) {
    case "sea_freight":
      return "Sea Freight";
    case "air_freight":
      return "Air Freight";
    default:
      return "";
  }
};

const formatModeBadge = (mode) => {
  switch (mode) {
    case "roro":
      return "RoRo · Vehicles";
    case "fcl":
      return "FCL · Full container";
    case "lcl":
      return "LCL · Shared container";
    case "air_general":
      return "Air · General cargo";
    case "air_docs":
      return "Air · Secure documents";
    default:
      return "";
  }
};

// ---------- Small UI helpers (mobile-first) ----------
const Card = ({ title, children, right }) => (
  <div className="bg-white rounded-md p-4 shadow-sm space-y-3">
    <div className="flex items-start justify-between gap-4">
      <h2 className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">
        {title}
      </h2>
      {right ? <div>{right}</div> : null}
    </div>
    {children}
  </div>
);

const Section = ({ title, subtitle, open, onToggle, children }) => (
  <div className="bg-white rounded-md shadow-sm">
    <button
      type="button"
      onClick={onToggle}
      className="w-full flex items-start justify-between gap-4 px-4 py-3 text-left border-b border-slate-100"
    >
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">
          {title}
        </h3>
        {subtitle ? (
          <p className="text-[11px] text-gray-500 mt-1">{subtitle}</p>
        ) : null}
      </div>
      <span className="text-xs font-semibold text-[#1A2930]">
        {open ? "Hide" : "Show"}
      </span>
    </button>

    {open ? <div className="px-4 pb-4 pt-3">{children}</div> : null}
  </div>
);

const Field = ({ label, children, hint }) => (
  <div className="flex flex-col gap-1">
    <label className="text-xs font-medium text-gray-700">{label}</label>
    {children}
    {hint ? <p className="text-[10px] text-gray-500 mt-0.5">{hint}</p> : null}
  </div>
);

const Input = (props) => (
  <input
    {...props}
    className={`border border-gray-300 rounded px-3 py-2 text-sm w-full bg-white ${
      props.className || ""
    }`}
  />
);

const Select = (props) => (
  <select
    {...props}
    className={`border border-gray-300 rounded px-3 py-2 text-sm w-full bg-white ${
      props.className || ""
    }`}
  />
);

const Textarea = (props) => (
  <textarea
    {...props}
    className={`border border-gray-300 rounded px-3 py-2 text-sm w-full bg-white ${
      props.className || ""
    }`}
  />
);

// ---------- Quote helpers (Admin UI side) ----------
const toMoney = (n) => {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.round(x * 100) / 100;
};

const formatMoney = (amount, currency = "GBP") => {
  const n = Number(amount || 0);
  try {
    return new Intl.NumberFormat("en-GB", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
    }).format(n);
  } catch {
    return `${currency} ${toMoney(n).toFixed(2)}`;
  }
};

const computeUiTotals = (lineItems = []) => {
  const items = Array.isArray(lineItems) ? lineItems : [];
  const clean = items.map((li) => {
    const qty = Number(li.qty ?? 1);
    const unitPrice = Number(li.unitPrice ?? 0);
    const amount =
      li.amount !== undefined && li.amount !== null && li.amount !== ""
        ? Number(li.amount)
        : qty * unitPrice;
    const taxRate = Number(li.taxRate ?? 0);

    const safeQty = Number.isFinite(qty) ? qty : 1;
    const safeUnit = Number.isFinite(unitPrice) ? unitPrice : 0;
    const safeAmount = Number.isFinite(amount) ? amount : safeQty * safeUnit;
    const safeTaxRate = Number.isFinite(taxRate) ? taxRate : 0;

    const tax = (safeAmount * safeTaxRate) / 100;

    return {
      ...li,
      qty: safeQty,
      unitPrice: toMoney(safeUnit),
      amount: toMoney(safeAmount),
      taxRate: safeTaxRate,
      _tax: toMoney(tax),
    };
  });

  const subtotal = toMoney(clean.reduce((s, x) => s + (x.amount || 0), 0));
  const taxTotal = toMoney(clean.reduce((s, x) => s + (x._tax || 0), 0));
  const total = toMoney(subtotal + taxTotal);

  return { subtotal, taxTotal, total };
};

const REQUEST_STATUSES = new Set([
  "request_received",
  "under_review",
  "quoted",
  "customer_requested_changes",
  "customer_approved",
]);

const Shipment = () => {
  const { shipmentId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();

  const [shipment, setShipment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  // Document section state
  const [newDocName, setNewDocName] = useState("");
  const [newDocUrl, setNewDocUrl] = useState("");
  const [newDocFile, setNewDocFile] = useState(null);
  const mobileDocFileInputRef = useRef(null);
  const desktopDocFileInputRef = useRef(null);
  const [docSaving, setDocSaving] = useState(false);
  const [docError, setDocError] = useState("");

  // Quote section state
  const [quoteSaving, setQuoteSaving] = useState(false);
  const [quotePdfBusy, setQuotePdfBusy] = useState(false);
  const [quoteSending, setQuoteSending] = useState(false);
  const [quoteError, setQuoteError] = useState("");
  const [quoteMsg, setQuoteMsg] = useState("");
  const [statusActing, setStatusActing] = useState(false);

  // Mobile section toggles
  const [openService, setOpenService] = useState(true);
  const [openVessel, setOpenVessel] = useState(false);
  const [openParties, setOpenParties] = useState(false);
  const [openCargo, setOpenCargo] = useState(false);
  const [openDocs, setOpenDocs] = useState(false);
  const [openServices, setOpenServices] = useState(false);
  const [openQuote, setOpenQuote] = useState(false);
  const [openFeedback, setOpenFeedback] = useState(false);
  const [feedbackForm, setFeedbackForm] = useState({
    clientName: "",
    clientTitle: "",
    organisation: "",
    email: "",
    context: "",
  });
  const [feedbackSending, setFeedbackSending] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState("");
  const [feedbackError, setFeedbackError] = useState("");
  const [feedbackLink, setFeedbackLink] = useState("");
  const [feedbackLinkCopied, setFeedbackLinkCopied] = useState(false);

  const [form, setForm] = useState({
    // Core identifiers
    referenceNo: "",
    cargoType: "",
    serviceType: "sea_freight",
    mode: "roro",

    // Route & schedule
    originPort: "",
    destinationPort: "",
    status: "pending",
    paymentStatus: "unpaid",
    shippingDate: "",
    eta: "",

    // Shipper
    shipperName: "",
    shipperAddress: "",
    shipperEmail: "",
    shipperPhone: "",
    shipperEori: "",

    // Consignee
    consigneeName: "",
    consigneeAddress: "",
    consigneeEmail: "",
    consigneePhone: "",
    consigneeTin: "",
    pickupDate: "",
    pickupAddress: "",

    // Notify party
    notifyName: "",
    notifyAddress: "",
    notifyEmail: "",
    notifyPhone: "",

    // Vessel / Flight
    vesselName: "",
    vesselVoyage: "",

    // Cargo – generic
    cargoDescription: "",
    cargoWeight: "",

    // Vehicle (RoRo)
    vehicleMake: "",
    vehicleModel: "",
    vehicleYear: "",
    vehicleVin: "",

    // Container
    containerNo: "",
    containerSize: "",
    containerSealNo: "",

    // Repacking / value-added services
    repackingRequired: false,
    repackingNotes: "",
  });

  const [quoteForm, setQuoteForm] = useState({
    currency: "GBP",
    validUntil: "",
    notesToCustomer: "",
    internalNotes: "",
    lineItems: [
      {
        code: "",
        label: "Freight",
        qty: 1,
        unitPrice: 0,
        amount: "",
        taxRate: 0,
      },
    ],
  });

  const handleBack = () => navigate("/shipments");

  const handleChange = (field) => (e) => {
    const value =
      e.target.type === "checkbox" ? e.target.checked : e.target.value;

    setForm((prev) => {
      if (field === "serviceType") {
        const newServiceType = value;
        const firstMode = MODE_OPTIONS[newServiceType]?.[0]?.value || "";
        return { ...prev, serviceType: newServiceType, mode: firstMode };
      }
      return { ...prev, [field]: value };
    });
  };

  // Deep link: #documents / #quote
  useEffect(() => {
    if (location.hash === "#documents") {
      setOpenDocs(true);
      window.setTimeout(() => {
        const el = document.getElementById("documents-anchor");
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 120);
    }

    if (location.hash === "#quote") {
      setOpenQuote(true);
      window.setTimeout(() => {
        const el = document.getElementById("quote-anchor");
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 120);
    }
  }, [location.hash]);

  // ---------------- FETCH EXISTING SHIPMENT (EDIT MODE) ----------------
  useEffect(() => {
    const fetchShipment = async () => {
      try {
        setLoading(true);
        setErrorMsg("");

        const res = await authRequest.get(`/shipments/${shipmentId}`);
        const s = res.data?.shipment || res.data?.data || res.data;

        if (!s) {
          setShipment(null);
          setErrorMsg("Shipment not found.");
          return;
        }

        const inferredServiceType =
          s.serviceType ||
          (s.mode && String(s.mode).toLowerCase().startsWith("air")
            ? "air_freight"
            : "sea_freight");

        const uiMode = backendModeToUiMode(inferredServiceType, s.mode);

        setShipment({ ...s, documents: s.documents || [] });

        setFeedbackForm({
          clientName: s.consignee?.name || s.shipper?.name || "",
          clientTitle: "",
          organisation: s.consignee?.name || s.shipper?.name || "",
          email: s.consignee?.email || s.shipper?.email || "",
          context: [s.serviceType, s.cargo?.description]
            .filter(Boolean)
            .join(" \u2014 "),
        });

        setForm({
          referenceNo: s.referenceNo || "",
          cargoType: s.cargoType || "",
          serviceType: inferredServiceType,
          mode: uiMode,

          originPort: s.ports?.originPort || "",
          destinationPort: s.ports?.destinationPort || "",
          status: s.status || "pending",
          paymentStatus: s.paymentStatus || "unpaid",
          shippingDate: s.shippingDate
            ? new Date(s.shippingDate).toISOString().slice(0, 10)
            : "",
          eta: s.eta ? new Date(s.eta).toISOString().slice(0, 10) : "",
          bookedAt:
            s.bookedAt || s.createdAt
              ? new Date(s.bookedAt || s.createdAt).toISOString().slice(0, 10)
              : "",

          shipperName: s.shipper?.name || "",
          shipperAddress: s.shipper?.address || "",
          shipperEmail: s.shipper?.email || "",
          shipperPhone: s.shipper?.phone || "",
          shipperEori: s.shipper?.eori || "",

          consigneeName: s.consignee?.name || "",
          consigneeAddress: s.consignee?.address || "",
          consigneeEmail: s.consignee?.email || "",
          consigneePhone: s.consignee?.phone || "",
          consigneeTin: s.consignee?.tin || "",
          pickupDate: s.pickup?.date ? new Date(s.pickup.date).toISOString().slice(0, 10) : "",
          pickupAddress: s.pickup?.address || "",

          notifyName: s.notify?.name || "",
          notifyAddress: s.notify?.address || "",
          notifyEmail: s.notify?.email || "",
          notifyPhone: s.notify?.phone || "",

          vesselName: s.vessel?.name || "",
          vesselVoyage: s.vessel?.voyage || "",

          cargoDescription: s.cargo?.description || "",
          cargoWeight: s.cargo?.weight || "",

          vehicleMake: s.cargo?.vehicle?.make || "",
          vehicleModel: s.cargo?.vehicle?.model || "",
          vehicleYear: s.cargo?.vehicle?.year || "",
          vehicleVin: s.cargo?.vehicle?.vin || "",

          containerNo: s.cargo?.container?.containerNo || "",
          containerSize: s.cargo?.container?.size || "",
          containerSealNo: s.cargo?.container?.sealNo || "",

          repackingRequired: s.services?.repacking?.required ?? false,
          repackingNotes: s.services?.repacking?.notes || "",
        });

        // Quote -> Admin UI form
        const q = s.quote || null;
        const quoteLineItems =
          Array.isArray(q?.lineItems) && q.lineItems.length > 0
            ? q.lineItems.map((li) => ({
                code: li.code || "",
                label: li.label || "",
                qty: li.qty ?? 1,
                unitPrice: li.unitPrice ?? 0,
                amount: li.amount ?? "",
                taxRate: li.taxRate ?? 0,
              }))
            : [
                {
                  code: "",
                  label: "Freight",
                  qty: 1,
                  unitPrice: 0,
                  amount: "",
                  taxRate: 0,
                },
              ];

        setQuoteForm({
          currency: q?.currency || "GBP",
          validUntil: q?.validUntil
            ? new Date(q.validUntil).toISOString().slice(0, 10)
            : "",
          notesToCustomer: q?.notesToCustomer || "",
          internalNotes: q?.internalNotes || "",
          lineItems: quoteLineItems,
        });

        // Auto-open quote section if in request pipeline
        if (REQUEST_STATUSES.has(s.status)) {
          setOpenQuote(true);
        }
      } catch (error) {
        console.error(
          "❌ Error fetching shipment:",
          error.response?.data || error,
        );
        setErrorMsg(
          error.response?.data?.message || "Could not load shipment details.",
        );
      } finally {
        setLoading(false);
      }
    };

    if (shipmentId) fetchShipment();
  }, [shipmentId]);

  // ---------------- PAYLOAD BUILDER (single source of truth) ----------------
  const buildUpdatePayload = (override = {}) => {
    const backendMode = uiModeToBackendMode(form.serviceType, form.mode);

    const payload = {
      referenceNo: form.referenceNo || shipment?.referenceNo,
      serviceType: form.serviceType,
      mode: backendMode,
      status: form.status,
      paymentStatus: form.paymentStatus || "unpaid",

      ports: {
        originPort: form.originPort,
        destinationPort: form.destinationPort,
      },

      shipper: {
        name: form.shipperName,
        address: form.shipperAddress,
        email: form.shipperEmail,
        phone: form.shipperPhone,
        eori: form.shipperEori || undefined,
      },
      consignee: {
        name: form.consigneeName,
        address: form.consigneeAddress,
        email: form.consigneeEmail,
        phone: form.consigneePhone,
        tin: form.consigneeTin || undefined,
      },
      ...(form.pickupDate || form.pickupAddress || shipment?.pickup
        ? {
            pickup: {
              ...(shipment?.pickup || {}),
              date: form.pickupDate || undefined,
              address: form.pickupAddress || "",
            },
          }
        : {}),
      notify: {
        name: form.notifyName,
        address: form.notifyAddress,
        email: form.notifyEmail,
        phone: form.notifyPhone,
      },
      vessel: {
        name: form.vesselName,
        voyage: form.vesselVoyage,
      },
      shippingDate: form.shippingDate
        ? new Date(form.shippingDate)
        : shipment?.shippingDate,
      eta: form.eta ? new Date(form.eta) : shipment?.eta,
      // Only send the booking date when it was changed (keeps the time on untouched records)
      ...(form.bookedAt &&
      form.bookedAt !==
        new Date(shipment?.bookedAt || shipment?.createdAt || 0).toISOString().slice(0, 10)
        ? { bookedAt: form.bookedAt }
        : {}),

      cargo: {
        description: form.cargoDescription,
        weight: form.cargoWeight,
        vehicle: {
          make: form.vehicleMake,
          model: form.vehicleModel,
          year: form.vehicleYear,
          vin: form.vehicleVin,
        },
        container: {
          containerNo: form.containerNo,
          size: form.containerSize,
          sealNo: form.containerSealNo,
        },
      },
      services: {
        repacking: {
          required: form.repackingRequired,
          notes: form.repackingNotes,
        },
      },
      ...override,
    };

    if (form.cargoType) payload.cargoType = form.cargoType;
    return payload;
  };

  // ---------------- SAVE / UPDATE BOOKING ----------------
  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!shipmentId || !shipment) return;

    try {
      setSaving(true);
      setErrorMsg("");

      const payload = buildUpdatePayload();

      const res = await authRequest.put(`/shipments/${shipmentId}`, payload);
      const updated = res.data?.shipment || res.data?.data || res.data;

      setShipment((prev) => ({ ...(prev || {}), ...(updated || {}) }));

      alert("Shipment updated successfully.");
    } catch (error) {
      console.error(
        "❌ Error updating shipment:",
        error.response?.data || error,
      );
      setErrorMsg(
        error.response?.data?.message || "Failed to update this shipment.",
      );
    } finally {
      setSaving(false);
    }
  };

  // ---------------- QUICK STATUS ACTIONS (Option B) ----------------
  const quickSetStatus = async (nextStatus, opts = {}) => {
    if (!shipmentId || !shipment) return;

    try {
      setStatusActing(true);
      setErrorMsg("");
      setQuoteError("");
      setQuoteMsg("");

      // Keep form in sync immediately (UI feedback)
      setForm((p) => ({ ...p, status: nextStatus }));

      const payload = buildUpdatePayload({ status: nextStatus });

      const res = await authRequest.put(`/shipments/${shipmentId}`, payload);
      const updated = res.data?.shipment || res.data?.data || res.data;

      if (updated) {
        setShipment((prev) => ({ ...(prev || {}), ...(updated || {}) }));
        if (updated?.status) setForm((p) => ({ ...p, status: updated.status }));
      }

      setQuoteMsg(
        opts?.successMsg ||
          `Status updated to ${formatStatusLabel(nextStatus)}.`,
      );
    } catch (err) {
      console.error("❌ Error updating status:", err?.response?.data || err);

      // revert to current shipment status if possible
      const fallback = shipment?.status || form.status;
      setForm((p) => ({ ...p, status: fallback }));

      setQuoteError(
        err?.response?.data?.message ||
          "Failed to update status. Please try again.",
      );
    } finally {
      setStatusActing(false);
    }
  };

  // ---------------- DOCUMENTS: ADD / MANAGE ----------------
  const handleAddDocument = async () => {
    if (!shipmentId) return;

    if (!newDocName.trim() || !newDocUrl.trim()) {
      setDocError("Please provide both a document name and a file URL.");
      return;
    }

    try {
      setDocSaving(true);
      setDocError("");

      const res = await authRequest.post(`/shipments/${shipmentId}/documents`, {
        name: newDocName.trim(),
        fileUrl: newDocUrl.trim(),
      });

      const docs = res.data?.data || [];

      setShipment((prev) => ({ ...(prev || {}), documents: docs }));
      setNewDocName("");
      setNewDocUrl("");
    } catch (error) {
      console.error("❌ Error adding document:", error.response?.data || error);
      setDocError(
        error.response?.data?.message ||
          "Failed to add document to this shipment.",
      );
    } finally {
      setDocSaving(false);
    }
  };

  const handleUploadDocument = async (inputRef) => {
    try {
      if (!shipmentId) {
        setDocError("Shipment not found.");
        return;
      }

      if (!newDocFile) {
        inputRef?.current?.click();
        return;
      }

      setDocError("");
      setDocSaving(true);

      const formData = new FormData();
      formData.append("file", newDocFile);
      formData.append("name", newDocName || "");

      const res = await authRequest.post(
        `/shipments/${shipmentId}/documents/upload`,
        formData,
        {
          headers: {
            "Content-Type": "multipart/form-data",
          },
        },
      );

      const docs = res?.data?.data || [];

      setShipment((prev) => ({ ...(prev || {}), documents: docs }));

      setNewDocFile(null);
      setNewDocName("");
      setNewDocUrl("");

      if (mobileDocFileInputRef?.current) {
        mobileDocFileInputRef.current.value = "";
      }

      if (desktopDocFileInputRef?.current) {
        desktopDocFileInputRef.current.value = "";
      }
    } catch (err) {
      console.error("❌ Error uploading document:", err.response?.data || err);

      setDocError(err?.response?.data?.message || "Failed to upload document.");

      // 🔧 Reset selected file (critical fix)
      setNewDocFile(null);

      // 🔧 Reset file inputs (prevents repeated error loop)
      if (mobileDocFileInputRef?.current) {
        mobileDocFileInputRef.current.value = "";
      }

      if (desktopDocFileInputRef?.current) {
        desktopDocFileInputRef.current.value = "";
      }
    } finally {
      setDocSaving(false);
    }
  };

  // ---------------- QUOTE: UI handlers ----------------
  const handleDownloadQuotePdf = async () => {
    setQuotePdfBusy(true);
    try {
      const token = localStorage.getItem("token");
      const res = await fetch(
        `${import.meta.env.VITE_API_BASE_URL}/api/v1/shipments/${shipment._id}/quote/pdf`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) throw new Error("Failed to generate PDF");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `ELX-Quote-${shipment.referenceNo || shipment._id}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      alert(err.message || "PDF download failed");
    } finally {
      setQuotePdfBusy(false);
    }
  };

  const quoteTotals = useMemo(() => {
    return computeUiTotals(quoteForm.lineItems);
  }, [quoteForm.lineItems]);

  const setQuoteField = (field) => (e) => {
    const val = e.target.value;
    setQuoteForm((prev) => ({ ...prev, [field]: val }));
  };

  const updateQuoteItem = (idx, field, value) => {
    setQuoteForm((prev) => {
      const items = Array.isArray(prev.lineItems) ? [...prev.lineItems] : [];
      const current = items[idx] || {};
      items[idx] = { ...current, [field]: value };
      return { ...prev, lineItems: items };
    });
  };

  // From the price guide: drop the suggested price in as a quote line
  // (fills the first line if it's still blank)
  const addGuidePriceLine = (price) => {
    const line = {
      code: "FREIGHT",
      label: isAir ? "Air freight, customs clearance & delivery" : "Freight & clearance",
      qty: 1,
      unitPrice: price,
      amount: price,
      taxRate: 0,
    };
    setQuoteForm((prev) => {
      const items = Array.isArray(prev.lineItems) ? [...prev.lineItems] : [];
      const blank = (li) => !String(li?.label || "").trim() && !Number(li?.unitPrice) && !Number(li?.amount);
      if (items.length && blank(items[0])) items[0] = line;
      else items.push(line);
      return { ...prev, lineItems: items };
    });
  };

  const addQuoteItem = () => {
    setQuoteForm((prev) => ({
      ...prev,
      lineItems: [
        ...(Array.isArray(prev.lineItems) ? prev.lineItems : []),
        { code: "", label: "", qty: 1, unitPrice: 0, amount: "", taxRate: 0 },
      ],
    }));
  };

  const removeQuoteItem = (idx) => {
    setQuoteForm((prev) => {
      const items = Array.isArray(prev.lineItems) ? [...prev.lineItems] : [];
      if (items.length <= 1) return prev; // keep at least one row
      items.splice(idx, 1);
      return { ...prev, lineItems: items };
    });
  };

  const validateQuoteDraft = () => {
    const items = Array.isArray(quoteForm.lineItems) ? quoteForm.lineItems : [];
    const ok = items.some((li) => String(li.label || "").trim());
    if (!ok) return "Quote must contain at least one line item label.";
    if (!form.shipperEmail)
      return "Shipper email is missing (needed to send quote).";
    return "";
  };

  // ✅ FIXED: returns boolean so send flow can stop safely
  const handleSaveQuoteDraft = async () => {
    if (!shipmentId) return false;

    setQuoteMsg("");
    setQuoteError("");

    const vErr = validateQuoteDraft();
    if (vErr) {
      setQuoteError(vErr);
      return false;
    }

    try {
      setQuoteSaving(true);

      const payload = {
        quote: {
          currency: String(quoteForm.currency || "GBP").trim() || "GBP",
          validUntil: quoteForm.validUntil
            ? new Date(quoteForm.validUntil)
            : undefined,
          notesToCustomer: quoteForm.notesToCustomer || "",
          internalNotes: quoteForm.internalNotes || "",
          lineItems: (quoteForm.lineItems || []).map((li) => ({
            code: li.code || "",
            label: li.label || "",
            qty: Number(li.qty ?? 1),
            unitPrice: Number(li.unitPrice ?? 0),
            amount:
              li.amount === "" || li.amount === null || li.amount === undefined
                ? undefined
                : Number(li.amount),
            taxRate: Number(li.taxRate ?? 0),
          })),
        },
      };

      const res = await authRequest.patch(
        `/shipments/${shipmentId}/quote`,
        payload,
      );
      const updated = res.data?.shipment || res.data?.data || res.data;

      if (updated)
        setShipment((prev) => ({ ...(prev || {}), ...(updated || {}) }));

      // If backend bumped status from request_received -> under_review, reflect in local form
      const newStatus = updated?.status;
      if (newStatus) setForm((p) => ({ ...p, status: newStatus }));

      setQuoteMsg("Quote draft saved.");
      return true;
    } catch (err) {
      console.error("❌ Error saving quote:", err?.response?.data || err);
      setQuoteError(
        err?.response?.data?.message || "Failed to save quote draft.",
      );
      return false;
    } finally {
      setQuoteSaving(false);
    }
  };

  // ✅ FIXED: stop if save fails + use backend status if returned
  const handleSendQuoteEmail = async () => {
    if (!shipmentId) return;

    setQuoteMsg("");
    setQuoteError("");

    const vErr = validateQuoteDraft();
    if (vErr) {
      setQuoteError(vErr);
      return;
    }

    // Best UX: ensure latest draft saved before sending
    const ok = await handleSaveQuoteDraft();
    if (!ok) return;

    try {
      setQuoteSending(true);

      const res = await authRequest.post(
        `/shipments/${shipmentId}/quote/send`,
        {
          // optional override: toEmail
        },
      );

      const updated = res.data?.shipment || res.data?.data || res.data;
      if (updated)
        setShipment((prev) => ({ ...(prev || {}), ...(updated || {}) }));

      const newStatus = updated?.status || "quoted";
      setForm((p) => ({ ...p, status: newStatus }));
      setQuoteMsg(
        `Quote emailed successfully. Status set to ${String(
          newStatus,
        ).toUpperCase()}.`,
      );
    } catch (err) {
      console.error("❌ Error sending quote:", err?.response?.data || err);
      setQuoteError(err?.response?.data?.message || "Failed to email quote.");
    } finally {
      setQuoteSending(false);
    }
  };

  const handleFeedbackChange = (field) => (e) => {
    setFeedbackForm((prev) => ({ ...prev, [field]: e.target.value }));
  };

  const handleRequestFeedback = async () => {
    if (!shipmentId) return;

    setFeedbackMsg("");
    setFeedbackError("");
    setFeedbackLink("");
    setFeedbackLinkCopied(false);

    if (!feedbackForm.clientName || !feedbackForm.organisation || !feedbackForm.email) {
      setFeedbackError("Name, organisation and email are all required.");
      return;
    }

    try {
      setFeedbackSending(true);

      const res = await authRequest.post("/feedback/request", {
        source: "shipment",
        shipmentId,
        clientName: feedbackForm.clientName,
        clientTitle: feedbackForm.clientTitle,
        organisation: feedbackForm.organisation,
        email: feedbackForm.email,
        context: feedbackForm.context,
      });

      setFeedbackMsg(`Feedback request emailed to ${feedbackForm.email}.`);
      setFeedbackLink(res.data?.link || "");
    } catch (err) {
      console.error("\u274c Error requesting feedback:", err?.response?.data || err);
      setFeedbackError(
        err?.response?.data?.message || "Failed to send feedback request.",
      );
    } finally {
      setFeedbackSending(false);
    }
  };

  const handleCopyFeedbackLink = async () => {
    if (!feedbackLink) return;
    try {
      await navigator.clipboard.writeText(feedbackLink);
      setFeedbackLinkCopied(true);
      setTimeout(() => setFeedbackLinkCopied(false), 2000);
    } catch (err) {
      console.error(err);
      setFeedbackError("Could not copy link — your browser may be blocking clipboard access.");
    }
  };

  const isSea = form.serviceType === "sea_freight";
  const isAir = form.serviceType === "air_freight" || /air|documents/i.test(String(form.mode || ""));

  // Quotes, confirmations and status emails go to the paying customer
  // (e.g. the university's procurement contact), never the UK shipper.
  const payerAccount = shipment?.customer && typeof shipment.customer === "object" ? shipment.customer : null;
  const payerContactEmail = payerAccount?.contactPerson?.email || "";
  const payerRecipient = payerAccount
    ? [
        payerContactEmail
          ? `${payerAccount.contactPerson?.name || payerAccount.fullname} <${payerContactEmail}>`
          : `${payerAccount.fullname || "Customer"} <${payerAccount.email || "no email"}>`,
        payerContactEmail && payerAccount.email && payerContactEmail.toLowerCase() !== payerAccount.email.toLowerCase()
          ? `cc ${payerAccount.email}`
          : "",
      ]
        .filter(Boolean)
        .join(" · ")
    : "— (no customer account)";
  const isDocs = form.mode === "air_docs";
  const isRoRo = form.mode === "roro" || form.cargoType === "vehicle";
  const isContainerMode =
    form.mode === "fcl" ||
    form.mode === "lcl" ||
    form.cargoType === "container" ||
    form.cargoType === "lcl";

  const currentModeOptions = MODE_OPTIONS[form.serviceType] || [];
  const quoteCurrency = quoteForm.currency || "GBP";
  const sentAt = shipment?.quote?.sentAt
    ? new Date(shipment.quote.sentAt).toLocaleString("en-GB")
    : "";
  const quoteVersion = shipment?.quote?.version || 0;

  const latestQuoteChangeRequest = useMemo(() => {
    const events = Array.isArray(shipment?.trackingEvents)
      ? [...shipment.trackingEvents]
      : [];

    return events
      .reverse()
      .find(
        (event) =>
          event?.status === "customer_requested_changes" &&
          String(event?.meta?.message || "").trim(),
      );
  }, [shipment]);

  // ----- Option B gating -----
  const isRequestPipeline = REQUEST_STATUSES.has(form.status);
  const isQuotedStage =
    form.status === "quoted" || form.status === "customer_requested_changes";
  const isApprovedStage = form.status === "customer_approved";
  const isBookedStage = form.status === "booked";

  const canMarkApproved =
    !statusActing && !saving && !quoteSending && !quoteSaving && isQuotedStage;
  const canConfirmBooking =
    !statusActing &&
    !saving &&
    !quoteSending &&
    !quoteSaving &&
    isApprovedStage;

  if (loading) {
    return (
      <div className="bg-[#D9D9D9] p-3 sm:p-5 lg:m-[30px] lg:p-[20px] rounded-md">
        <button
          onClick={handleBack}
          className="mb-4 inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#FFA500] transition"
        >
          ← Back to all shipments
        </button>
        <p className="text-sm text-gray-700">Loading shipment details...</p>
      </div>
    );
  }

  if (!shipment) {
    return (
      <div className="bg-[#D9D9D9] p-3 sm:p-5 lg:m-[30px] lg:p-[20px] rounded-md">
        <button
          onClick={handleBack}
          className="mb-4 inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#FFA500] transition"
        >
          ← Back to all shipments
        </button>
        <p className="text-sm text-red-600">
          {errorMsg || "Shipment not found."}
        </p>
      </div>
    );
  }

  return (
    <div className="bg-[#D9D9D9] rounded-md p-3 sm:p-5 lg:m-[30px] lg:p-[20px] space-y-4 font-montserrat">
      {/* Top bar (mobile-first stack) */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <button
            onClick={handleBack}
            className="shrink-0 inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#FFA500] transition"
          >
            ← Back
          </button>

          <div>
            <h1 className="text-[18px] sm:text-[20px] font-semibold text-[#1A2930]">
              Admin booking – Shipment
            </h1>
            <p className="text-xs text-gray-600 mt-1 font-mono">
              {form.referenceNo}
            </p>
            {shipment ? (
              <ChangeCustomerControl
                shipment={shipment}
                onChanged={({ customer, customerChanges }) =>
                  setShipment((prev) => ({ ...(prev || {}), customer, customerChanges }))
                }
              />
            ) : null}

            <div className="flex flex-wrap items-center gap-2 mt-2 text-[10px]">
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#1A2930] text-white">
                {formatServiceLabelShort(form.serviceType)}
              </span>

              {form.mode ? (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#FFA500]/15 text-[#1A2930] border border-[#FFA500]/40">
                  {formatModeBadge(form.mode)}
                </span>
              ) : null}

              {form.repackingRequired ? (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  Repacking requested
                </span>
              ) : null}

              {isDocs ? (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                  Secure documents
                </span>
              ) : null}

              {shipment?.quote?.total ? (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200">
                  Quote:{" "}
                  {formatMoney(
                    shipment.quote.total,
                    shipment.quote.currency || "GBP",
                  )}
                </span>
              ) : null}
            </div>
            {latestQuoteChangeRequest ? (
              <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-4 py-3">
                <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-semibold text-amber-900">
                      Customer requested quote changes
                    </p>
                    <p className="mt-1 text-sm text-amber-800">
                      {latestQuoteChangeRequest.meta.message}
                    </p>
                  </div>

                  <p className="text-xs text-amber-700">
                    {latestQuoteChangeRequest.date
                      ? new Date(latestQuoteChangeRequest.date).toLocaleString(
                          "en-GB",
                        )
                      : ""}
                  </p>
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex flex-col sm:items-end gap-2">
          <span
            className={`px-3 py-1 rounded-full text-xs font-semibold w-fit ${getStatusClasses(
              form.status,
            )}`}
          >
            {formatStatusLabel(form.status)}
          </span>

          <DuplicateBookingPanel key={shipment._id} shipment={shipment} />

          <div className="text-[11px] text-gray-500 sm:text-right">
            {shipment.createdAt ? (
              <p>
                Created: {new Date(shipment.createdAt).toLocaleString("en-GB")}
              </p>
            ) : null}
            {shipment.updatedAt ? (
              <p>
                Updated: {new Date(shipment.updatedAt).toLocaleString("en-GB")}
              </p>
            ) : null}
            {sentAt ? <p>Quote sent: {sentAt}</p> : null}
          </div>
        </div>
      </div>

      {errorMsg ? (
        <p className="text-xs text-red-600 bg-red-50 border border-red-200 px-3 py-2 rounded-md">
          {errorMsg}
        </p>
      ) : null}

      {/* Click-to-update progress (same stages as the customer's tracker) */}
      <ShipmentProgressPanel
        shipment={shipment}
        onUpdated={(updated) => {
          setShipment((prev) => ({ ...(prev || {}), ...updated }));
          if (updated?.status) setForm((f) => ({ ...f, status: updated.status }));
        }}
      />

      {/* Carrier booking, agent deadlines, WhatsApp (containers) */}
      {shipment.mode === "Container" ? (
        // Remounts when the checklist changes the B/L number, so this panel never saves a stale one
        <BookingOpsPanel key={`${shipment._id}-${shipment.ops?.blNumber || ""}`} shipment={shipment} />
      ) : null}

      {/* After booking: release, haulage, container/seal, UCR, agent queries, draft & final B/L */}
      {shipment.mode === "Container" ? (
        <ContainerChecklistPanel
          key={`checklist-${shipment._id}`}
          shipment={shipment}
          onSaved={({ ops, container }) => {
            setShipment((prev) => ({
              ...(prev || {}),
              ops: { ...(prev?.ops || {}), ...ops },
              cargo: { ...(prev?.cargo || {}), container: { ...(prev?.cargo?.container || {}), ...container } },
            }));
            // Keep the main form in step so saving it doesn't put old numbers back
            setForm((f) => ({
              ...f,
              containerNo: container?.containerNo ?? f.containerNo,
              containerSealNo: container?.sealNo ?? f.containerSealNo,
            }));
          }}
        />
      ) : null}

      {/* Commercial invoice vs packing list (internal) */}
      <CustomsDocsPanel
        key={`customs-${shipment._id}`}
        shipment={shipment}
        onSaved={({ customsDocs, check }) =>
          setShipment((prev) => ({ ...(prev || {}), customsDocs, customsDocsCheck: check }))
        }
      />

      {/* Price, supplier costs, customer payments (internal) */}
      <JobMoneyPanel
        key={`money-${shipment._id}`}
        shipment={shipment}
        onSaved={({ paymentStatus }) => {
          if (!paymentStatus) return;
          setShipment((prev) => ({ ...(prev || {}), paymentStatus }));
          setForm((f) => ({ ...f, paymentStatus }));
        }}
      />

      {/* Desktop layout: 2 columns | Mobile: accordions */}
      <form
        onSubmit={handleSubmit}
        className="grid grid-cols-1 xl:grid-cols-[1.1fr_1.1fr] gap-4 xl:gap-6 items-start"
      >
        {/* LEFT column */}
        <div className="space-y-4">
          {/* Mobile accordion: Service/Route/Status */}
          <div className="xl:hidden">
            <Section
              title="Service, route & status"
              subtitle="Service type, mode, status, payment, ports and dates."
              open={openService}
              onToggle={() => setOpenService((v) => !v)}
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Field label="Service type">
                  <Select
                    value={form.serviceType}
                    onChange={handleChange("serviceType")}
                  >
                    {SERVICE_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field label="Product / mode">
                  <Select value={form.mode} onChange={handleChange("mode")}>
                    {currentModeOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field label="Status">
                  <Select value={form.status} onChange={handleChange("status")}>
                    {STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {formatStatusLabel(st)}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                <Field
                  label="Payment status"
                  hint="Controls how this order appears in the Orders view."
                >
                  <Select
                    value={form.paymentStatus}
                    onChange={handleChange("paymentStatus")}
                  >
                    {PAYMENT_STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field
                  label="Cargo type (internal)"
                  hint="Vehicle / container / LCL – used for internal reporting."
                >
                  <Select
                    value={form.cargoType}
                    onChange={handleChange("cargoType")}
                  >
                    <option value="">Select…</option>
                    {CARGO_TYPE_OPTIONS.map((ct) => (
                      <option key={ct} value={ct}>
                        {ct.charAt(0).toUpperCase() + ct.slice(1)}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                <Field
                  label={isSea ? "Origin port" : "Origin airport / location"}
                >
                  <PortPicker
                    value={form.originPort}
                    onChange={(v) => setForm((prev) => ({ ...prev, originPort: v }))}
                    isAir={!isSea}
                    direction="origin"
                    placeholder={isSea ? "Southampton" : "Heathrow (LHR)"}
                    inputClassName="border border-gray-300 rounded px-3 py-2 text-sm w-full bg-white"
                  />
                </Field>
                <Field
                  label={
                    isSea ? "Destination port" : "Destination airport / city"
                  }
                >
                  <PortPicker
                    value={form.destinationPort}
                    onChange={(v) => setForm((prev) => ({ ...prev, destinationPort: v }))}
                    isAir={!isSea}
                    direction="destination"
                    placeholder={isSea ? "Tema" : "Accra (ACC)"}
                    inputClassName="border border-gray-300 rounded px-3 py-2 text-sm w-full bg-white"
                  />
                </Field>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-3">
                <Field label="Booked on">
                  <Input
                    type="date"
                    value={form.bookedAt}
                    max={new Date().toISOString().slice(0, 10)}
                    onChange={handleChange("bookedAt")}
                  />
                </Field>
                <Field
                  label={`ETD (${isSea ? "sailing date" : "departure date"})`}
                >
                  <Input
                    type="date"
                    value={form.shippingDate}
                    onChange={handleChange("shippingDate")}
                  />
                </Field>
                <Field label="ETA (arrival)">
                  <Input
                    type="date"
                    value={form.eta}
                    onChange={handleChange("eta")}
                  />
                </Field>
              </div>
            </Section>
          </div>

          {/* Desktop cards (left) */}
          <div className="hidden xl:block space-y-4">
            <Card title="Service, route & status">
              <div className="grid grid-cols-3 gap-4">
                <Field label="Service type">
                  <Select
                    value={form.serviceType}
                    onChange={handleChange("serviceType")}
                  >
                    {SERVICE_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field label="Product / mode">
                  <Select value={form.mode} onChange={handleChange("mode")}>
                    {currentModeOptions.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field label="Status">
                  <Select value={form.status} onChange={handleChange("status")}>
                    {STATUS_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {formatStatusLabel(st)}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>

              <div className="grid grid-cols-3 gap-4 mt-2">
                <Field label="Payment status" hint="Controls Orders view.">
                  <Select
                    value={form.paymentStatus}
                    onChange={handleChange("paymentStatus")}
                  >
                    {PAYMENT_STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field label="Cargo type (internal)" hint="Reporting helper.">
                  <Select
                    value={form.cargoType}
                    onChange={handleChange("cargoType")}
                  >
                    <option value="">Select…</option>
                    {CARGO_TYPE_OPTIONS.map((ct) => (
                      <option key={ct} value={ct}>
                        {ct.charAt(0).toUpperCase() + ct.slice(1)}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>

              <div className="grid grid-cols-2 gap-4 mt-3">
                <Field
                  label={isSea ? "Origin port" : "Origin airport / location"}
                >
                  <PortPicker
                    value={form.originPort}
                    onChange={(v) => setForm((prev) => ({ ...prev, originPort: v }))}
                    isAir={!isSea}
                    direction="origin"
                    placeholder={isSea ? "Southampton" : "Heathrow (LHR)"}
                    inputClassName="border border-gray-300 rounded px-3 py-2 text-sm w-full bg-white"
                  />
                </Field>
                <Field
                  label={
                    isSea ? "Destination port" : "Destination airport / city"
                  }
                >
                  <PortPicker
                    value={form.destinationPort}
                    onChange={(v) => setForm((prev) => ({ ...prev, destinationPort: v }))}
                    isAir={!isSea}
                    direction="destination"
                    placeholder={isSea ? "Tema" : "Accra (ACC)"}
                    inputClassName="border border-gray-300 rounded px-3 py-2 text-sm w-full bg-white"
                  />
                </Field>
              </div>

              <div className="grid grid-cols-3 gap-4 mt-2">
                <Field label="Booked on">
                  <Input
                    type="date"
                    value={form.bookedAt}
                    max={new Date().toISOString().slice(0, 10)}
                    onChange={handleChange("bookedAt")}
                  />
                </Field>
                <Field
                  label={`ETD (${isSea ? "sailing date" : "departure date"})`}
                >
                  <Input
                    type="date"
                    value={form.shippingDate}
                    onChange={handleChange("shippingDate")}
                  />
                </Field>
                <Field label="ETA (arrival)">
                  <Input
                    type="date"
                    value={form.eta}
                    onChange={handleChange("eta")}
                  />
                </Field>
              </div>
            </Card>
          </div>

          {/* Vessel / Flight */}
          <div className="xl:hidden">
            <Section
              title={
                isSea ? "Vessel (optional)" : "Airline / flight (optional)"
              }
              subtitle="Carrier and reference numbers."
              open={openVessel}
              onToggle={() => setOpenVessel((v) => !v)}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label={isSea ? "Vessel name" : "Airline / carrier"}>
                  <Input
                    value={form.vesselName}
                    onChange={handleChange("vesselName")}
                    placeholder={isSea ? "MV Great Africa" : "British Airways"}
                  />
                </Field>
                <Field
                  label={isSea ? "Voyage / rotation" : "Flight no. / MAWB"}
                >
                  <Input
                    value={form.vesselVoyage}
                    onChange={handleChange("vesselVoyage")}
                    placeholder={isSea ? "GA123W" : "BA081 / 125-1234 5678"}
                  />
                </Field>
              </div>
            </Section>
          </div>

          <div className="hidden xl:block">
            <Card
              title={
                isSea ? "Vessel (optional)" : "Airline / flight (optional)"
              }
            >
              <div className="grid grid-cols-2 gap-4">
                <Field label={isSea ? "Vessel name" : "Airline / carrier"}>
                  <Input
                    value={form.vesselName}
                    onChange={handleChange("vesselName")}
                    placeholder={isSea ? "MV Great Africa" : "British Airways"}
                  />
                </Field>
                <Field
                  label={isSea ? "Voyage / rotation" : "Flight no. / MAWB"}
                >
                  <Input
                    value={form.vesselVoyage}
                    onChange={handleChange("vesselVoyage")}
                    placeholder={isSea ? "GA123W" : "BA081 / 125-1234 5678"}
                  />
                </Field>
              </div>
            </Card>
          </div>

          {/* Value-added services */}
          <div className="xl:hidden">
            <Section
              title="Value-added services"
              subtitle="Repacking and consolidation needs."
              open={openServices}
              onToggle={() => setOpenServices((v) => !v)}
            >
              <div className="flex items-start gap-2">
                <input
                  id="repackingRequired"
                  type="checkbox"
                  checked={form.repackingRequired}
                  onChange={handleChange("repackingRequired")}
                  className="mt-1 h-4 w-4 border-gray-300 rounded"
                />
                <div className="flex-1">
                  <label
                    htmlFor="repackingRequired"
                    className="text-xs font-medium text-gray-700"
                  >
                    Repacking / consolidation required
                  </label>
                  <p className="text-[10px] text-gray-500">
                    For loose items, pallets or secure documents needing
                    re-boxing, tamper-proof packaging or consolidation.
                  </p>
                </div>
              </div>

              {form.repackingRequired ? (
                <div className="mt-3">
                  <Textarea
                    value={form.repackingNotes}
                    onChange={handleChange("repackingNotes")}
                    className="h-[90px]"
                    placeholder="E.g. Repack certificates into tamper-proof envelopes; add bubble wrap; label as 'Secure documents – handle with care'."
                  />
                </div>
              ) : null}
            </Section>
          </div>

          <div className="hidden xl:block">
            <Card title="Value-added services">
              <div className="flex items-start gap-2">
                <input
                  id="repackingRequiredDesk"
                  type="checkbox"
                  checked={form.repackingRequired}
                  onChange={handleChange("repackingRequired")}
                  className="mt-1 h-4 w-4 border-gray-300 rounded"
                />
                <div className="flex-1">
                  <label
                    htmlFor="repackingRequiredDesk"
                    className="text-xs font-medium text-gray-700"
                  >
                    Repacking / consolidation required
                  </label>
                  <p className="text-[10px] text-gray-500">
                    For loose items, pallets or secure documents needing
                    re-boxing, tamper-proof packaging or consolidation.
                  </p>
                </div>
              </div>

              {form.repackingRequired ? (
                <div className="mt-3">
                  <Textarea
                    value={form.repackingNotes}
                    onChange={handleChange("repackingNotes")}
                    className="h-[80px]"
                    placeholder="E.g. Repack certificates into tamper-proof envelopes; add bubble wrap; label as 'Secure documents – handle with care'."
                  />
                </div>
              ) : null}
            </Card>
          </div>
        </div>

        {/* RIGHT column */}
        <div className="space-y-4">
          {/* ✅ QUOTE BUILDER (mobile accordion) */}
          <div className="xl:hidden">
            <Section
              title="Quote builder"
              subtitle="Create the quote lines, save, then email customer."
              open={openQuote}
              onToggle={() => setOpenQuote((v) => !v)}
            >
              <div id="quote-anchor" />

              <SimilarJobsPanel shipmentId={shipment._id} onUsePrice={addGuidePriceLine} />

              {quoteError ? (
                <p className="text-[11px] text-red-600 bg-red-50 border border-red-200 px-3 py-2 rounded-md">
                  {quoteError}
                </p>
              ) : null}

              {quoteMsg ? (
                <p className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-md">
                  {quoteMsg}
                </p>
              ) : null}

              {isRequestPipeline ? (
                <div className="mb-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
                  <span className="font-semibold">Next steps:</span> Email quote
                  → mark approval → confirm booking.
                </div>
              ) : null}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Currency">
                  <Select
                    value={quoteForm.currency}
                    onChange={setQuoteField("currency")}
                  >
                    {["GBP", "USD", "EUR", "GHS", "NGN"].map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field label="Valid until">
                  <Input
                    type="date"
                    value={quoteForm.validUntil}
                    onChange={setQuoteField("validUntil")}
                  />
                </Field>
              </div>

              <div className="mt-3">
                <p className="text-[11px] font-semibold text-gray-700">
                  Line items
                </p>

                <div className="mt-2 space-y-2">
                  {(quoteForm.lineItems || []).map((li, idx) => (
                    <div
                      key={`${idx}-${li.code || "li"}`}
                      className="border border-slate-200 rounded-md p-3 bg-white"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <Input
                          value={li.label || ""}
                          onChange={(e) =>
                            updateQuoteItem(idx, "label", e.target.value)
                          }
                          placeholder="Label (e.g. Ocean freight, UK handling)"
                        />
                        <Input
                          value={li.code || ""}
                          onChange={(e) =>
                            updateQuoteItem(idx, "code", e.target.value)
                          }
                          placeholder="Code (optional)"
                          className="font-mono"
                        />
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2">
                        <Input
                          type="number"
                          value={li.qty ?? 1}
                          onChange={(e) =>
                            updateQuoteItem(idx, "qty", e.target.value)
                          }
                          placeholder="Qty"
                          min="0"
                          step="1"
                        />
                        <Input
                          type="number"
                          value={li.unitPrice ?? 0}
                          onChange={(e) =>
                            updateQuoteItem(idx, "unitPrice", e.target.value)
                          }
                          placeholder="Unit price"
                          min="0"
                          step="0.01"
                        />
                        <Input
                          type="number"
                          value={li.amount ?? ""}
                          onChange={(e) =>
                            updateQuoteItem(idx, "amount", e.target.value)
                          }
                          placeholder="Amount (optional)"
                          min="0"
                          step="0.01"
                        />
                        <Input
                          type="number"
                          value={li.taxRate ?? 0}
                          onChange={(e) =>
                            updateQuoteItem(idx, "taxRate", e.target.value)
                          }
                          placeholder="Tax %"
                          min="0"
                          step="0.01"
                        />
                      </div>

                      <div className="mt-2 flex items-center justify-between">
                        <span className="text-[11px] text-gray-600">
                          Line tax:{" "}
                          {formatMoney(
                            (toMoney(
                              li.amount ||
                                Number(li.qty || 1) * Number(li.unitPrice || 0),
                            ) *
                              Number(li.taxRate || 0)) /
                              100,
                            quoteCurrency,
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() => removeQuoteItem(idx)}
                          className="text-[11px] font-semibold text-red-600 hover:text-red-700"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-2 flex justify-end">
                  <button
                    type="button"
                    onClick={addQuoteItem}
                    className="inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-md bg-slate-100 text-slate-900 hover:bg-slate-200 transition"
                  >
                    + Add line
                  </button>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-3">
                <Field label="Notes to customer">
                  <Textarea
                    value={quoteForm.notesToCustomer}
                    onChange={setQuoteField("notesToCustomer")}
                    className="h-[80px]"
                    placeholder="Customer-visible notes (e.g. exclusions, required documents, delivery window)."
                  />
                </Field>

                <Field label="Internal notes (admin only)">
                  <Textarea
                    value={quoteForm.internalNotes}
                    onChange={setQuoteField("internalNotes")}
                    className="h-[70px]"
                    placeholder="Internal notes (margin, supplier refs, caveats)."
                  />
                </Field>
              </div>

              <div className="mt-3 border-t border-slate-100 pt-3">
                <div className="flex items-center justify-between text-[12px]">
                  <span className="text-slate-600">Subtotal</span>
                  <span className="font-semibold text-slate-900">
                    {formatMoney(quoteTotals.subtotal, quoteCurrency)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[12px] mt-1">
                  <span className="text-slate-600">Tax</span>
                  <span className="font-semibold text-slate-900">
                    {formatMoney(quoteTotals.taxTotal, quoteCurrency)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[13px] mt-2">
                  <span className="text-slate-900 font-semibold">Total</span>
                  <span className="font-extrabold text-slate-900">
                    {formatMoney(quoteTotals.total, quoteCurrency)}
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={handleSaveQuoteDraft}
                    disabled={quoteSaving || quoteSending || statusActing}
                    className="inline-flex items-center justify-center px-3 py-2 text-xs font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#0f1a1f] transition disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {quoteSaving
                      ? "Saving..."
                      : `Save quote draft${
                          quoteVersion ? ` (v${quoteVersion})` : ""
                        }`}
                  </button>

                  <button
                    type="button"
                    onClick={handleSendQuoteEmail}
                    disabled={quoteSaving || quoteSending || statusActing}
                    className="inline-flex items-center justify-center px-3 py-2 text-xs font-semibold rounded-md bg-[#FFA500] text-black hover:bg-[#e69300] transition disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {quoteSending ? "Sending..." : "Email quote to customer"}
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadQuotePdf}
                    disabled={quotePdfBusy}
                    className="inline-flex items-center justify-center px-3 py-2 text-xs font-semibold rounded-md bg-white border border-gray-300 text-[#1A2930] hover:bg-gray-50 transition disabled:opacity-60 disabled:cursor-not-allowed col-span-full"
                  >
                    {quotePdfBusy ? "Generating PDF..." : "⬇ Download quote PDF"}
                  </button>
                </div>

                {/* Option B status actions */}
                <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const ok = window.confirm(
                        "Mark this quote as customer approved?",
                      );
                      if (!ok) return;
                      quickSetStatus("customer_approved", {
                        successMsg:
                          "Customer approval recorded. You can now confirm booking.",
                      });
                    }}
                    disabled={!canMarkApproved}
                    className="inline-flex items-center justify-center px-3 py-2 text-xs font-semibold rounded-md bg-emerald-600 text-white hover:bg-emerald-700 transition disabled:opacity-50 disabled:cursor-not-allowed"
                    title={
                      canMarkApproved
                        ? "Record approval and move to booking step"
                        : "Available when status is Quoted / Requested changes"
                    }
                  >
                    {statusActing ? "Updating..." : "Mark customer approved"}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const ok = window.confirm(
                        "Confirm booking now? This will move the shipment to BOOKED.",
                      );
                      if (!ok) return;
                      quickSetStatus("booked", {
                        successMsg:
                          "Booking confirmed. Shipment moved to BOOKED.",
                      });
                    }}
                    disabled={!canConfirmBooking}
                    className="inline-flex items-center justify-center px-3 py-2 text-xs font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#0f1a1f] transition disabled:opacity-50 disabled:cursor-not-allowed"
                    title={
                      canConfirmBooking
                        ? "Confirm booking and move to operational pipeline"
                        : "Available after customer approval"
                    }
                  >
                    {statusActing ? "Updating..." : "Confirm booking"}
                  </button>
                </div>

                <p className="text-[10px] text-slate-500 mt-2">
                  Recipient (payer):{" "}
                  <span className="font-mono">{payerRecipient}</span>
                </p>

                {isBookedStage ? (
                  <p className="text-[10px] text-slate-600 mt-1">
                    Status is <span className="font-semibold">BOOKED</span>.
                    Continue operational updates as shipment progresses.
                  </p>
                ) : null}
              </div>
            </Section>
          </div>

          {/* ✅ QUOTE BUILDER (desktop card) */}
          <div className="hidden xl:block">
            <Card
              title="Quote builder"
              right={
                shipment?.quote?.sentAt ? (
                  <span className="text-[11px] px-2 py-1 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200">
                    Sent · {sentAt}
                  </span>
                ) : (
                  <span className="text-[11px] px-2 py-1 rounded-full bg-slate-50 text-slate-700 border border-slate-200">
                    Draft
                  </span>
                )
              }
            >
              <div id="quote-anchor" />

              <SimilarJobsPanel shipmentId={shipment._id} onUsePrice={addGuidePriceLine} />

              {quoteError ? (
                <p className="text-[11px] text-red-600 bg-red-50 border border-red-200 px-3 py-2 rounded-md">
                  {quoteError}
                </p>
              ) : null}

              {quoteMsg ? (
                <p className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-md">
                  {quoteMsg}
                </p>
              ) : null}

              {isRequestPipeline ? (
                <div className="mb-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
                  <span className="font-semibold">Next steps:</span> Email quote
                  → mark approval → confirm booking.
                </div>
              ) : null}

              <div className="grid grid-cols-2 gap-4">
                <Field label="Currency">
                  <Select
                    value={quoteForm.currency}
                    onChange={setQuoteField("currency")}
                  >
                    {["GBP", "USD", "EUR", "GHS", "NGN"].map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field label="Valid until">
                  <Input
                    type="date"
                    value={quoteForm.validUntil}
                    onChange={setQuoteField("validUntil")}
                  />
                </Field>
              </div>

              <div className="mt-4">
                <p className="text-xs font-semibold text-gray-700">
                  Line items
                </p>
                <div className="mt-2 space-y-2">
                  {(quoteForm.lineItems || []).map((li, idx) => (
                    <div
                      key={`${idx}-${li.code || "li"}`}
                      className="border border-slate-200 rounded-md p-3 bg-white"
                    >
                      <div className="grid grid-cols-2 gap-3">
                        <Input
                          value={li.label || ""}
                          onChange={(e) =>
                            updateQuoteItem(idx, "label", e.target.value)
                          }
                          placeholder="Label (e.g. Ocean freight, UK handling)"
                        />
                        <Input
                          value={li.code || ""}
                          onChange={(e) =>
                            updateQuoteItem(idx, "code", e.target.value)
                          }
                          placeholder="Code (optional)"
                          className="font-mono"
                        />
                      </div>

                      <div className="grid grid-cols-4 gap-3 mt-2">
                        <Input
                          type="number"
                          value={li.qty ?? 1}
                          onChange={(e) =>
                            updateQuoteItem(idx, "qty", e.target.value)
                          }
                          placeholder="Qty"
                          min="0"
                          step="1"
                        />
                        <Input
                          type="number"
                          value={li.unitPrice ?? 0}
                          onChange={(e) =>
                            updateQuoteItem(idx, "unitPrice", e.target.value)
                          }
                          placeholder="Unit price"
                          min="0"
                          step="0.01"
                        />
                        <Input
                          type="number"
                          value={li.amount ?? ""}
                          onChange={(e) =>
                            updateQuoteItem(idx, "amount", e.target.value)
                          }
                          placeholder="Amount (optional)"
                          min="0"
                          step="0.01"
                        />
                        <Input
                          type="number"
                          value={li.taxRate ?? 0}
                          onChange={(e) =>
                            updateQuoteItem(idx, "taxRate", e.target.value)
                          }
                          placeholder="Tax %"
                          min="0"
                          step="0.01"
                        />
                      </div>

                      <div className="mt-2 flex items-center justify-between">
                        <span className="text-[11px] text-gray-600">
                          Line tax:{" "}
                          {formatMoney(
                            (toMoney(
                              li.amount ||
                                Number(li.qty || 1) * Number(li.unitPrice || 0),
                            ) *
                              Number(li.taxRate || 0)) /
                              100,
                            quoteCurrency,
                          )}
                        </span>

                        <button
                          type="button"
                          onClick={() => removeQuoteItem(idx)}
                          className="text-[11px] font-semibold text-red-600 hover:text-red-700"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-2 flex justify-end">
                  <button
                    type="button"
                    onClick={addQuoteItem}
                    className="inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-md bg-slate-100 text-slate-900 hover:bg-slate-200 transition"
                  >
                    + Add line
                  </button>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-4">
                <Field label="Notes to customer">
                  <Textarea
                    value={quoteForm.notesToCustomer}
                    onChange={setQuoteField("notesToCustomer")}
                    className="h-[90px]"
                    placeholder="Customer-visible notes (e.g. exclusions, required documents, delivery window)."
                  />
                </Field>

                <Field label="Internal notes (admin only)">
                  <Textarea
                    value={quoteForm.internalNotes}
                    onChange={setQuoteField("internalNotes")}
                    className="h-[90px]"
                    placeholder="Internal notes (margin, supplier refs, caveats)."
                  />
                </Field>
              </div>

              <div className="mt-4 border-t border-slate-100 pt-4">
                <div className="flex items-center justify-end gap-10">
                  <div className="text-right">
                    <div className="text-[11px] text-slate-500">Subtotal</div>
                    <div className="text-sm font-semibold text-slate-900">
                      {formatMoney(quoteTotals.subtotal, quoteCurrency)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-slate-500">Tax</div>
                    <div className="text-sm font-semibold text-slate-900">
                      {formatMoney(quoteTotals.taxTotal, quoteCurrency)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-slate-500">Total</div>
                    <div className="text-[16px] font-extrabold text-slate-900">
                      {formatMoney(quoteTotals.total, quoteCurrency)}
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between">
                  <div className="text-[11px] text-slate-600">
                    Recipient (payer):{" "}
                    <span className="font-mono">{payerRecipient}</span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSaveQuoteDraft}
                      disabled={quoteSaving || quoteSending || statusActing}
                      className="inline-flex items-center justify-center px-4 py-2 text-xs font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#0f1a1f] transition disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      {quoteSaving
                        ? "Saving..."
                        : `Save quote draft${
                            quoteVersion ? ` (v${quoteVersion})` : ""
                          }`}
                    </button>

                    <button
                      type="button"
                      onClick={handleSendQuoteEmail}
                      disabled={quoteSaving || quoteSending || statusActing}
                      className="inline-flex items-center justify-center px-4 py-2 text-xs font-semibold rounded-md bg-[#FFA500] text-black hover:bg-[#e69300] transition disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      {quoteSending ? "Sending..." : "Email quote to customer"}
                    </button>
                  </div>
                    <button
                      type="button"
                      onClick={handleDownloadQuotePdf}
                      disabled={quotePdfBusy}
                      className="inline-flex items-center justify-center px-4 py-2 text-xs font-semibold rounded-md bg-white border border-gray-300 text-[#1A2930] hover:bg-gray-50 transition disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      {quotePdfBusy ? "Generating..." : "⬇ PDF"}
                    </button>
                </div>

                {/* Option B status actions */}
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const ok = window.confirm(
                        "Mark this quote as customer approved?",
                      );
                      if (!ok) return;
                      quickSetStatus("customer_approved", {
                        successMsg:
                          "Customer approval recorded. You can now confirm booking.",
                      });
                    }}
                    disabled={!canMarkApproved}
                    className="inline-flex items-center justify-center px-4 py-2 text-xs font-semibold rounded-md bg-emerald-600 text-white hover:bg-emerald-700 transition disabled:opacity-50 disabled:cursor-not-allowed"
                    title={
                      canMarkApproved
                        ? "Record approval and move to booking step"
                        : "Available when status is Quoted / Requested changes"
                    }
                  >
                    {statusActing ? "Updating..." : "Mark customer approved"}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const ok = window.confirm(
                        "Confirm booking now? This will move the shipment to BOOKED.",
                      );
                      if (!ok) return;
                      quickSetStatus("booked", {
                        successMsg:
                          "Booking confirmed. Shipment moved to BOOKED.",
                      });
                    }}
                    disabled={!canConfirmBooking}
                    className="inline-flex items-center justify-center px-4 py-2 text-xs font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#0f1a1f] transition disabled:opacity-50 disabled:cursor-not-allowed"
                    title={
                      canConfirmBooking
                        ? "Confirm booking and move to operational pipeline"
                        : "Available after customer approval"
                    }
                  >
                    {statusActing ? "Updating..." : "Confirm booking"}
                  </button>
                </div>

                {isBookedStage ? (
                  <p className="text-[10px] text-slate-600 mt-2">
                    Status is <span className="font-semibold">BOOKED</span>.
                    Continue operational updates as shipment progresses.
                  </p>
                ) : null}
              </div>
            </Card>
          </div>

          {/* Parties (mobile accordion) */}
          <div className="xl:hidden">
            <Section
              title="Parties"
              subtitle="Shipper, consignee and optional notify party."
              open={openParties}
              onToggle={() => setOpenParties((v) => !v)}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-gray-700">Shipper</p>
                  <Input
                    value={form.shipperName}
                    onChange={handleChange("shipperName")}
                    placeholder="Shipper name"
                  />
                  <Input
                    value={form.shipperAddress}
                    onChange={handleChange("shipperAddress")}
                    placeholder="Address"
                  />
                  <Input
                    type="email"
                    value={form.shipperEmail}
                    onChange={handleChange("shipperEmail")}
                    placeholder="Email"
                  />
                  <Input
                    value={form.shipperPhone}
                    onChange={handleChange("shipperPhone")}
                    placeholder="Phone"
                  />
                  <Input
                    value={form.shipperEori}
                    onChange={handleChange("shipperEori")}
                    placeholder="EORI (e.g. GB123456789000)"
                  />
                  {isAir ? (
                    <>
                      <Input type="date" value={form.pickupDate} onChange={handleChange("pickupDate")} title="Pickup date" />
                      <Input value={form.pickupAddress} onChange={handleChange("pickupAddress")} placeholder="Pickup address" />
                    </>
                  ) : null}
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-semibold text-gray-700">
                    Consignee
                  </p>
                  <Input
                    value={form.consigneeName}
                    onChange={handleChange("consigneeName")}
                    placeholder="Consignee name"
                  />
                  <Input
                    value={form.consigneeAddress}
                    onChange={handleChange("consigneeAddress")}
                    placeholder="Address"
                  />
                  <Input
                    type="email"
                    value={form.consigneeEmail}
                    onChange={handleChange("consigneeEmail")}
                    placeholder="Email"
                  />
                  <Input
                    value={form.consigneePhone}
                    onChange={handleChange("consigneePhone")}
                    placeholder="Phone"
                  />
                  <Input
                    value={form.consigneeTin}
                    onChange={handleChange("consigneeTin")}
                    placeholder="TIN (Ghana, e.g. V0005916100)"
                  />
                </div>
              </div>

              <div className="mt-4 space-y-2">
                <p className="text-xs font-semibold text-gray-700">
                  Notify party (optional)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Input
                      value={form.notifyName}
                      onChange={handleChange("notifyName")}
                      placeholder="Notify name"
                    />
                    <Input
                      value={form.notifyAddress}
                      onChange={handleChange("notifyAddress")}
                      placeholder="Address"
                    />
                  </div>
                  <div className="space-y-2">
                    <Input
                      type="email"
                      value={form.notifyEmail}
                      onChange={handleChange("notifyEmail")}
                      placeholder="Email"
                    />
                    <Input
                      value={form.notifyPhone}
                      onChange={handleChange("notifyPhone")}
                      placeholder="Phone"
                    />
                  </div>
                </div>
              </div>
            </Section>
          </div>

          {/* Parties (desktop card) */}
          <div className="hidden xl:block">
            <Card title="Parties">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-gray-700">Shipper</p>
                  <Input
                    value={form.shipperName}
                    onChange={handleChange("shipperName")}
                    placeholder="Shipper name"
                  />
                  <Input
                    value={form.shipperAddress}
                    onChange={handleChange("shipperAddress")}
                    placeholder="Address"
                  />
                  <Input
                    type="email"
                    value={form.shipperEmail}
                    onChange={handleChange("shipperEmail")}
                    placeholder="Email"
                  />
                  <Input
                    value={form.shipperPhone}
                    onChange={handleChange("shipperPhone")}
                    placeholder="Phone"
                  />
                  <Input
                    value={form.shipperEori}
                    onChange={handleChange("shipperEori")}
                    placeholder="EORI (e.g. GB123456789000)"
                  />
                  {isAir ? (
                    <>
                      <Input type="date" value={form.pickupDate} onChange={handleChange("pickupDate")} title="Pickup date" />
                      <Input value={form.pickupAddress} onChange={handleChange("pickupAddress")} placeholder="Pickup address" />
                    </>
                  ) : null}
                </div>

                <div className="space-y-2">
                  <p className="text-xs font-semibold text-gray-700">
                    Consignee
                  </p>
                  <Input
                    value={form.consigneeName}
                    onChange={handleChange("consigneeName")}
                    placeholder="Consignee name"
                  />
                  <Input
                    value={form.consigneeAddress}
                    onChange={handleChange("consigneeAddress")}
                    placeholder="Address"
                  />
                  <Input
                    type="email"
                    value={form.consigneeEmail}
                    onChange={handleChange("consigneeEmail")}
                    placeholder="Email"
                  />
                  <Input
                    value={form.consigneePhone}
                    onChange={handleChange("consigneePhone")}
                    placeholder="Phone"
                  />
                  <Input
                    value={form.consigneeTin}
                    onChange={handleChange("consigneeTin")}
                    placeholder="TIN (Ghana, e.g. V0005916100)"
                  />
                </div>
              </div>

              <div className="mt-4 space-y-2">
                <p className="text-xs font-semibold text-gray-700">
                  Notify party (optional)
                </p>
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Input
                      value={form.notifyName}
                      onChange={handleChange("notifyName")}
                      placeholder="Notify name"
                    />
                    <Input
                      value={form.notifyAddress}
                      onChange={handleChange("notifyAddress")}
                      placeholder="Address"
                    />
                  </div>
                  <div className="space-y-2">
                    <Input
                      type="email"
                      value={form.notifyEmail}
                      onChange={handleChange("notifyEmail")}
                      placeholder="Email"
                    />
                    <Input
                      value={form.notifyPhone}
                      onChange={handleChange("notifyPhone")}
                      placeholder="Phone"
                    />
                  </div>
                </div>
              </div>
            </Card>
          </div>

          {/* Cargo (mobile accordion) */}
          <div className="xl:hidden">
            <Section
              title="Cargo details"
              subtitle="Description, weight and mode-specific details."
              open={openCargo}
              onToggle={() => setOpenCargo((v) => !v)}
            >
              <Field label="Description">
                <Textarea
                  value={form.cargoDescription}
                  onChange={handleChange("cargoDescription")}
                  className="h-[90px]"
                  placeholder={
                    isDocs
                      ? "Secure academic certificates and transcripts; tamper-proof envelopes."
                      : "Used Nissan Qashqai 1.6 petrol, 5-door, metallic grey…"
                  }
                />
              </Field>

              <div className="mt-3">
                <Field label={isDocs ? "Chargeable weight" : "Weight"}>
                  <Input
                    type="text"
                    value={form.cargoWeight}
                    onChange={handleChange("cargoWeight")}
                    placeholder={isDocs ? "e.g. 5 kg (chargeable)" : "1450 kg"}
                  />
                </Field>
              </div>

              {isRoRo ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4">
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-gray-700">
                      Vehicle (RoRo)
                    </p>
                    <Input
                      value={form.vehicleMake}
                      onChange={handleChange("vehicleMake")}
                      placeholder="Make"
                    />
                    <Input
                      value={form.vehicleModel}
                      onChange={handleChange("vehicleModel")}
                      placeholder="Model"
                    />
                  </div>
                  <div className="space-y-2">
                    <Input
                      value={form.vehicleYear}
                      onChange={handleChange("vehicleYear")}
                      placeholder="Year"
                    />
                    <Input
                      value={form.vehicleVin}
                      onChange={handleChange("vehicleVin")}
                      placeholder="VIN / chassis no."
                      className="font-mono"
                    />
                  </div>
                </div>
              ) : null}

              {isContainerMode ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4">
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-gray-700">
                      Container
                    </p>
                    <Input
                      value={form.containerNo}
                      onChange={handleChange("containerNo")}
                      placeholder={
                        form.mode === "lcl"
                          ? "Groupage container ref (if known)"
                          : "Container no."
                      }
                    />
                    <Input
                      value={form.containerSize}
                      onChange={handleChange("containerSize")}
                      placeholder={
                        form.mode === "lcl"
                          ? "CBM / pallet count"
                          : "Size (20ft / 40ft / 40HC)"
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <Input
                      value={form.containerSealNo}
                      onChange={handleChange("containerSealNo")}
                      placeholder={
                        form.mode === "lcl" ? "Internal ref / seal" : "Seal no."
                      }
                    />
                  </div>
                </div>
              ) : null}
            </Section>
          </div>

          {/* Cargo (desktop card) */}
          <div className="hidden xl:block">
            <Card title="Cargo details">
              <Field label="Description">
                <Textarea
                  value={form.cargoDescription}
                  onChange={handleChange("cargoDescription")}
                  className="h-[80px]"
                  placeholder={
                    isDocs
                      ? "Secure academic certificates and transcripts; tamper-proof envelopes."
                      : "Used Nissan Qashqai 1.6 petrol, 5-door, metallic grey…"
                  }
                />
              </Field>

              <div className="mt-3">
                <Field label={isDocs ? "Chargeable weight" : "Weight"}>
                  <Input
                    type="text"
                    value={form.cargoWeight}
                    onChange={handleChange("cargoWeight")}
                    placeholder={isDocs ? "e.g. 5 kg (chargeable)" : "1450 kg"}
                  />
                </Field>
              </div>

              {isRoRo ? (
                <div className="grid grid-cols-2 gap-4 mt-4">
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-gray-700">
                      Vehicle (RoRo)
                    </p>
                    <Input
                      value={form.vehicleMake}
                      onChange={handleChange("vehicleMake")}
                      placeholder="Make"
                    />
                    <Input
                      value={form.vehicleModel}
                      onChange={handleChange("vehicleModel")}
                      placeholder="Model"
                    />
                  </div>
                  <div className="space-y-2">
                    <Input
                      value={form.vehicleYear}
                      onChange={handleChange("vehicleYear")}
                      placeholder="Year"
                    />
                    <Input
                      value={form.vehicleVin}
                      onChange={handleChange("vehicleVin")}
                      placeholder="VIN / chassis no."
                      className="font-mono"
                    />
                  </div>
                </div>
              ) : null}

              {isContainerMode ? (
                <div className="grid grid-cols-2 gap-4 mt-4">
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-gray-700">
                      Container
                    </p>
                    <Input
                      value={form.containerNo}
                      onChange={handleChange("containerNo")}
                      placeholder={
                        form.mode === "lcl"
                          ? "Groupage container ref (if known)"
                          : "Container no."
                      }
                    />
                    <Input
                      value={form.containerSize}
                      onChange={handleChange("containerSize")}
                      placeholder={
                        form.mode === "lcl"
                          ? "CBM / pallet count"
                          : "Size (20ft / 40ft / 40HC)"
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <Input
                      value={form.containerSealNo}
                      onChange={handleChange("containerSealNo")}
                      placeholder={
                        form.mode === "lcl" ? "Internal ref / seal" : "Seal no."
                      }
                    />
                  </div>
                </div>
              ) : null}
            </Card>
          </div>

          {/* Documents (mobile accordion) */}
          <div className="xl:hidden">
            <Section
              title="Documents"
              subtitle="View and attach shipment documents."
              open={openDocs}
              onToggle={() => setOpenDocs((v) => !v)}
            >
              <div id="documents-anchor" />

              {docError ? (
                <p className="text-[11px] text-red-600 bg-red-50 border border-red-200 px-3 py-2 rounded-md">
                  {docError}
                </p>
              ) : null}

              <div className="space-y-2">
                {(shipment.documents || []).length === 0 ? (
                  <p className="text-xs text-gray-500">
                    No documents uploaded yet for this shipment.
                  </p>
                ) : (
                  <ul className="space-y-1 text-xs">
                    {(shipment.documents || []).map((doc, idx) => (
                      <li
                        key={doc.fileUrl || idx}
                        className="flex items-center justify-between border border-gray-100 rounded-md px-3 py-2"
                      >
                        <div className="flex flex-col">
                          <DocLink
                            shipmentId={shipment._id}
                            fileUrl={doc.fileUrl}
                            className="text-[13px] font-medium text-[#1A2930] hover:text-[#FFA500]"
                          >
                            {doc.name}
                          </DocLink>
                          <span className="text-[10px] text-gray-500">
                            Uploaded{" "}
                            {doc.uploadedAt
                              ? new Date(doc.uploadedAt).toLocaleDateString(
                                  "en-GB",
                                )
                              : ""}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="mt-3 border-t border-gray-100 pt-3 space-y-2">
                <p className="text-[11px] font-semibold text-gray-700">
                  Attach new document
                </p>
                <Input
                  type="text"
                  value={newDocName}
                  onChange={(e) => setNewDocName(e.target.value)}
                  className="text-xs py-1.5"
                  placeholder="Document name (e.g. Invoice, Draft BL, Packing list)"
                />
                <Input
                  type="url"
                  value={newDocUrl}
                  onChange={(e) => setNewDocUrl(e.target.value)}
                  className="text-xs py-1.5"
                  placeholder="Public file URL (e.g. S3, Cloudinary, SharePoint link)"
                />
                <input
                  ref={mobileDocFileInputRef}
                  type="file"
                  onChange={(e) => {
                    const file = e.target.files?.[0] || null;
                    setNewDocFile(file);
                    if (file && !newDocName.trim()) {
                      setNewDocName(file.name);
                    }
                  }}
                  className="text-xs"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={handleAddDocument}
                    disabled={docSaving}
                    className="inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#FFA500] hover:text-black transition disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {docSaving ? "Saving…" : "Add document"}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleUploadDocument(mobileDocFileInputRef)}
                    disabled={docSaving}
                    className="inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-md bg-[#FFA500] text-black hover:bg-[#1A2930] hover:text-white transition disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {docSaving ? "Uploading…" : "Upload file"}
                  </button>
                </div>
              </div>
            </Section>
          </div>

          {/* Feedback request (mobile section) */}
          <div className="xl:hidden">
            <Section
              title="Customer feedback"
              subtitle="Email a link inviting this customer to review the shipment."
              open={openFeedback}
              onToggle={() => setOpenFeedback((v) => !v)}
            >
            {feedbackError ? (
              <p className="text-[11px] text-red-600 bg-red-50 border border-red-200 px-3 py-2 rounded-md mb-2">
                {feedbackError}
              </p>
            ) : null}
            {feedbackMsg ? (
              <p className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-md mb-2">
                {feedbackMsg}
              </p>
            ) : null}
            {feedbackLink ? (
              <div className="flex items-center gap-2 rounded-md border border-gray-200 bg-gray-50 px-3 py-2 mb-2">
                <span className="flex-1 truncate text-[11px] text-gray-600">{feedbackLink}</span>
                <button
                  type="button"
                  onClick={handleCopyFeedbackLink}
                  className="shrink-0 text-[11px] font-semibold text-[#1A2930] hover:text-[#FFA500]"
                >
                  {feedbackLinkCopied ? "Copied!" : "Copy link"}
                </button>
              </div>
            ) : null}

            <div className="space-y-2">
              <Field label="Name">
                <Input
                  value={feedbackForm.clientName}
                  onChange={handleFeedbackChange("clientName")}
                />
              </Field>
              <Field label="Title (optional)">
                <Input
                  value={feedbackForm.clientTitle}
                  onChange={handleFeedbackChange("clientTitle")}
                  placeholder="Director of Procurement"
                />
              </Field>
              <Field label="Organisation">
                <Input
                  value={feedbackForm.organisation}
                  onChange={handleFeedbackChange("organisation")}
                />
              </Field>
              <Field label="Email">
                <Input
                  type="email"
                  value={feedbackForm.email}
                  onChange={handleFeedbackChange("email")}
                />
              </Field>
              <Field label="Context (optional, shown in the email)">
                <Input
                  value={feedbackForm.context}
                  onChange={handleFeedbackChange("context")}
                  placeholder="Air freight \u2014 lab equipment"
                />
              </Field>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleRequestFeedback}
                  disabled={feedbackSending}
                  className="inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#FFA500] hover:text-black transition disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {feedbackSending ? "Sending\u2026" : "Send feedback request"}
                </button>
              </div>
            </div>
            </Section>
          </div>

          {/* Documents (desktop card) */}
          <div className="hidden xl:block">
            <Card title="Documents">
              <div id="documents-anchor" />

              {docError ? (
                <p className="text-[11px] text-red-600 bg-red-50 border border-red-200 px-3 py-2 rounded-md">
                  {docError}
                </p>
              ) : null}

              <div className="space-y-2">
                {(shipment.documents || []).length === 0 ? (
                  <p className="text-xs text-gray-500">
                    No documents uploaded yet for this shipment.
                  </p>
                ) : (
                  <ul className="space-y-1 text-xs">
                    {(shipment.documents || []).map((doc, idx) => (
                      <li
                        key={doc.fileUrl || idx}
                        className="flex items-center justify-between border border-gray-100 rounded-md px-3 py-2"
                      >
                        <div className="flex flex-col">
                          <DocLink
                            shipmentId={shipment._id}
                            fileUrl={doc.fileUrl}
                            className="text-[13px] font-medium text-[#1A2930] hover:text-[#FFA500]"
                          >
                            {doc.name}
                          </DocLink>
                          <span className="text-[10px] text-gray-500">
                            Uploaded{" "}
                            {doc.uploadedAt
                              ? new Date(doc.uploadedAt).toLocaleDateString(
                                  "en-GB",
                                )
                              : ""}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="mt-3 border-t border-gray-100 pt-3 space-y-2">
                <p className="text-[11px] font-semibold text-gray-700">
                  Attach new document
                </p>
                <Input
                  type="text"
                  value={newDocName}
                  onChange={(e) => setNewDocName(e.target.value)}
                  className="text-xs py-1.5"
                  placeholder="Document name (e.g. Invoice, Draft BL, Packing list)"
                />
                <Input
                  type="url"
                  value={newDocUrl}
                  onChange={(e) => setNewDocUrl(e.target.value)}
                  className="text-xs py-1.5"
                  placeholder="Public file URL (e.g. S3, Cloudinary, SharePoint link)"
                />
                <input
                  ref={desktopDocFileInputRef}
                  type="file"
                  onChange={(e) => {
                    const file = e.target.files?.[0] || null;
                    setNewDocFile(file);
                    if (file && !newDocName.trim()) {
                      setNewDocName(file.name);
                    }
                  }}
                  className="text-xs"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={handleAddDocument}
                    disabled={docSaving}
                    className="inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#FFA500] hover:text-black transition disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {docSaving ? "Saving…" : "Add document"}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleUploadDocument(desktopDocFileInputRef)}
                    disabled={docSaving}
                    className="inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-md bg-[#FFA500] text-black hover:bg-[#1A2930] hover:text-white transition disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {docSaving ? "Uploading…" : "Upload file"}
                  </button>
                </div>
              </div>
            </Card>
          </div>

          {/* Feedback request (desktop card) */}
          <div className="hidden xl:block">
            <Card title="Customer feedback">
            {feedbackError ? (
              <p className="text-[11px] text-red-600 bg-red-50 border border-red-200 px-3 py-2 rounded-md mb-2">
                {feedbackError}
              </p>
            ) : null}
            {feedbackMsg ? (
              <p className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-md mb-2">
                {feedbackMsg}
              </p>
            ) : null}
            {feedbackLink ? (
              <div className="flex items-center gap-2 rounded-md border border-gray-200 bg-gray-50 px-3 py-2 mb-2">
                <span className="flex-1 truncate text-[11px] text-gray-600">{feedbackLink}</span>
                <button
                  type="button"
                  onClick={handleCopyFeedbackLink}
                  className="shrink-0 text-[11px] font-semibold text-[#1A2930] hover:text-[#FFA500]"
                >
                  {feedbackLinkCopied ? "Copied!" : "Copy link"}
                </button>
              </div>
            ) : null}

            <div className="space-y-2">
              <Field label="Name">
                <Input
                  value={feedbackForm.clientName}
                  onChange={handleFeedbackChange("clientName")}
                />
              </Field>
              <Field label="Title (optional)">
                <Input
                  value={feedbackForm.clientTitle}
                  onChange={handleFeedbackChange("clientTitle")}
                  placeholder="Director of Procurement"
                />
              </Field>
              <Field label="Organisation">
                <Input
                  value={feedbackForm.organisation}
                  onChange={handleFeedbackChange("organisation")}
                />
              </Field>
              <Field label="Email">
                <Input
                  type="email"
                  value={feedbackForm.email}
                  onChange={handleFeedbackChange("email")}
                />
              </Field>
              <Field label="Context (optional, shown in the email)">
                <Input
                  value={feedbackForm.context}
                  onChange={handleFeedbackChange("context")}
                  placeholder="Air freight \u2014 lab equipment"
                />
              </Field>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleRequestFeedback}
                  disabled={feedbackSending}
                  className="inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#FFA500] hover:text-black transition disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {feedbackSending ? "Sending\u2026" : "Send feedback request"}
                </button>
              </div>
            </div>
            </Card>
          </div>

          {/* Desktop save button */}
          <div className="hidden xl:flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="
                bg-[#1A2930] text-white
                px-6 py-2.5 rounded-md
                hover:bg-[#FFA500] hover:text-black
                font-semibold text-sm transition
                disabled:opacity-60 disabled:cursor-not-allowed
              "
            >
              {saving ? "Saving changes..." : "Update shipment"}
            </button>
          </div>
        </div>

        {/* Mobile sticky CTA */}
        <div className="xl:hidden sticky bottom-0 left-0 right-0 pb-3 mt-2">
          <div className="bg-white/95 backdrop-blur border border-slate-200 rounded-md p-3 shadow-lg flex items-center justify-between gap-3">
            <div className="text-[11px] text-gray-600">
              <p className="font-semibold text-[#1A2930]">Ready to save?</p>
              <p>Updates status, payment, route, parties, cargo & docs.</p>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="
                shrink-0
                bg-[#1A2930] text-white
                px-4 py-2 rounded-md
                hover:bg-[#FFA500] hover:text-black
                font-semibold text-sm transition
                disabled:opacity-60 disabled:cursor-not-allowed
              "
            >
              {saving ? "Saving..." : "Save"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};

export default Shipment;
