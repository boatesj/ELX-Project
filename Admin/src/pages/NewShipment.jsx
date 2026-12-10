import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import { authRequest } from "../requestMethods";
import CustomerPicker from "../components/CustomerPicker";
import PortPicker from "../components/PortPicker";
import { checkEori, checkTin } from "../utils/taxIds";

// New booking / quote. Built around who pays (the customer), who ships
// (the customer, or e.g. a UK producer) and who receives (usually the customer).

const SERVICES = [
  { value: "sea_freight", label: "Sea freight" },
  { value: "air_freight", label: "Air freight" },
];

// cargoType -> backend mode
const CARGO = {
  sea_freight: [
    { value: "container", label: "FCL – full container", mode: "Container" },
    { value: "lcl", label: "LCL – shared container", mode: "LCL" },
    { value: "vehicle", label: "RoRo – vehicle", mode: "RoRo" },
  ],
  air_freight: [
    { value: "secure_documents", label: "Secure documents", mode: "Documents" },
    { value: "boxes", label: "Boxes / cartons", mode: "Air" },
    { value: "pallets", label: "Pallets", mode: "Air" },
    { value: "general", label: "General cargo", mode: "Air" },
  ],
};

const CONTAINER_SIZES = ["20ft", "40ft", "40ft HC"];
const PACKAGE_TYPES = ["Box", "Carton", "Pallet", "Crate", "Envelope", "Other"];
const GHANA_RE = /ghana|tema|takoradi|accra|kotoka|\bacc\b|kumasi/i;

const inputCls = "border border-gray-300 rounded px-3 py-2 text-sm bg-white w-full";
const smallInput = "border border-gray-300 rounded px-2 py-1.5 text-xs bg-white w-full";
const labelCls = "text-xs font-medium text-gray-700";
const hintCls = "text-[10px] text-gray-500 mt-0.5";

const today = () => new Date().toISOString().slice(0, 10);
const num = (v) => (v === "" || v === null || v === undefined || !Number.isFinite(Number(v)) ? 0 : Number(v));
const blankPackage = () => ({ key: Math.random().toString(36).slice(2), type: "Box", quantity: "1", lengthCm: "", widthCm: "", heightCm: "", weightKg: "" });

const customerAddress = (c) =>
  [c?.address, c?.city, c?.postcode, c?.country]
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter(Boolean)
    .join(", ");

const Section = ({ title, subtitle, children, step }) => (
  <section className="bg-white rounded-md shadow-sm border border-slate-100 p-4 space-y-3">
    <div>
      <h3 className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">
        {step ? <span className="text-[#FFA500] mr-1.5">{step}</span> : null}
        {title}
      </h3>
      {subtitle ? <p className="text-[11px] text-gray-500 mt-1">{subtitle}</p> : null}
    </div>
    {children}
  </section>
);

const Field = ({ label, hint, children, className = "" }) => (
  <label className={`flex flex-col gap-1 ${className}`}>
    <span className={labelCls}>{label}</span>
    {children}
    {hint ? <span className={hintCls}>{hint}</span> : null}
  </label>
);

