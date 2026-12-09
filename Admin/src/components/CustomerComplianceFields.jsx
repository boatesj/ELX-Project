import { checkEori, checkTin } from "../utils/taxIds";

const THEMES = {
  light: {
    box: "bg-white rounded-md shadow-sm border border-slate-100 px-4 py-3",
    title: "text-xs font-semibold uppercase tracking-[0.18em] text-gray-500",
    sub: "text-[11px] text-gray-500 mt-1",
    label: "text-xs font-semibold text-gray-700",
    input: "border border-[#555] px-3 py-2 rounded outline-none text-sm w-full bg-white",
    inputBad: "border border-red-500 px-3 py-2 rounded outline-none text-sm w-full bg-white",
    hint: "text-[11px] text-gray-500",
    divider: "border-t border-slate-100",
  },
  dark: {
    box: "rounded-2xl border border-white/10 bg-white/5 px-4 py-4",
    title: "text-xs font-semibold uppercase tracking-[0.18em] text-white/60",
    sub: "text-[11px] text-white/50 mt-1",
    label: "block text-xs font-semibold text-white/70",
    input:
      "w-full rounded-xl bg-[#0B1118] border border-white/10 px-3 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-[#FFA500]/40",
    inputBad:
      "w-full rounded-xl bg-[#0B1118] border border-red-400 px-3 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-red-400/40",
    hint: "text-[11px] text-white/50",
    divider: "border-t border-white/10",
  },
};

/**
 * Contact person + customs IDs (Ghana TIN, UK EORI) for a customer record.
 *
 * Props:
 *   accountType     "Business" | "Individual" | "Institution"
 *   contactPerson   { name, position, email, phone }
 *   taxIds          { tin, eori }
 *   onContactChange (field, value) => void
 *   onTaxChange     (field, value) => void
 *   theme           "light" | "dark"
 */
function CustomerComplianceFields({
  accountType,
  contactPerson = {},
  taxIds = {},
  onContactChange,
  onTaxChange,
  theme = "light",
}) {
  const t = THEMES[theme] || THEMES.light;
  const isOrg = accountType !== "Individual";
  const tin = checkTin(taxIds.tin);
  const eori = checkEori(taxIds.eori);

  const contactField = (field, label, placeholder, type = "text") => (
    <div className="flex flex-col gap-1">
      <label className={t.label} htmlFor={`contact-${field}`}>
        {label}
      </label>
      <input
        id={`contact-${field}`}
        type={type}
        value={contactPerson[field] || ""}
        placeholder={placeholder}
        onChange={(e) => onContactChange(field, e.target.value)}
        className={t.input}
      />
    </div>
  );

  return (
    <div className={`${t.box} space-y-4`}>
      {isOrg ? (
        <div>
          <h3 className={t.title}>Contact person</h3>
          <p className={t.sub}>
            The person you deal with at this {accountType === "Institution" ? "institution" : "company"}.
          </p>
          <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
            {contactField("name", "Name", "Dr Ama Owusu")}
            {contactField("position", "Position (optional)", "Registrar")}
            {contactField("email", "Email", "registrar@university.edu.gh", "email")}
            {contactField("phone", "Telephone", "+233 24 000 0000")}
          </div>
        </div>
      ) : null}

      <div className={isOrg ? `${t.divider} pt-4` : ""}>
        <h3 className={t.title}>Customs IDs</h3>
        <p className={t.sub}>
          Printed on customs paperwork. Spaces and lowercase are tidied automatically.
        </p>

        <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="flex flex-col gap-1">
            <label className={t.label} htmlFor="tax-tin">
              Ghana TIN / Ghana Card PIN
            </label>
            <input
              id="tax-tin"
              type="text"
              value={taxIds.tin || ""}
              placeholder="V0005916100"
              onChange={(e) => onTaxChange("tin", e.target.value)}
              onBlur={() => tin.ok && tin.value && onTaxChange("tin", tin.value)}
              className={tin.ok ? t.input : t.inputBad}
              autoComplete="off"
              spellCheck={false}
            />
            {!tin.ok ? (
              <span className="text-red-500 text-[11px]">{tin.message}</span>
            ) : tin.warning ? (
              <span className="text-amber-600 text-[11px]">{tin.warning}</span>
            ) : tin.value ? (
              <span className="text-emerald-600 text-[11px]">✓ {tin.label}</span>
            ) : (
              <span className={t.hint}>
                Needed by Ghana customs for the consignee (importer). Add it before their first shipment.
              </span>
            )}
          </div>

          <div className="flex flex-col gap-1">
            <label className={t.label} htmlFor="tax-eori">
              EORI number (optional)
            </label>
            <input
              id="tax-eori"
              type="text"
              value={taxIds.eori || ""}
              placeholder="GB123456789000"
              onChange={(e) => onTaxChange("eori", e.target.value)}
              onBlur={() => eori.ok && eori.value && onTaxChange("eori", eori.value)}
              className={eori.ok ? t.input : t.inputBad}
              autoComplete="off"
              spellCheck={false}
            />
            {!eori.ok ? (
              <span className="text-red-500 text-[11px]">{eori.message}</span>
            ) : eori.value ? (
              <span className="text-emerald-600 text-[11px]">✓ {eori.label}</span>
            ) : (
              <span className={t.hint}>For UK exporters (the shipper). Can be added later.</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default CustomerComplianceFields;
