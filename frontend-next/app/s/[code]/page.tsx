import type { Metadata } from "next";
import OpenLinkClient from "./OpenLinkClient";

// Short "set your password" links sent by WhatsApp, e.g. ellcworth.com/s/K7QM-24XP
export const metadata: Metadata = {
  title: "Set your password",
  robots: { index: false, follow: false },
};

export default async function ShortLinkPage({ params }: { params: Promise<{ code: string }> }) {
  const { code = "" } = await params;
  return <OpenLinkClient code={code} />;
}