function Choice({ options, value, onChange }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={`px-3 py-1.5 text-xs font-semibold rounded-full border transition ${
            value === o.value ? "bg-[#1A2930] text-white border-[#1A2930]" : "border-gray-300 text-[#1A2930] hover:border-[#1A2930]"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Shippers used on earlier jobs (e.g. the UK certificate producer). */
function ShipperSuggestions({ query, onPick }) {
  const [rows, setRows] = useState([]);
  useEffect(() => {
    let alive = true;
    const id = setTimeout(async () => {
      try {
        const res = await authRequest.get("/shipments/shippers", { params: { q: query || undefined } });
        if (alive) setRows(Array.isArray(res.data) ? res.data : []);
      } catch {
        if (alive) setRows([]);
      }
    }, 250);
    return () => {
      alive = false;
      clearTimeout(id);
    };
  }, [query]);

  if (!rows.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      <span className="text-[10px] text-gray-500 self-center">Used before:</span>
      {rows.slice(0, 6).map((r) => (
        <button
          key={r.name}
          type="button"
          onClick={() => onPick(r)}
          className="px-2.5 py-1 text-[11px] rounded-full border border-gray-300 text-[#1A2930] hover:border-[#FFA500] hover:bg-[#FFA500]/10"
          title={`${r.jobs} job${r.jobs === 1 ? "" : "s"}${r.eori ? ` · EORI ${r.eori}` : ""}`}
        >
          {r.name}
        </button>
      ))}
    </div>
  );
}

const NewShipment = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialCustomerId = searchParams.get("customer");

  const [customer, setCustomer] = useState(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const [form, setForm] = useState({
    recordType: "quote", // "quote" | "shipment"
    serviceType: "air_freight",
    cargoType: "secure_documents",
    containerSize: "40ft HC",

    origin: "",
    destination: "",

    shipperIsCustomer: false,
    shipperName: "",
    shipperEmail: "",
    shipperPhone: "",
    shipperAddress: "",
    shipperEori: "",

    consigneeIsCustomer: true,
    consigneeName: "",
    consigneeEmail: "",
    consigneePhone: "",
    consigneeAddress: "",
    consigneeTin: "",

    pickupDate: "",
    pickupAddress: "",
    pickupContactName: "",
    pickupContactPhone: "",
    shippingDate: "",
    bookedAt: today(),

    description: "",
    documentsCount: "",
    priceGBP: "",
    notes: "",
  });
  const [packages, setPackages] = useState([blankPackage()]);

  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e?.target ? e.target.value : e }));
  const isAir = form.serviceType === "air_freight";
  const cargoOptions = CARGO[form.serviceType];
  const cargo = cargoOptions.find((c) => c.value === form.cargoType) || cargoOptions[0];
  const usesPackages = !(form.serviceType === "sea_freight" && ["container", "vehicle"].includes(form.cargoType));

  const setService = (value) =>
    setForm((f) => ({ ...f, serviceType: value, cargoType: CARGO[value][0].value, origin: "", destination: "" }));

  // ---- Packages totals ----
  const totals = useMemo(() => {
    let count = 0;
    let kg = 0;
    let cbm = 0;
    let volKg = 0;
    for (const p of packages) {
      const q = num(p.quantity) || 0;
      count += q;
      kg += num(p.weightKg) * q;
      const vol = num(p.lengthCm) * num(p.widthCm) * num(p.heightCm);
      cbm += (vol / 1e6) * q;
      volKg += (vol / 6000) * q; // IATA volumetric divisor
    }
    return {
      count,
      kg: Math.round(kg * 10) / 10,
      cbm: Math.round(cbm * 1000) / 1000,
      volKg: Math.round(volKg * 10) / 10,
      chargeable: Math.round(Math.max(kg, volKg) * 10) / 10,
    };
  }, [packages]);
  const setPkg = (key, field) => (e) =>
    setPackages((rows) => rows.map((r) => (r.key === key ? { ...r, [field]: e.target.value } : r)));

  // ---- Customer (payer) ----
  const handleCustomerChange = (c) => {
    setCustomer(c);
    if (!c) return;
    setForm((f) => ({
      ...f,
      // A company shipping its own goods (e.g. Great Angel) is usually also the shipper
      shipperIsCustomer: f.shipperIsCustomer || (c.accountType !== "Institution" && !f.shipperName),
    }));
  };

  const customerTin = customer?.taxIds?.tin || "";
  const ghanaBound = GHANA_RE.test(`${form.destination} ${form.consigneeAddress}`);

  // ---- Shipper pick from history ----
  const pickShipper = (r) =>
    setForm((f) => ({
      ...f,
      shipperName: r.name || "",
      shipperEmail: r.email || "",
      shipperPhone: r.phone || "",
      shipperAddress: r.address || "",
      shipperEori: r.eori || "",
      pickupAddress: f.pickupAddress || r.pickupAddress || r.address || "",
    }));

  const eoriCheck = form.shipperEori ? checkEori(form.shipperEori) : { ok: true };
  const tinCheck = !form.consigneeIsCustomer && form.consigneeTin ? checkTin(form.consigneeTin) : { ok: true };

  // ---- Submit ----
  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg("");

    if (!customer?._id) {
      setErrorMsg("Choose the customer who is paying for this shipment.");
      return;
    }
    if (!eoriCheck.ok) {
      setErrorMsg(`Shipper EORI: ${eoriCheck.message}`);
      return;
    }
    if (!tinCheck.ok) {
      setErrorMsg(`Consignee TIN: ${tinCheck.message}`);
      return;
    }

    const custAddress = customerAddress(customer);
    const shipper = form.shipperIsCustomer
      ? {
          name: customer.fullname,
          email: customer.email,
          phone: customer.phone || "",
          address: custAddress || "Address to be confirmed",
          eori: customer.taxIds?.eori || undefined,
        }
      : {
          name: form.shipperName.trim(),
          email: form.shipperEmail.trim(),
          phone: form.shipperPhone.trim(),
          address: form.shipperAddress.trim() || "Address to be confirmed",
          eori: form.shipperEori.trim() || undefined,
        };
    const consignee = form.consigneeIsCustomer
      ? {
          name: customer.fullname,
          email: customer.contactPerson?.email || customer.email || "",
          phone: customer.contactPerson?.phone || customer.phone || "",
          address: custAddress || "Address to be confirmed",
          tin: customerTin || undefined,
        }
      : {
          name: form.consigneeName.trim(),
          email: form.consigneeEmail.trim(),
          phone: form.consigneePhone.trim(),
          address: form.consigneeAddress.trim() || "Address to be confirmed",
          tin: form.consigneeTin.trim() || undefined,
        };

    const pkgRows = usesPackages
      ? packages
          .filter((p) => num(p.quantity) > 0 && (num(p.weightKg) || num(p.lengthCm) || p.type))
          .map((p) => ({
            type: p.type,
            quantity: num(p.quantity) || 1,
            lengthCm: num(p.lengthCm) || undefined,
            widthCm: num(p.widthCm) || undefined,
            heightCm: num(p.heightCm) || undefined,
            weightKg: num(p.weightKg) || undefined,
          }))
      : [];

    const payload = {
      customer: customer._id,
      referenceNo: `ELL-${isAir ? "AIR" : "SEA"}-${Date.now().toString().slice(-6)}`,
      shipmentType: "export",
      serviceLevel: isAir ? "door_to_door" : "port_to_port",
      serviceType: form.serviceType,
      cargoType: cargo.value,
      mode: cargo.mode,
      status: form.recordType === "quote" ? "pending" : "booked",

      shipper,
      consignee,
      ports: { originPort: form.origin, destinationPort: form.destination },

      cargo: {
        description: form.description.trim(),
        ...(pkgRows.length
          ? {
              packages: pkgRows,
              packageCount: totals.count || undefined,
              weight: totals.kg ? `${totals.kg} kg` : undefined,
              volumeCbm: totals.cbm || undefined,
            }
          : {}),
        ...(form.cargoType === "container" ? { container: { size: form.containerSize } } : {}),
        ...(form.cargoType === "secure_documents"
          ? { documentsShipment: { secure: true, count: num(form.documentsCount) || undefined, docTypes: ["certificates"] } }
          : {}),
      },

      ...(isAir
        ? {
            pickup: {
              date: form.pickupDate || undefined,
              address: (form.pickupAddress || shipper.address || "").trim(),
              contactName: form.pickupContactName.trim(),
              contactPhone: form.pickupContactPhone.trim(),
            },
          }
        : {}),

      shippingDate: form.shippingDate || undefined,
      bookedAt: form.bookedAt || undefined,
      priceGBP: num(form.priceGBP) || undefined,
      internalNotes: form.notes.trim(),
    };

    try {
      setSaving(true);
      const res = await authRequest.post("/shipments", payload);
      const created = res.data?.shipment || res.data?.data || res.data;
      // Open the new job so the invoice and packing list can be added straight away
      navigate(created?._id ? `/shipments/${created._id}` : "/shipments");
    } catch (error) {
      const details = error.response?.data?.errors || [];
      setErrorMsg(details[0]?.message || error.response?.data?.message || "We couldn't create this shipment. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const submitLabel = saving ? "Creating…" : form.recordType === "quote" ? "Create quote" : "Create booking";

  return (
    <div className="bg-[#D9D9D9] rounded-md p-3 sm:p-5 lg:p-[30px] font-montserrat">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between mb-4">
        <div>
          <h2 className="text-[20px] sm:text-[22px] font-semibold text-[#1A2930]">New shipment / quote</h2>
          <p className="text-xs text-gray-600 mt-1">Who pays, who ships, what's going where. Prices and documents can be added after.</p>
        </div>
        <div className="inline-flex rounded-full bg-[#F3F4F6] p-1 text-xs font-semibold self-start">
          {[
            ["quote", "Quote", "bg-[#FFA500] text-[#1A2930]"],
            ["shipment", "Booking", "bg-[#1A2930] text-white"],
          ].map(([v, l, on]) => (
            <button
              key={v}
              type="button"
              onClick={() => setForm((f) => ({ ...f, recordType: v }))}
              className={`px-4 py-1.5 rounded-full transition ${form.recordType === v ? on : "text-gray-600 hover:text-gray-900"}`}
            >
              {l}
            </button>
          ))}
        </div>
      </div>

      {errorMsg ? (
        <p className="mb-4 text-xs text-red-600 bg-red-50 border border-red-200 px-3 py-2 rounded-md">{errorMsg}</p>
      ) : null}

      <form onSubmit={handleSubmit}>
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_340px] gap-4 lg:gap-6">
          <div className="space-y-4">
            {/* 1. Who pays */}
            <Section step="1" title="Who's paying" subtitle="The customer account this job belongs to. Quotes and updates go to them.">
              <CustomerPicker value={customer} onChange={handleCustomerChange} initialId={initialCustomerId} />
              {customer ? (
                <div className="rounded-md bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-gray-700 grid sm:grid-cols-2 gap-1">
                  <span>
                    <span className="text-gray-500">Emails go to: </span>
                    {customer.contactPerson?.email
                      ? `${customer.contactPerson.name || "Contact"} <${customer.contactPerson.email}>`
                      : customer.email}
                  </span>
                  <span>
                    <span className="text-gray-500">Ghana TIN: </span>
                    {customerTin || <span className="text-amber-700 font-semibold">not on file</span>}
                  </span>
                  {!customerTin && ghanaBound && form.consigneeIsCustomer ? (
                    <span className="sm:col-span-2 text-amber-700">
                      Ghana customs need the consignee's TIN.{" "}
                      <Link to={`/users/${customer._id}`} className="underline font-semibold">
                        Add it to their record
                      </Link>
                      .
                    </span>
                  ) : null}
                </div>
              ) : null}
            </Section>

            {/* 2. Service, cargo, route */}
            <Section step="2" title="Service & route">
              <div className="space-y-3">
                <Choice options={SERVICES} value={form.serviceType} onChange={setService} />
                <Choice options={cargoOptions} value={form.cargoType} onChange={(v) => setForm((f) => ({ ...f, cargoType: v }))} />
                {form.cargoType === "container" ? (
                  <Field label="Container size">
                    <select value={form.containerSize} onChange={set("containerSize")} className={`${inputCls} sm:w-48`}>
                      {CONTAINER_SIZES.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </Field>
                ) : null}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Field label={isAir ? "From (airport)" : "From (port)"}>
                    <PortPicker
                      value={form.origin}
                      onChange={(v) => setForm((f) => ({ ...f, origin: v }))}
                      isAir={isAir}
                      direction="origin"
                      placeholder={isAir ? "Heathrow (LHR)" : "London Gateway"}
                    />
                  </Field>
                  <Field label={isAir ? "To (airport)" : "To (port)"}>
                    <PortPicker
                      value={form.destination}
                      onChange={(v) => setForm((f) => ({ ...f, destination: v }))}
                      isAir={isAir}
                      direction="destination"
                      placeholder={isAir ? "Kotoka (ACC)" : "Tema"}
                    />
                  </Field>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {isAir ? (
                    <Field label="Pickup date">
                      <input type="date" value={form.pickupDate} onChange={set("pickupDate")} className={inputCls} />
                    </Field>
                  ) : null}
                  <Field label={isAir ? "Flight date (if known)" : "Sailing / ready date"}>
                    <input type="date" value={form.shippingDate} onChange={set("shippingDate")} className={inputCls} />
                  </Field>
                  <Field label="Booking date" hint="Change it when entering past orders.">
                    <input type="date" value={form.bookedAt} max={today()} onChange={set("bookedAt")} className={inputCls} />
                  </Field>
                </div>
              </div>
            </Section>

            {/* 3. Parties */}
            <Section step="3" title="Shipper & consignee">
              <div className="space-y-2">
                <p className={labelCls}>Shipper (who hands over the goods)</p>
                <Choice
                  options={[
                    { value: "customer", label: "The customer" },
                    { value: "other", label: "Another company (e.g. UK producer)" },
                  ]}
                  value={form.shipperIsCustomer ? "customer" : "other"}
                  onChange={(v) => setForm((f) => ({ ...f, shipperIsCustomer: v === "customer" }))}
                />
                {!form.shipperIsCustomer ? (
                  <div className="space-y-2">
                    <ShipperSuggestions query={form.shipperName} onPick={pickShipper} />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <Field label="Company name">
                        <input value={form.shipperName} onChange={set("shipperName")} className={inputCls} required={!form.shipperIsCustomer} />
                      </Field>
                      <Field label="Email">
                        <input type="email" value={form.shipperEmail} onChange={set("shipperEmail")} className={inputCls} required={!form.shipperIsCustomer} />
                      </Field>
                      <Field label="Phone">
                        <input value={form.shipperPhone} onChange={set("shipperPhone")} className={inputCls} />
                      </Field>
                      <Field
                        label="EORI (optional)"
                        hint={!eoriCheck.ok ? <span className="text-red-600">{eoriCheck.message}</span> : "UK exporters: GB + 12 digits."}
                      >
                        <input
                          value={form.shipperEori}
                          onChange={set("shipperEori")}
                          className={`${inputCls} ${!eoriCheck.ok ? "border-red-400" : ""}`}
                          placeholder="GB123456789000"
                        />
                      </Field>
                      <Field label="Address" className="sm:col-span-2">
                        <input value={form.shipperAddress} onChange={set("shipperAddress")} className={inputCls} />
                      </Field>
                    </div>
                  </div>
                ) : customer ? (
                  <p className="text-[11px] text-gray-500">
                    {customer.fullname} · {customerAddress(customer) || "address on their record"}
                  </p>
                ) : null}
              </div>

              {isAir ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                  <Field label="Pickup address" className="sm:col-span-3" hint="Where the airline's driver collects from. Defaults to the shipper's address.">
                    <input
                      value={form.pickupAddress}
                      onChange={set("pickupAddress")}
                      className={inputCls}
                      placeholder={form.shipperIsCustomer ? customerAddress(customer) : form.shipperAddress}
                    />
                  </Field>
                  <Field label="Pickup contact">
                    <input value={form.pickupContactName} onChange={set("pickupContactName")} className={inputCls} />
                  </Field>
                  <Field label="Contact phone">
                    <input value={form.pickupContactPhone} onChange={set("pickupContactPhone")} className={inputCls} />
                  </Field>
                </div>
              ) : null}

              <div className="space-y-2 pt-2 border-t border-slate-100">
                <p className={labelCls}>Consignee (who receives the goods)</p>
                <label className="flex items-center gap-2 text-xs text-gray-700">
                  <input
                    type="checkbox"
                    checked={form.consigneeIsCustomer}
                    onChange={(e) => setForm((f) => ({ ...f, consigneeIsCustomer: e.target.checked }))}
                  />
                  The customer is the consignee
                </label>
                {!form.consigneeIsCustomer ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <Field label="Name">
                      <input value={form.consigneeName} onChange={set("consigneeName")} className={inputCls} required={!form.consigneeIsCustomer} />
                    </Field>
                    <Field label="Email">
                      <input type="email" value={form.consigneeEmail} onChange={set("consigneeEmail")} className={inputCls} />
                    </Field>
                    <Field label="Phone">
                      <input value={form.consigneePhone} onChange={set("consigneePhone")} className={inputCls} />
                    </Field>
                    <Field label="TIN (Ghana)" hint={!tinCheck.ok ? <span className="text-red-600">{tinCheck.message}</span> : ""}>
                      <input
                        value={form.consigneeTin}
                        onChange={set("consigneeTin")}
                        className={`${inputCls} ${!tinCheck.ok ? "border-red-400" : ""}`}
                        placeholder="V0005916100"
                      />
                    </Field>
                    <Field label="Address" className="sm:col-span-2">
                      <input value={form.consigneeAddress} onChange={set("consigneeAddress")} className={inputCls} />
                    </Field>
                  </div>
                ) : customer ? (
                  <p className="text-[11px] text-gray-500">
                    {customer.fullname}
                    {customerTin ? ` · TIN ${customerTin}` : ""} · {customerAddress(customer) || "address on their record"}
                  </p>
                ) : null}
              </div>
            </Section>

            {/* 4. Cargo */}
            <Section step="4" title="Cargo">
              <Field label="Description of goods">
                <input
                  value={form.description}
                  onChange={set("description")}
                  className={inputCls}
                  placeholder={form.cargoType === "secure_documents" ? "e.g. Blank secure degree certificates" : "e.g. Household goods and furniture"}
                />
              </Field>
              {form.cargoType === "secure_documents" ? (
                <Field label="Number of documents (optional)" className="sm:w-60">
                  <input type="number" min="0" value={form.documentsCount} onChange={set("documentsCount")} className={inputCls} />
                </Field>
              ) : null}

              {usesPackages ? (
                <div className="space-y-2">
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[560px]">
                      <thead>
                        <tr className="text-left text-[10px] uppercase tracking-wide text-gray-500">
                          <th className="py-1 pr-2 font-semibold">Type</th>
                          <th className="py-1 pr-2 font-semibold w-16">Qty</th>
                          <th className="py-1 pr-2 font-semibold" colSpan={3}>
                            L × W × H (cm, each)
                          </th>
                          <th className="py-1 pr-2 font-semibold w-20">kg each</th>
                          <th className="w-8" />
                        </tr>
                      </thead>
                      <tbody>
                        {packages.map((p) => (
                          <tr key={p.key}>
                            <td className="pr-2 py-1">
                              <select value={p.type} onChange={setPkg(p.key, "type")} className={smallInput}>
                                {PACKAGE_TYPES.map((t) => (
                                  <option key={t}>{t}</option>
                                ))}
                              </select>
                            </td>
                            {["quantity", "lengthCm", "widthCm", "heightCm", "weightKg"].map((k) => (
                              <td key={k} className="pr-2 py-1">
                                <input type="number" min="0" step="any" value={p[k]} onChange={setPkg(p.key, k)} className={smallInput} />
                              </td>
                            ))}
                            <td className="py-1 text-right">
                              {packages.length > 1 ? (
                                <button
                                  type="button"
                                  onClick={() => setPackages((rows) => rows.filter((r) => r.key !== p.key))}
                                  className="text-red-600 text-xs px-1"
                                  aria-label="Remove row"
                                >
                                  ✕
                                </button>
                              ) : null}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setPackages((rows) => [...rows, blankPackage()])}
                      className="px-2.5 py-1 text-[11px] font-semibold rounded-md border border-[#1A2930]/30 text-[#1A2930] hover:bg-[#1A2930] hover:text-white transition"
                    >
                      + Row
                    </button>
                    <p className="text-xs text-[#1A2930]">
                      <span className="font-semibold">{totals.count}</span> package{totals.count === 1 ? "" : "s"} ·{" "}
                      <span className="font-semibold">{totals.kg} kg</span> gross
                      {totals.cbm ? ` · ${totals.cbm} m³` : ""}
                      {isAir && totals.volKg ? (
                        <span className="text-gray-500">
                          {" "}
                          · volumetric {totals.volKg} kg · chargeable ≈ {totals.chargeable} kg (guide only)
                        </span>
                      ) : null}
                    </p>
                  </div>
                  <p className={hintCls}>
                    Your own count. The producer's invoice and packing list go in Customs documents on the next screen, where they're checked
                    against each other.
                  </p>
                </div>
              ) : null}
            </Section>
          </div>

          {/* Right column */}
          <div className="space-y-4">
            <Section title="Price & notes" subtitle="Internal – not shown to the customer.">
              <Field label="We're charging (£)" hint="Goes into Job money. Leave blank if not priced yet.">
                <input type="number" min="0" step="0.01" value={form.priceGBP} onChange={set("priceGBP")} className={inputCls} placeholder="e.g. 8000" />
              </Field>
              <Field label="Internal notes">
                <textarea rows={4} value={form.notes} onChange={set("notes")} className={inputCls} placeholder="e.g. Graduation 20 Feb – must land by 10 Feb" />
              </Field>
            </Section>

            <div className="bg-white rounded-md shadow-sm border border-slate-100 p-4 space-y-3 lg:sticky lg:top-4">
              <dl className="text-xs text-gray-700 space-y-1">
                <div className="flex justify-between gap-2">
                  <dt className="text-gray-500">Customer</dt>
                  <dd className="text-right font-medium">{customer?.fullname || "—"}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-gray-500">Service</dt>
                  <dd className="text-right">
                    {isAir ? "Air" : "Sea"} · {cargo.label}
                    {form.cargoType === "container" ? ` · ${form.containerSize}` : ""}
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-gray-500">Route</dt>
                  <dd className="text-right">{form.origin && form.destination ? `${form.origin} → ${form.destination}` : "—"}</dd>
                </div>
                {usesPackages ? (
                  <div className="flex justify-between gap-2">
                    <dt className="text-gray-500">Cargo</dt>
                    <dd className="text-right">
                      {totals.count} pkg · {totals.kg} kg
                    </dd>
                  </div>
                ) : null}
              </dl>
              <button
                type="submit"
                disabled={saving}
                className="w-full px-4 py-2.5 text-sm font-semibold rounded-md bg-[#1A2930] text-white hover:bg-[#FFA500] hover:text-[#1A2930] transition disabled:opacity-50"
              >
                {submitLabel}
              </button>
              <p className={hintCls}>Opens the new shipment so you can upload the invoice and packing list.</p>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
};

export default NewShipment;
