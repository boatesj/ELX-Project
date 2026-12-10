const PDFDocument = require("pdfkit");

// Same brand palette as generateQuotePdf.js
const BRAND = {
  dark: "#1A2930",
  orange: "#FFA500",
  grey: "#6B7280",
  lightGrey: "#F3F4F6",
  line: "#E5E7EB",
  green: "#15803D",
  greenTint: "#E8F7EE",
};

const PAST_STATUSES = ["delivered", "cancelled"];

function formatDate(d) {
  if (!d) return "—";
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Europe/London",
  });
}

function statusLabel(s) {
  return String(s || "—")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function cargoLabel(s) {
  const size = s.cargo?.container?.size;
  if (s.mode === "Container" && size) return `Container · ${size}`;
  return s.mode || "—";
}

/**
 * PDF list of every shipment for one customer (landscape A4).
 * Active shipments first (newest first), then delivered/cancelled.
 * @param {object} customer  User (lean)
 * @param {object[]} shipments  Shipments (lean)
 * @param {object} settings  Admin settings singleton (optional)
 * @returns {Promise<Buffer>}
 */
function generateCustomerShipmentsPdf(customer, shipments, settings) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      margin: 40,
      size: "A4",
      layout: "landscape",
      bufferPages: true,
    });
    const buffers = [];
    doc.on("data", (chunk) => buffers.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(buffers)));
    doc.on("error", reject);

    const companyName =
      settings?.company?.companyName || "Ellcworth Express Ltd";
    const tradingName = settings?.company?.tradingName || "Ellcworth Express";
    const pageW = doc.page.width;
    const left = 40;
    const right = pageW - 40;

    const byNewest = (a, b) =>
      new Date(b.bookedAt || b.createdAt || 0) - new Date(a.bookedAt || a.createdAt || 0);
    const active = shipments
      .filter((s) => !PAST_STATUSES.includes(s.status))
      .sort(byNewest);
    const past = shipments
      .filter((s) => PAST_STATUSES.includes(s.status))
      .sort(byNewest);
    const delivered = past.filter((s) => s.status === "delivered").length;
    const cancelled = past.length - delivered;

    // ── Header band (first page) ─────────────────────────────────────────
    doc.rect(0, 0, pageW, 80).fill(BRAND.dark);
    doc
      .fillColor("#FFFFFF")
      .fontSize(18)
      .font("Helvetica-Bold")
      .text(tradingName.toUpperCase(), left, 24);
    doc
      .fontSize(9)
      .font("Helvetica")
      .text(companyName, left, 48)
      .text("cs@ellcworth.com  •  +44 20 8979 6054  •  www.ellcworth.com", left, 60);
    doc.rect(0, 80, pageW, 4).fill(BRAND.orange);

    // ── Title + customer block ───────────────────────────────────────────
    doc
      .fillColor(BRAND.dark)
      .fontSize(15)
      .font("Helvetica-Bold")
      .text("CUSTOMER SHIPMENT HISTORY", left, 100);

    const metaTop = 126;
    const col2 = 330;
    const col3 = 580;
    const address = [customer.address, customer.city, customer.postcode, customer.country]
      .filter((v) => typeof v === "string" && v.trim())
      .join(", ");

    doc.fontSize(8).font("Helvetica").fillColor(BRAND.grey);
    doc.text("CUSTOMER", left, metaTop);
    doc.text("CONTACT", col2, metaTop);
    doc.text("SUMMARY", col3, metaTop);

    doc.fontSize(10).font("Helvetica-Bold").fillColor(BRAND.dark);
    doc.text(customer.fullname || "—", left, metaTop + 11, { width: 270 });
    doc.fontSize(8.5).font("Helvetica").fillColor(BRAND.dark);
    if (address) doc.text(address, left, doc.y + 2, { width: 270 });

    doc.text(customer.email || "—", col2, metaTop + 11, { width: 230 });
    doc.text(customer.phone || "—", col2, metaTop + 23, { width: 230 });

    doc.text(
      `${shipments.length} shipment${shipments.length === 1 ? "" : "s"} in total`,
      col3,
      metaTop + 11,
    );
    doc.text(
      `${active.length} active · ${delivered} delivered · ${cancelled} cancelled`,
      col3,
      metaTop + 23,
    );
    doc
      .fillColor(BRAND.grey)
      .text(`Generated ${formatDate(new Date())}`, col3, metaTop + 35);

    // ── Table ────────────────────────────────────────────────────────────
    const cols = [
      { key: "ref", label: "REFERENCE", x: left, w: 150 },
      { key: "cargo", label: "CARGO", x: left + 155, w: 115 },
      { key: "route", label: "ROUTE", x: left + 275, w: 175 },
      { key: "sailing", label: "SAILING", x: left + 455, w: 75 },
      { key: "booked", label: "BOOKED", x: left + 535, w: 75 },
      { key: "status", label: "STATUS", x: left + 615, w: right - (left + 615) },
    ];
    const bottomLimit = doc.page.height - 50;

    const drawHeaderRow = (y) => {
      doc.rect(left, y, right - left, 18).fill(BRAND.lightGrey);
      doc.fontSize(7.5).font("Helvetica-Bold").fillColor(BRAND.grey);
      cols.forEach((c) => doc.text(c.label, c.x + 4, y + 6, { width: c.w - 6 }));
      return y + 18;
    };

    const drawSectionLabel = (y, text) => {
      doc.fontSize(9).font("Helvetica-Bold").fillColor(BRAND.dark).text(text, left, y);
      return y + 14;
    };

    const rowHeight = (s) => (s.ops?.agentBookingRef ? 26 : 20);

    let y = Math.max(doc.y, metaTop + 52) + 16;

    const ensureSpace = (needed, withHeader = true) => {
      if (y + needed <= bottomLimit) return;
      doc.addPage();
      y = 40;
      if (withHeader) y = drawHeaderRow(y);
    };

    const drawRows = (rows, isActive) => {
      if (!rows.length) {
        doc.fontSize(8.5).font("Helvetica").fillColor(BRAND.grey).text("None.", left + 4, y + 4);
        y += 18;
        return;
      }
      rows.forEach((s) => {
        const h = rowHeight(s);
        ensureSpace(h);
        if (isActive) {
          doc.rect(left, y, right - left, h).fill(BRAND.greenTint);
          doc.rect(left, y, 3, h).fill(BRAND.green);
        }
        const textY = y + 6;
        doc
          .fontSize(8.5)
          .font("Helvetica-Bold")
          .fillColor(isActive ? BRAND.green : BRAND.dark)
          .text(s.referenceNo || "—", cols[0].x + 6, textY, { width: cols[0].w - 8, lineBreak: false, ellipsis: true });
        if (s.ops?.agentBookingRef) {
          doc
            .fontSize(7)
            .font("Helvetica")
            .fillColor(BRAND.grey)
            .text(`Agent: ${s.ops.agentBookingRef}`, cols[0].x + 6, textY + 11, { width: cols[0].w - 8 });
        }
        doc.fontSize(8.5).font("Helvetica").fillColor(BRAND.dark);
        doc.text(cargoLabel(s), cols[1].x + 4, textY, { width: cols[1].w - 6, lineBreak: false, ellipsis: true });
        doc.text(
          [s.ports?.originPort, s.ports?.destinationPort].filter(Boolean).join(" to ") || "—",
          cols[2].x + 4,
          textY,
          { width: cols[2].w - 6, lineBreak: false, ellipsis: true },
        );
        doc.text(formatDate(s.shippingDate), cols[3].x + 4, textY, { width: cols[3].w - 6 });
        doc.text(formatDate(s.bookedAt || s.createdAt), cols[4].x + 4, textY, { width: cols[4].w - 6 });
        doc
          .font("Helvetica-Bold")
          .fillColor(isActive ? BRAND.green : BRAND.dark)
          .text(statusLabel(s.status), cols[5].x + 4, textY, { width: cols[5].w - 6, lineBreak: false, ellipsis: true });

        y += h;
        doc.moveTo(left, y).lineTo(right, y).strokeColor(BRAND.line).lineWidth(0.5).stroke();
      });
    };

    ensureSpace(60, false);
    y = drawSectionLabel(y, `Active (${active.length})`);
    y = drawHeaderRow(y);
    drawRows(active, true);

    y += 14;
    ensureSpace(60, false);
    y = drawSectionLabel(y, `Past – delivered & cancelled (${past.length})`);
    y = drawHeaderRow(y);
    drawRows(past, false);

    // ── Footer on every page ─────────────────────────────────────────────
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      // Footer sits inside the bottom margin; lift the margin so PDFKit
      // doesn't start a new page when we write there
      const savedBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      const fy = doc.page.height - 30;
      doc
        .fontSize(7.5)
        .font("Helvetica")
        .fillColor(BRAND.grey)
        .text(
          `${customer.fullname || ""} · shipment history · ${companyName}`,
          left,
          fy,
          { width: 400, lineBreak: false },
        )
        .text(`Page ${i - range.start + 1} of ${range.count}`, right - 100, fy, {
          width: 100,
          align: "right",
          lineBreak: false,
        });
      doc.page.margins.bottom = savedBottom;
    }

    doc.end();
  });
}

module.exports = { generateCustomerShipmentsPdf };
