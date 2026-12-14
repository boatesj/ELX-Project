import { useState } from "react";
import { authRequest } from "../requestMethods";

/**
 * Opens a shipment document through the server, which checks access and
 * returns a link that expires in a few minutes (private files) or the stored
 * address (older public files / typed-in links).
 */
async function openShipmentDoc(shipmentId, fileUrl, { download = false } = {}) {
  // Open the tab now, while we still have the click - browsers block pop-ups opened after an await.
  const win = window.open("", "_blank");
  try {
    const res = await authRequest.get(`/shipments/${shipmentId}/documents/link`, {
      params: { url: fileUrl, ...(download ? { download: 1 } : {}) },
    });
    const url = res.data?.url;
    if (!url) throw new Error("No link");
    if (win) {
      win.opener = null;
      win.location.href = url;
    } else {
      window.location.href = url;
    }
  } catch (err) {
    if (win) win.close();
    throw new Error(err.response?.data?.message || "Couldn't open the document");
  }
}

export default function DocLink({ shipmentId, fileUrl, download = false, className = "", children }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const onClick = async (e) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await openShipmentDoc(shipmentId, fileUrl, { download });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <a href="#" onClick={onClick} aria-busy={busy} className={className}>
        {children}
      </a>
      {error ? <span className="text-[10px] text-red-600">{error}</span> : null}
    </>
  );
}
