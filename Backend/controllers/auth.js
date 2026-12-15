const bcrypt = require("bcryptjs"); // kept (used elsewhere / harmless if unused here)
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { createLog } = require("../utils/createLog");
const crypto = require("crypto");
const passwordPolicy = require("../utils/passwordPolicy");

// Unified secret helper (matches your other files)
function jwtSecret() {
  return process.env.JWT_SECRET || process.env.JWT_SEC;
}

/** Helper to sign JWT (for login/register) */
function signToken(user) {
  const secret = jwtSecret();
  if (!secret) throw new Error("JWT secret not configured");

  return jwt.sign({ id: user._id, role: user.role }, secret, {
    expiresIn: process.env.JWT_EXPIRES || "10d",
  });
}

/** Short-lived token for first-time password setup (24h, purpose: setup) */
function signSetupToken(user) {
  const secret = jwtSecret();
  if (!secret) throw new Error("JWT secret not configured");
  return jwt.sign({ id: user._id, role: user.role, purpose: "setup" }, secret, {
    expiresIn: "24h",
  });
}

// Short fingerprint of the current password hash ("none" if no password yet).
// Put in set-password links so a link stops working once it has been used.
function passwordFingerprint(hash) {
  if (!hash) return "none";
  return crypto.createHash("sha256").update(String(hash)).digest("hex").slice(0, 16);
}

/**
 * Admin "Send login link": set-password token, valid 7 days, single use.
 * user must be loaded with +password.
 */
function signLoginLinkToken(user, days = 7) {
  const secret = jwtSecret();
  if (!secret) throw new Error("JWT secret not configured");
  return jwt.sign(
    { id: user._id, purpose: "setup", pv: passwordFingerprint(user.password) },
    secret,
    { expiresIn: `${days}d` },
  );
}

/**
 * Check a set-password token. Only tokens made for setting a password are
 * accepted (purpose "setup") — ordinary login tokens are rejected.
 * Returns { user } or { error }.
 */
async function verifySetupToken(token) {
  const secret = jwtSecret() || "";
  if (!secret) throw new Error("JWT secret not configured");

  let decoded;
  try {
    decoded = jwt.verify(token, secret);
  } catch {
    return { error: "This link is invalid or has expired. Ask Ellcworth Express for a new one." };
  }
  if (decoded?.purpose !== "setup") {
    return { error: "This link is invalid. Ask Ellcworth Express for a new one." };
  }

  const user = await User.findById(decoded.id).select("+password");
  if (!user || user.isDeleted) return { error: "Account not found." };

  if (decoded.pv && decoded.pv !== passwordFingerprint(user.password)) {
    return {
      error: "This link has already been used. Log in with your password, or ask Ellcworth Express for a new link.",
    };
  }
  return { user, decoded };
}

// Create a lightweight "req-like" object for logging when no auth middleware ran yet
function makeAuthLogReq({ userId, role, ip, ua }) {
  return {
    user: userId ? { id: String(userId), role } : undefined,
    ip: ip || "",
    headers: { "user-agent": ua || "" },
  };
}

