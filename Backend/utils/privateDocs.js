// Backend/utils/privateDocs.js
// Shipment documents live on Cloudinary as "authenticated" files: the stored
// address does not open on its own. Each View/Download asks the server, which
// checks who is asking and hands back a link that stops working after a few
// minutes.

const cloudinary = require("../config/cloudinary");

const LINK_MINUTES = 5;
const DOCS_FOLDER = "ellcworth/shipment-docs";

/**
 * Pull the pieces Cloudinary needs out of a delivery URL.
 * https://res.cloudinary.com/<cloud>/<image|raw|video>/<upload|authenticated|private>/[s--sig--/][v123/]<public_id>[.ext]
 * Images keep the extension apart as "format"; raw files keep it in the public id.
 */
function parseCloudinaryUrl(url) {
  let u;
  try {
    u = new URL(String(url || ""));
  } catch {
    return null;
  }
  if (u.hostname !== "res.cloudinary.com") return null;
  const parts = u.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  // [cloud, resourceType, deliveryType, ...rest]
  if (parts.length < 4) return null;
  const [, resourceType, deliveryType, ...rest] = parts;
  if (!["image", "raw", "video"].includes(resourceType)) return null;
  if (!["upload", "authenticated", "private"].includes(deliveryType)) return null;
  while (rest.length && (/^s--.+--$/.test(rest[0]) || /^v\d+$/.test(rest[0]))) rest.shift();
  if (!rest.length) return null;
  let publicId = rest.join("/");
  let format = "";
  if (resourceType !== "raw") {
    const dot = publicId.lastIndexOf(".");
    if (dot > publicId.lastIndexOf("/")) {
      format = publicId.slice(dot + 1);
      publicId = publicId.slice(0, dot);
    }
  }
  return { resourceType, deliveryType, publicId, format };
}

/** Where a document actually lives. Fields saved on new uploads win over the URL. */
function docLocation(doc) {
  if (!doc) return null;
  if (doc.publicId && doc.deliveryType) {
    return {
      resourceType: doc.resourceType || "raw",
      deliveryType: doc.deliveryType,
      publicId: doc.publicId,
      format: doc.format || "",
    };
  }
  return parseCloudinaryUrl(doc.fileUrl);
}

/**
 * Cloudinary's own address for an authenticated file carries a signature
 * ("s--abc--") that never expires - anyone holding it can open the file.
 * We keep the address without it, which on its own gets a 401.
 */
const stripSignature = (url) => String(url || "").replace(/\/s--[^/]+--(?=\/)/, "");
const hasSignature = (url) => /\/s--[^/]+--\//.test(String(url || ""));

// Raw files keep their extension in the public id; older uploads lost it,
// so downloads arrived without ".pdf". Taken from the document's own name.
const RAW_EXTS = ["pdf", "doc", "docx", "xls", "xlsx", "txt"];
function missingExtension(loc, doc) {
  if (!loc || loc.resourceType !== "raw" || /\.[a-z0-9]{2,5}$/i.test(loc.publicId)) return "";
  const m = String(doc?.name || "").toLowerCase().match(/\.([a-z0-9]{2,5})$/);
  return m && RAW_EXTS.includes(m[1]) ? m[1] : "";
}

const isPrivate = (loc) => !!loc && (loc.deliveryType === "authenticated" || loc.deliveryType === "private");

/**
 * A shipment-docs file that still needs tidying: public, stored with a
 * never-expiring signature, or a raw file missing its extension.
 */
function isPublicShipmentUpload(doc) {
  const loc = parseCloudinaryUrl(doc?.fileUrl);
  if (!loc || !loc.publicId.startsWith(DOCS_FOLDER + "/")) return false;
  if (loc.deliveryType === "upload") return true;
  return hasSignature(doc.fileUrl) || !!missingExtension(loc, doc);
}

/**
 * The address to hand the browser.
 * Private files: a signed link that expires in LINK_MINUTES.
 * Anything else (older public uploads, links typed in by hand): as stored.
 */
function openLink(doc, { download = false, now = Date.now() } = {}) {
  const loc = docLocation(doc);
  if (!isPrivate(loc)) return { url: String(doc?.fileUrl || ""), expiresAt: null };
  const expiresAt = Math.floor(now / 1000) + LINK_MINUTES * 60;
  const url = cloudinary.utils.private_download_url(loc.publicId, loc.format, {
    resource_type: loc.resourceType,
    type: loc.deliveryType,
    expires_at: expiresAt,
    attachment: !!download,
  });
  return { url, expiresAt: new Date(expiresAt * 1000) };
}

/** Fields to save with a new private upload (from Cloudinary's upload result). */
function fieldsFromUpload(result) {
  return {
    fileUrl: stripSignature(result.secure_url),
    publicId: result.public_id,
    resourceType: result.resource_type,
    deliveryType: result.type,
    format: result.resource_type === "raw" ? "" : result.format || "",
  };
}

/**
 * Make one stored file private and tidy: public -> authenticated, add a lost
 * extension, drop the stored signature. Returns the new fields, or null.
 */
async function makeUploadPrivate(doc) {
  const loc = parseCloudinaryUrl(doc.fileUrl);
  if (!loc) return null;
  const ext = missingExtension(loc, doc);
  if (loc.deliveryType === "upload" || ext) {
    const result = await cloudinary.uploader.rename(loc.publicId, ext ? `${loc.publicId}.${ext}` : loc.publicId, {
      resource_type: loc.resourceType,
      type: loc.deliveryType,
      to_type: "authenticated",
      invalidate: true,
    });
    return fieldsFromUpload(result);
  }
  if (hasSignature(doc.fileUrl)) {
    return { ...loc, fileUrl: stripSignature(doc.fileUrl) };
  }
  return null;
}

module.exports = {
  LINK_MINUTES,
  DOCS_FOLDER,
  parseCloudinaryUrl,
  docLocation,
  isPrivate,
  isPublicShipmentUpload,
  stripSignature,
  openLink,
  fieldsFromUpload,
  makeUploadPrivate,
};
