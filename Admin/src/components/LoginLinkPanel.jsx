import { useState } from "react";
import { authRequest } from "../requestMethods";

/**
 * Customer's online-account status + "Send login link" via WhatsApp.
 * POST /users/:id/login-link returns a 7-day, single-use set-password link
 * and the message to send it.
 */
function LoginLinkPanel({ user }) {
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null); // { text, whatsappUrl, phone, expiresAt }
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [copied, setCopied] = useState(false);

  if (!user?._id) return null;

  const status = String(user.status || "pending").toLowerCase();
  const hasLogin = status === "active";
  const suspended = status === "suspended";

  const handleSend = async () => {
    setBusy(true);
    setError("");
    setNote("");
    setCopied(false);

    // Open the tab during the click so the browser doesn't block it
    const win = window.open("", "_blank");

    try {
      const res = await authRequest.post(`/users/${user._id}/login-link`);
      const data = res.data || {};
      if (!data.whatsappUrl) throw new Error("No link returned.");
      setPreview(data);

      if (win && !win.closed) {
        win.opener = null;
        win.location.href = data.whatsappUrl;
      } else {
        setNote("Your browser blocked the new tab – use “Open in WhatsApp” below.");
      }
      if (!data.phone) {
        setNote("No mobile number on file – pick the contact in WhatsApp, or add their number under Edit Customer.");
      }
    } catch (err) {
      if (win && !win.closed) win.close();
      setError(err.response?.data?.message || err.message || "Could not create the login link.");
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(preview.text);
      setCopied(true);
    } catch {
      setError("Could not copy – select the text and copy it manually.");
    }
  };

  return (
    <section className="rounded-xl border border-gray-200 bg-slate-50 p-3 sm:p-4 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-[0.16em] text-gray-500">
            Online account
          </h3>
          <p className="mt-1 text-xs">
            {suspended ? (
              <span className="font-semibold text-gray-500">Archived – can’t log in</span>
            ) : hasLogin ? (
              <span className="font-semibold text-emerald-700">✓ Can log in at ellcworth.com</span>
            ) : (
              <span className="font-semibold text-amber-700">
                No login yet – you can still book shipments for them
              </span>
            )}
          </p>
        </div>
        {!suspended ? (
          <button
            type="button"
            onClick={handleSend}
            disabled={busy}
            className="px-3 py-1.5 text-xs font-semibold rounded-md bg-[#25D366] text-white hover:bg-[#1da851] transition disabled:opacity-50"
            title="Creates a 7-day, one-use link for them to set their password"
          >
            {busy ? "Creating link…" : hasLogin ? "Send password reset link" : "Send login link"}
          </button>
        ) : null}
      </div>

      {error ? (
        <p className="text-[11px] text-red-600 bg-red-50 border border-red-200 rounded px-2 py-1">{error}</p>
      ) : null}
      {note ? <p className="text-[11px] text-amber-700">{note}</p> : null}

      {preview ? (
        <div className="rounded-md border border-[#25D366]/40 bg-[#25D366]/5 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#1A2930]">
              Message for {preview.phone ? `+${preview.phone}` : "(no number on file)"} · link valid until{" "}
              {new Date(preview.expiresAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
            </p>
            <div className="flex gap-2">
              <a
                href={preview.whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 text-[11px] font-semibold rounded-md bg-[#25D366] text-white hover:bg-[#1da851] transition"
              >
                Open in WhatsApp
              </a>
              <button
                type="button"
                onClick={handleCopy}
                className="px-3 py-1.5 text-[11px] font-semibold rounded-md border border-gray-300 text-gray-700 hover:bg-gray-100"
              >
                {copied ? "Copied ✓" : "Copy text"}
              </button>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="px-2 py-1.5 text-[11px] text-gray-500 hover:underline"
              >
                Close
              </button>
            </div>
          </div>
          <pre className="whitespace-pre-wrap break-all text-[11px] leading-relaxed text-gray-800 font-sans bg-white rounded border border-gray-200 p-2 max-h-72 overflow-auto">
            {preview.text}
          </pre>
        </div>
      ) : null}
    </section>
  );
}

export default LoginLinkPanel;