/** REGISTER */
const registerUser = async (req, res) => {
  try {
    // ✅ include phone (your schema requires it)
    const { fullname, email, password, phone, country, address, age } =
      req.body;

    // ✅ align required fields with schema + validators
    if (!fullname || !email || !password || !phone || !country || !address) {
      return res.status(400).json({
        message:
          "Missing required fields. fullname, email, password, phone, country, and address are required.",
      });
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const pwProblem = await passwordPolicy.checkPassword(password, normalizedEmail);
    if (pwProblem) return res.status(400).json({ message: pwProblem });

    const existing = await User.findOne({ email: normalizedEmail });
    if (existing) {
      return res.status(409).json({ message: "Email already registered." });
    }

    const user = await User.create({
      fullname: String(fullname).trim(),
      email: normalizedEmail,
      password, // pre-save hook hashes this
      phone: String(phone).trim(),
      country: String(country).trim(),
      address: String(address).trim(),
      age,
      status: "pending",
      welcomeMailSent: false,
    });

    // ✅ LOG: registration event
    try {
      await createLog(
        makeAuthLogReq({
          userId: user._id,
          role: user.role,
          ip: req.ip,
          ua: req.headers["user-agent"],
        }),
        {
          type: "auth",
          action: "User registered",
          ref: normalizedEmail,
          meta: { ip: req.ip, ua: req.headers["user-agent"] },
        },
      );
    } catch (_) {}

    const { password: _pw, ...safe } = user.toObject();
    const accessToken = signToken(user);

    // preserve your existing response shape
    return res.status(201).json({ ...safe, accessToken });
  } catch (err) {
    console.error(err);
    return res
      .status(500)
      .json({ message: "Server error", error: err.message });
  }
};

/** LOGIN (generic: admin + non-admin) */
const loginUser = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res
        .status(400)
        .json({ message: "Email and password are required." });
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const user = await User.findOne({ email: normalizedEmail }).select(
      "+password +failedLogins +lockedUntil",
    );

    if (!user) {
      try {
        await createLog(
          makeAuthLogReq({
            userId: "",
            role: "",
            ip: req.ip,
            ua: req.headers["user-agent"],
          }),
          {
            type: "auth",
            action: "Login failed (unknown email)",
            ref: normalizedEmail,
            meta: { ip: req.ip, ua: req.headers["user-agent"] },
          },
        );
      } catch (_) {}
      return res.status(401).json({ message: "Invalid credentials." });
    }

    const lockedFor = passwordPolicy.lockedMinutesLeft(user);
    if (lockedFor) {
      return res.status(429).json({ message: passwordPolicy.lockedMessage(lockedFor) });
    }

    const ok = await user.comparePassword(password);
    if (!ok) {
      const { locked } = await passwordPolicy.recordFailure(user);
      try {
        await createLog(
          makeAuthLogReq({
            userId: user._id,
            role: user.role,
            ip: req.ip,
            ua: req.headers["user-agent"],
          }),
          {
            type: "auth",
            action: locked ? "Account locked (too many wrong passwords)" : "Login failed (invalid password)",
            ref: user.email,
            meta: { ip: req.ip, ua: req.headers["user-agent"] },
          },
        );
      } catch (_) {}
      if (locked) {
        return res.status(429).json({ message: passwordPolicy.lockedMessage(passwordPolicy.LOCK_MINUTES) });
      }
      return res.status(401).json({ message: "Invalid credentials." });
    }

    await passwordPolicy.clearFailures(user);

    try {
      await createLog(
        makeAuthLogReq({
          userId: user._id,
          role: user.role,
          ip: req.ip,
          ua: req.headers["user-agent"],
        }),
        {
          type: "auth",
          action: "Login success",
          ref: user.email,
          meta: { ip: req.ip, ua: req.headers["user-agent"] },
        },
      );
    } catch (_) {}

    const accessToken = signToken(user);
    const { password: _pw, failedLogins: _f, lockedUntil: _l, ...safe } = user.toObject();

    // preserve your existing response shape
    return res.status(200).json({ ...safe, accessToken });
  } catch (err) {
    console.error(err);
    return res
      .status(500)
      .json({ message: "Server error", error: err.message });
  }
};

/**
 * ✅ CUSTOMER LOGIN (strict: NEVER allows admin)
 * Endpoint returns:
 *  { ok: true, token, user }
 *
 * Notes:
 * - Your DB may store customers as role "user".
 * - We block role === "admin" absolutely.
 */
