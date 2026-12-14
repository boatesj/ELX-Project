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

const isPrivate = (loc) => !!loc && (loc.deliveryType === "authenticated" || loc.deliveryType === "private");

/** A one-off shipment-docs upload that anyone with the link can still open. */
function isPublicShipmentUpload(doc) {
  const loc = parseCloudinaryUrl(doc?.fileUrl);
  return !!loc && loc.deliveryType === "upload" && loc.publicId.startsWith(DOCS_FOLDER + "/");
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
    fileUrl: result.secure_url,
    publicId: result.public_id,
    resourceType: result.resource_type,
    deliveryType: result.type,
    format: result.resource_type === "raw" ? "" : result.format || "",
  };
}

/** Switch an existing public upload to authenticated. Returns the new fields. */
async function makeUploadPrivate(doc) {
  const loc = parseCloudinaryUrl(doc.fileUrl);
  if (!loc || loc.deliveryType !== "upload") return null;
  const result = await cloudinary.uploader.rename(loc.publicId, loc.publicId, {
    resource_type: loc.resourceType,
    type: "upload",
    to_type: "authenticated",
    invalidate: true,
  });
  return fieldsFromUpload(result);
}

module.exports = {
  LINK_MINUTES,
  DOCS_FOLDER,
  parseCloudinaryUrl,
  docLocation,
  isPrivate,
  isPublicShipmentUpload,
  openLink,
  fieldsFromUpload,
  makeUploadPrivate,
};
