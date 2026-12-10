"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { API_BASE_URL } from "../../lib/customerAuth";

// Checks the short code with the server, then opens the usual set-password page.
export default function OpenLinkClient({ code }: { code: string }) {
  const router = useRouter();
  const [error, setError] = useState("");

  useEffect(() => {
    const ac = new AbortController();
    (async () => {
      try {
        const resp = await fetch(`${API_BASE_URL}/auth/link/${encodeURIComponent(code)}`, { signal: ac.signal });
        const data = await resp.json().catch(() => null);
        if (resp.ok && data?.token) {
          router.replace(`/auth/reset-password/${encodeURIComponent(data.token)}`);
          return;
        }
        setError(
          resp.status === 429
            ? "Too many attempts. Please wait a few minutes and try again."
            : data?.message || "This link isn't valid. Ask Ellcworth Express for a new one.",
        );
      } catch (err: unknown) {
        if ((err as Error)?.name === "AbortError") return;
        setError("We couldn't reach Ellcworth Express. Check your connection and try again.");
      }
    })();
    return () => ac.abort();
  }, [code, router]);

  return (
    <div className="bg-[#1A2930] text-white min-h-[70vh]">
      <div className="max-w-3xl mx-auto px-4 md:px-8 lg:px-10 py-10 md:py-16">
        <div className="w-full bg-white rounded-xl shadow-2xl px-7 py-8 md:px-8 md:py-10 text-[#1A2930] text-center">
          <p className="text-xs font-semibold tracking-[0.2em] uppercase text-[#FFA500] mb-3">Ellcworth Express</p>
          {error ? (
            <>
              <h1 className="text-xl md:text-2xl font-bold mb-3">This link can&apos;t be used</h1>
              <p className="text-sm text-gray-700 mb-6">{error}</p>
              <div className="flex flex-col sm:flex-row gap-3 justify-center">
                <Link
                  href="/login"
                  className="inline-flex justify-center rounded-md bg-[#1A2930] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#FFA500] hover:text-[#1A2930] transition"
                >
                  Go to log in
                </Link>
                <a
                  href="tel:+447776234234"
                  className="inline-flex justify-center rounded-md border border-[#1A2930]/30 px-5 py-2.5 text-sm font-semibold hover:bg-gray-50 transition"
                >
                  Call 07776 234234
                </a>
              </div>
            </>
          ) : (
            <>
              <h1 className="text-xl md:text-2xl font-bold mb-2">Opening your link…</h1>
              <p className="text-sm text-gray-600">Checking it&apos;s valid – this takes a second.</p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