const customerLoginUser = async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res
        .status(400)
        .json({ ok: false, message: "Email and password are required." });
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const user = await User.findOne({ email: normalizedEmail }).select(
      "+password +failedLogins +lockedUntil",
    );

    if (!user) {
      try {
        await createLog(
          makeAuthLogReq({
            userId: "",
            role: "",
            ip: req.ip,
            ua: req.headers["user-agent"],
          }),
          {
            type: "auth",
            action: "Customer login failed (unknown email)",
            ref: normalizedEmail,
            meta: { ip: req.ip, ua: req.headers["user-agent"] },
          },
        );
      } catch (_) {}
      return res
        .status(401)
        .json({ ok: false, message: "Invalid credentials." });
    }

    const roleLower = String(user.role || "").toLowerCase();
    if (roleLower === "admin") {
      try {
        await createLog(
          makeAuthLogReq({
            userId: user._id,
            role: user.role,
            ip: req.ip,
            ua: req.headers["user-agent"],
          }),
          {
            type: "auth",
            action: "Customer login blocked (admin attempted customer portal)",
            ref: user.email,
            meta: { ip: req.ip, ua: req.headers["user-agent"] },
          },
        );
      } catch (_) {}
      return res.status(403).json({
        ok: false,
        message: "This account must sign in via the Admin portal.",
      });
    }

    const lockedFor = passwordPolicy.lockedMinutesLeft(user);
    if (lockedFor) {
      return res.status(429).json({ ok: false, message: passwordPolicy.lockedMessage(lockedFor) });
    }

    const ok = await user.comparePassword(password);
    if (!ok) {
      const { locked } = await passwordPolicy.recordFailure(user);
      try {
        await createLog(
          makeAuthLogReq({
            userId: user._id,
            role: user.role,
            ip: req.ip,
            ua: req.headers["user-agent"],
          }),
          {
            type: "auth",
            action: locked ? "Customer account locked (too many wrong passwords)" : "Customer login failed (invalid password)",
            ref: user.email,
            meta: { ip: req.ip, ua: req.headers["user-agent"] },
          },
        );
      } catch (_) {}
      if (locked) {
        return res
          .status(429)
          .json({ ok: false, message: passwordPolicy.lockedMessage(passwordPolicy.LOCK_MINUTES) });
      }
      return res
        .status(401)
        .json({ ok: false, message: "Invalid credentials." });
    }

    await passwordPolicy.clearFailures(user);

    // Minimal, portal-safe customer object (no password)
    const safeUser = {
      id: String(user._id),
      email: user.email,
      fullname: user.fullname,
      role: user.role, // likely "user" in your DB
      status: user.status,
      country: user.country,
      city: user.city,
      phone: user.phone,
    };

    try {
      await createLog(
        makeAuthLogReq({
          userId: user._id,
          role: user.role,
          ip: req.ip,
          ua: req.headers["user-agent"],
        }),
        {
          type: "auth",
          action: "Customer login success",
          ref: user.email,
          meta: { ip: req.ip, ua: req.headers["user-agent"] },
        },
      );
    } catch (_) {}

    const token = signToken(user);

    return res.status(200).json({
      ok: true,
      token,
      user: safeUser,
    });
  } catch (err) {
    console.error("Customer login error:", err);
    return res.status(500).json({
      ok: false,
      message: "Server error",
      error: err.message,
    });
  }
};

/** VERIFY RESET TOKEN */
const requestPasswordReset = async (req, res) => {
  try {
    const { token } = req.params;




    const { user, error } = await verifySetupToken(token);
    if (error) return res.status(400).json({ valid: false, message: error });

    const { minLength } = await passwordPolicy.getPolicy();
    return res.status(200).json({ valid: true, userId: user._id, minLength });
  } catch (err) {
    return res
      .status(400)
      .json({ valid: false, message: "Invalid or expired token" });
  }
};

/** RESET PASSWORD */
const resetPassword = async (req, res) => {
  try {
    const { token } = req.params;
    const { password } = req.body;





    if (!password) {
      return res.status(400).json({ message: "Password is required" });
    }

    const { user, error } = await verifySetupToken(token);
    if (error) return res.status(400).json({ message: error });

    const pwProblem = await passwordPolicy.checkPassword(password, user.email);
    if (pwProblem) return res.status(400).json({ message: pwProblem });

    user.password = password;
    user.failedLogins = 0; // a new password also lifts any lockout
    user.lockedUntil = undefined;
    user.status = "active";
    user.welcomeMailSent = true;
    await user.save();

    return res.status(200).json({
      message: "Password has been set successfully. You can now login.",
    });
  } catch (err) {
    return res.status(400).json({ message: "Invalid or expired token" });
  }
};

module.exports = {
  registerUser,
  loginUser,
  customerLoginUser,
  requestPasswordReset,
  resetPassword,
  signSetupToken,
  signLoginLinkToken,
  passwordFingerprint,
};
