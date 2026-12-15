// Backend/utils/passwordPolicy.js
// Settings > Security: minimum password length and lockout after repeated
// wrong passwords. Read from Settings (cached briefly) so changes apply
// without a redeploy.

const Setting = require("../models/Setting");
const User = require("../models/User");

const LOCK_MINUTES = 15;
const MAX_LENGTH = 72; // bcrypt ignores anything past 72 bytes
const CACHE_MS = 30 * 1000;

// The usual suspects. Not a full breached-password check - just the ones
// people actually type.
const COMMON = new Set([
  "password", "password1", "password123", "passw0rd", "qwerty123", "qwertyuiop",
  "1234567890", "12345678", "123456789", "11111111", "iloveyou1", "letmein123",
  "welcome123", "admin1234", "changeme123", "ellcworth", "ellcworth123",
  "ghana12345", "accra12345",
]);

let cache = { at: 0, value: null };

const clamp = (n, lo, hi, dflt) => {
  const x = Number(n);
  return Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.round(x))) : dflt;
};

async function getPolicy({ fresh = false } = {}) {
  if (!fresh && cache.value && Date.now() - cache.at < CACHE_MS) return cache.value;
  let sec = {};
  try {
    const s = await Setting.findOne().select("security").lean();
    sec = s?.security || {};
  } catch (_) {
    // fall back to defaults below
  }
  const value = {
    minLength: clamp(sec.passwordMinLength, 8, 64, 10),
    lockoutThreshold: clamp(sec.lockoutThreshold, 3, 20, 5),
    lockMinutes: LOCK_MINUTES,
  };
  cache = { at: Date.now(), value };
  return value;
}

/** Returns a message saying what's wrong, or "" if the password is fine. */
function passwordProblem(password, { minLength, email = "" } = {}) {
  const pw = String(password || "");
  if (pw.length < minLength) return `Password must be at least ${minLength} characters.`;
  if (Buffer.byteLength(pw, "utf8") > MAX_LENGTH) return `Password must be at most ${MAX_LENGTH} characters.`;
  if (/^(.)\1+$/.test(pw)) return "Password can't be one character repeated.";
  const lower = pw.toLowerCase();
  if (COMMON.has(lower)) return "That password is too common. Pick something less guessable.";
  const local = String(email || "").toLowerCase().split("@")[0];
  if (local && local.length >= 4 && lower.includes(local)) return "Password can't contain your email name.";
  return "";
}

async function checkPassword(password, email) {
  const { minLength } = await getPolicy();
  return passwordProblem(password, { minLength, email });
}

/** Minutes left on a lock, or 0 if the account isn't locked. */
function lockedMinutesLeft(user, now = Date.now()) {
  const until = user?.lockedUntil ? new Date(user.lockedUntil).getTime() : 0;
  return until > now ? Math.ceil((until - now) / 60000) : 0;
}

/**
 * Count a wrong password. Locks the account for LOCK_MINUTES once the
 * threshold is reached. Returns { locked, attempts }.
 */
async function recordFailure(user) {
  const { lockoutThreshold, lockMinutes } = await getPolicy();
  const updated = await User.findOneAndUpdate(
    { _id: user._id },
    { $inc: { failedLogins: 1 } },
    { returnDocument: "after", projection: { failedLogins: 1 } },
  ).lean();
  const attempts = updated?.failedLogins || 0;
  if (attempts >= lockoutThreshold) {
    await User.updateOne(
      { _id: user._id },
      { $set: { failedLogins: 0, lockedUntil: new Date(Date.now() + lockMinutes * 60000) } },
    );
    return { locked: true, attempts };
  }
  return { locked: false, attempts };
}

/** Clear the counter after a good login or a new password. */
async function clearFailures(user) {
  if (!user?.failedLogins && !user?.lockedUntil) return;
  await User.updateOne({ _id: user._id }, { $set: { failedLogins: 0 }, $unset: { lockedUntil: 1 } });
}

const lockedMessage = (minutes) =>
  `Too many wrong passwords. This account is locked for ${minutes} minute${minutes === 1 ? "" : "s"}. ` +
  "Try again later, or ask Ellcworth Express for a new login link.";

module.exports = {
  LOCK_MINUTES,
  getPolicy,
  passwordProblem,
  checkPassword,
  lockedMinutesLeft,
  recordFailure,
  clearFailures,
  lockedMessage,
};
