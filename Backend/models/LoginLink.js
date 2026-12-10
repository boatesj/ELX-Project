const mongoose = require("mongoose");
const crypto = require("crypto");

// Short "set your password" links sent by WhatsApp, e.g. ellcworth.com/s/K7QM-24XP.
// Only a hash of the code is stored; the code itself is the credential.

// No 0/O, 1/I/L: easy to read aloud or retype from a phone
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const CODE_LENGTH = 8;

const LoginLinkSchema = new mongoose.Schema(
  {
    codeHash: { type: String, required: true, unique: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    purpose: { type: String, enum: ["setup"], default: "setup" },
    // Password fingerprint when issued: once the password changes, the link is dead
    pv: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date },
    openedAt: { type: Date },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true },
);

// Mongo removes expired links on its own a day after they lapse
LoginLinkSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 });

/** Strip spaces/dashes, uppercase. Returns "" if it can't be a code. */
function normaliseCode(raw) {
  const code = String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length !== CODE_LENGTH) return "";
  for (const ch of code) if (!ALPHABET.includes(ch)) return "";
  return code;
}

const hashCode = (code) => crypto.createHash("sha256").update(`elx-login-link:${code}`).digest("hex");

/** Random code, shown as XXXX-XXXX. */
function newCode() {
  const bytes = crypto.randomBytes(CODE_LENGTH);
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i += 1) code += ALPHABET[bytes[i] % ALPHABET.length];
  return code;
}
const displayCode = (code) => `${code.slice(0, 4)}-${code.slice(4)}`;

LoginLinkSchema.statics.normaliseCode = normaliseCode;
LoginLinkSchema.statics.hashCode = hashCode;
LoginLinkSchema.statics.newCode = newCode;
LoginLinkSchema.statics.displayCode = displayCode;

module.exports = mongoose.models.LoginLink || mongoose.model("LoginLink", LoginLinkSchema);
