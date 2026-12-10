const PDFDocument = require("pdfkit");

// Same brand palette as generateQuotePdf.js / generateCustomerShipmentsPdf.js
const BRAND = {
  dark: "#1A2930",
  orange: "#FFA500",
  grey: "#6B7280",
  lightGrey: "#F3F4F6",
  line: "#E5E7EB",
  red: "#B91C1C",
  green: "#15803D",
};

const gbp = (n) =>
  n === null || n === undefined || !Number.isFinite(Number(n))
    ? "—"
    : `£${Number(n).toLocaleString("en-GB", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
// Helvetica has no arrow glyph
const pdfSafe = (v) => String(v).replace(/\s*→\s*/g, " to ");
const pct = (n) => (n === null || n === undefined ? "—" : `${n}%`);

function formatDate(d) {
  if (!d) return "—";
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

function periodLabel(report) {
  const from = new Date(report.from);
  const lastDay = new Date(new Date(report.to).getTime() - 24 * 60 * 60 * 1000);
  const wholeMonth =
    from.getUTCDate() === 1 &&
    new Date(report.to).getUTCDate() === 1 &&
    (new Date(report.to).getUTCMonth() - from.getUTCMonth() + 12) % 12 === 1 &&
    new Date(report.to) - from < 32 * 24 * 60 * 60 * 1000;
  if (wholeMonth) return from.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  return `${formatDate(from)} – ${formatDate(lastDay)}`;
}

/**
 * Landscape A4 shipping report.
 * @param {object} report output of buildShipmentReport
 * @param {object} settings admin settings singleton (optional)
 * @param {object} opts { title, customerName }
 * @returns {Promise<Buffer>}
 */
function generateShipmentReportPdf(report, settings = {}, opts = {}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: "A4", layout: "landscape", bufferPages: true });
    const buffers = [];
    doc.on("data", (c) => buffers.push(c));
    doc.on("end", () => resolve(Buffer.concat(buffers)));
    doc.on("error", reject);

    const companyName = settings?.company?.companyName || "Ellcworth Express Ltd";
    const tradingName = settings?.company?.tradingName || "Ellcworth Express";
    const pageW = doc.page.width;
    const left = 40;
    const right = pageW - 40;
    const width = right - left;
    const bottomLimit = doc.page.height - 50;
    const s = report.summary;

    // ── Header band ──────────────────────────────────────────────────────
    doc.rect(0, 0, pageW, 80).fill(BRAND.dark);
    doc.fillColor("#FFFFFF").fontSize(18).font("Helvetica-Bold").text(tradingName.toUpperCase(), left, 24);
    doc
      .fontSize(9)
      .font("Helvetica")
      .text(companyName, left, 48)
      .text("Internal report – contains costs and margins. Not for customers.", left, 60);
    doc.rect(0, 80, pageW, 4).fill(BRAND.orange);

    doc
      .fillColor(BRAND.dark)
      .fontSize(15)
      .font("Helvetica-Bold")
      .text(opts.title || "SHIPPING REPORT", left, 100);
    doc
      .fontSize(10)
      .font("Helvetica")
      .fillColor(BRAND.grey)
      .text(
        `${periodLabel(report)}${opts.customerName ? `  ·  ${opts.customerName}` : ""}  ·  jobs booked in the period  ·  generated ${formatDate(new Date())}`,
        left,
        120,
      );

    // ── Summary boxes ────────────────────────────────────────────────────
    const boxes = [
      ["JOBS", `${s.jobs}`, `${s.sea} sea · ${s.air} air`],
      ["BOOKED VALUE", gbp(s.priceGBP), s.jobs ? `avg ${gbp(s.avgPriceGBP)} per job` : ""],
      ["COSTS", gbp(s.costGBP), `${s.costedJobs} of ${s.jobs} jobs costed`],
      ["MARGIN", gbp(s.costedJobs ? s.marginGBP : null), s.costedJobs ? `${pct(s.marginPct)} on costed jobs` : "no costs recorded"],
      ["OWED ON THESE JOBS", gbp(s.outstandingGBP), `${gbp(s.receivedGBP)} received`],
      ["CASH IN / OUT", `${gbp(s.cashInGBP)} / ${gbp(s.cashOutGBP)}`, "paid to us / paid by us in period"],
    ];
    const gap = 8;
    const bw = (width - gap * (boxes.length - 1)) / boxes.length;
    let y = 142;
    boxes.forEach(([label, value, sub], i) => {
      const x = left + i * (bw + gap);
      doc.rect(x, y, bw, 52).fill(BRAND.lightGrey);
      doc.rect(x, y, 3, 52).fill(i === 3 ? BRAND.orange : BRAND.dark);
      doc.fontSize(7).font("Helvetica-Bold").fillColor(BRAND.grey).text(label, x + 9, y + 7, { width: bw - 14 });
      doc
        .fontSize(value.length > 12 ? 10.5 : 13)
        .font("Helvetica-Bold")
        .fillColor(BRAND.dark)
        .text(value, x + 9, y + 18, { width: bw - 14, height: 16, ellipsis: true });
      doc.fontSize(7).font("Helvetica").fillColor(BRAND.grey).text(sub, x + 9, y + 37, { width: bw - 14, height: 9, ellipsis: true });
    });
    y += 70;

    // ── Generic table ────────────────────────────────────────────────────
    const ensure = (needed, redraw) => {
      if (y + needed <= bottomLimit) return;
      doc.addPage();
      y = 40;
      if (redraw) redraw();
    };

    const table = (title, cols, rows, note) => {
      const totalW = cols.reduce((n, c) => n + c.w, 0);
      const scale = width / totalW;
      let x = left;
      const C = cols.map((c) => {
        const out = { ...c, x, w: c.w * scale };
        x += out.w;
        return out;
      });
      const header = () => {
        doc.rect(left, y, width, 18).fill(BRAND.lightGrey);
        doc.fontSize(7).font("Helvetica-Bold").fillColor(BRAND.grey);
        C.forEach((c) => doc.text(c.label, c.x + 4, y + 6, { width: c.w - 8, align: c.align || "left", lineBreak: false }));
        y += 18;
      };
      ensure(60);
      doc.fontSize(10).font("Helvetica-Bold").fillColor(BRAND.dark).text(title, left, y);
      y += 14;
      if (note) {
        doc.fontSize(7.5).font("Helvetica").fillColor(BRAND.grey).text(note, left, y, { width });
        y += 12;
      }
      header();
      if (!rows.length) {
        doc.fontSize(8.5).font("Helvetica").fillColor(BRAND.grey).text("Nothing in this period.", left + 4, y + 5);
        y += 22;
        return;
      }
      rows.forEach((r, i) => {
        ensure(18, header);
        if (i % 2 === 1) doc.rect(left, y, width, 17).fill("#FAFAFA");
        C.forEach((c) => {
          const v = r[c.key];
          const isNeg = c.money && typeof v === "string" && v.startsWith("-");
          doc
            .fontSize(8)
            .font(c.bold ? "Helvetica-Bold" : "Helvetica")
            .fillColor(isNeg ? BRAND.red : BRAND.dark)
            .text(v === undefined || v === null || v === "" ? "—" : pdfSafe(v), c.x + 4, y + 5, {
              width: c.w - 8,
              height: 10, // one line; longer text ends in "…"
              align: c.align || "left",
              ellipsis: true,
            });
        });
        doc.moveTo(left, y + 17).lineTo(right, y + 17).lineWidth(0.5).strokeColor(BRAND.line).stroke();
        y += 17;
      });
      y += 16;
    };

    const money = (n) => (n === null || n === undefined ? "—" : n < 0 ? `-${gbp(-n)}` : gbp(n));

    table(
      "By customer",
      [
        { key: "label", label: "CUSTOMER", w: 230, bold: true },
        { key: "jobs", label: "JOBS", w: 45, align: "right" },
        { key: "price", label: "BOOKED", w: 85, align: "right" },
        { key: "cost", label: "COSTS", w: 85, align: "right" },
        { key: "margin", label: "MARGIN", w: 85, align: "right", money: true },
        { key: "marginPct", label: "MARGIN %", w: 60, align: "right" },
        { key: "received", label: "RECEIVED", w: 85, align: "right" },
        { key: "owed", label: "OWED", w: 85, align: "right" },
      ],
      report.byCustomer.map((g) => ({
        label: g.label,
        jobs: g.jobs,
        price: gbp(g.priceGBP),
        cost: g.costedJobs ? gbp(g.costGBP) : "—",
        margin: g.costedJobs ? money(g.marginGBP) : "—",
        marginPct: pct(g.marginPct),
        received: gbp(g.receivedGBP),
        owed: gbp(g.outstandingGBP),
      })),
    );

    table(
      "By route and mode",
      [
        { key: "label", label: "ROUTE", w: 290, bold: true },
        { key: "jobs", label: "JOBS", w: 45, align: "right" },
        { key: "price", label: "BOOKED", w: 85, align: "right" },
        { key: "range", label: "PRICE RANGE", w: 120, align: "right" },
        { key: "avgCost", label: "AVG COST / JOB", w: 90, align: "right" },
        { key: "marginPct", label: "MARGIN %", w: 70, align: "right" },
      ],
      report.byRoute.map((g) => ({
        label: g.label,
        jobs: g.jobs,
        price: gbp(g.priceGBP),
        range: g.jobs > 1 ? `${gbp(g.minPriceGBP)} – ${gbp(g.maxPriceGBP)}` : gbp(g.minPriceGBP),
        avgCost: gbp(g.avgCostGBP),
        marginPct: pct(g.marginPct),
      })),
      "Use this to sanity-check new quotes: what similar jobs were charged and what they cost.",
    );

    table(
      "By supplier",
      [
        { key: "label", label: "SUPPLIER", w: 330, bold: true },
        { key: "jobs", label: "JOBS", w: 50, align: "right" },
        { key: "cost", label: "COSTS", w: 100, align: "right" },
        { key: "paid", label: "PAID", w: 100, align: "right" },
        { key: "unpaid", label: "UNPAID", w: 100, align: "right" },
      ],
      (report.bySupplier || []).map((g) => ({
        label: g.label,
        jobs: g.jobs,
        cost: gbp(g.costGBP),
        paid: gbp(g.paidGBP),
        unpaid: g.unpaidGBP ? gbp(g.unpaidGBP) : "—",
      })),
      "Costs on jobs booked in the period, by the supplier named in Job money.",
    );

    table(
      "Jobs",
      [
        { key: "date", label: "BOOKED", w: 62 },
        { key: "ref", label: "REFERENCE", w: 120, bold: true },
        { key: "customer", label: "CUSTOMER", w: 150 },
        { key: "route", label: "MODE · ROUTE", w: 170 },
        { key: "pk", label: "CARGO", w: 70 },
        { key: "price", label: "PRICE", w: 62, align: "right" },
        { key: "cost", label: "COSTS", w: 62, align: "right" },
        { key: "margin", label: "MARGIN", w: 62, align: "right", money: true },
        { key: "owed", label: "OWED", w: 62, align: "right" },
      ],
      report.jobs.map((j) => ({
        date: formatDate(j.bookedAt),
        ref: j.referenceNo,
        customer: j.customer,
        route: `${j.mode} · ${j.origin} to ${j.destination}`,
        pk: j.packages.text,
        price: gbp(j.money.priceGBP),
        cost: j.money.hasCosts ? gbp(j.money.costGBP) : "—",
        margin: j.money.hasCosts ? money(j.money.marginGBP) : "—",
        owed: j.money.outstandingGBP ? gbp(j.money.outstandingGBP) : "paid",
      })),
    );

    // ── Footer on every page ─────────────────────────────────────────────
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      const keep = doc.page.margins.bottom;
      doc.page.margins.bottom = 0; // writing in the margin must not start a new page
      doc
        .fontSize(7.5)
        .font("Helvetica")
        .fillColor(BRAND.grey)
        .text(
          `${companyName} · Shipping report ${periodLabel(report)} · page ${i + 1} of ${range.count}`,
          left,
          doc.page.height - 30,
          { width, align: "center", lineBreak: false },
        );
      doc.page.margins.bottom = keep;
    }

    doc.end();
  });
}

module.exports = { generateShipmentReportPdf, periodLabel };
