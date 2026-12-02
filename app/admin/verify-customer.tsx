"use client";

import { useState } from "react";

export default function VerifyCustomer({ customerId, name, onVerified }: {
  customerId: string;
  name: string;
  onVerified: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function verify() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/customers/${customerId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify" }),
      });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || "Could not verify customer.");
      onVerified();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not verify customer.");
    } finally {
      setBusy(false);
    }
  }
  return <>
    <button type="button" className="secondary" disabled={busy} aria-label={`Verify ${name}`} onClick={() => void verify()}>{busy ? "Verifying…" : "Verify customer"}</button>
    {error && <span role="alert" className="error">{error}</span>}
  </>;
}
