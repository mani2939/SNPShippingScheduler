"use client";
import { useRef, useState } from "react";
export type CreatedCustomer = { id: string; name: string; email: string | null; phone?: string | null };
export default function NewCustomer({ initialName = "", disabled, onCreated, onBusyChange, onOpen }: {
  initialName?: string; disabled: boolean;
  onCreated: (customer: CreatedCustomer) => void;
  onBusyChange?: (busy: boolean) => void;
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false), [name, setName] = useState(""),
    [email, setEmail] = useState(""), [phone, setPhone] = useState(""), [tiktokId, setTikTokId] = useState(""),
    [busy, setBusy] = useState(false), [error, setError] = useState("");
  const fields = useRef<HTMLDivElement>(null);
  async function create() {
    if (!Array.from(fields.current?.querySelectorAll("input") || []).every(input => input.reportValidity())) return;
    if (!email.trim() && !phone.trim()) { setError("Enter an email address or phone number."); return; }
    setBusy(true); onBusyChange?.(true); setError("");
    try {
      const response = await fetch("/api/admin/customers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, email, phone, tiktokId }) });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || "Could not create customer.");
      onCreated(data.customer); setOpen(false); setEmail(""); setPhone(""); setTikTokId("");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not create customer."); }
    finally { setBusy(false); onBusyChange?.(false); }
  }
  return <div className="admin-new-customer">
    {!open ? <button type="button" className="secondary" disabled={disabled} onPointerDown={e => e.preventDefault()} onClick={() => { onOpen?.(); setName(initialName); setError(""); setOpen(true); }}>+ Create new customer</button> : <div ref={fields} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); if (!busy && !disabled) void create(); } }}>
      <h3>Create new customer</h3>
      <p>This customer will be available in Dispatch and both inventory accounts. Enter an email address, a phone number, or both. Email contacts can use Forgot password to set up access. Phone-only contacts can be used for orders but cannot sign in with their phone number.</p>
      <label>Name<input aria-label="New customer name" required minLength={2} maxLength={100} value={name} disabled={busy} onChange={e=>setName(e.target.value)} /></label>
      <label>Email (optional if phone provided)<input aria-label="New customer email" type="email" maxLength={254} value={email} disabled={busy} onChange={e=>setEmail(e.target.value)} /></label>
      <label>Phone (optional if email provided)<input aria-label="New customer phone" type="tel" autoComplete="tel" maxLength={50} placeholder="07700 900123 or +44 7700 900123" value={phone} disabled={busy} onChange={e=>setPhone(e.target.value)} /></label>
      <label>TikTok ID (optional)<input aria-label="New customer TikTok ID" maxLength={25} value={tiktokId} disabled={busy} onChange={e=>setTikTokId(e.target.value)} /></label>
      {error && <p role="alert">{error}</p>}
      <button type="button" className="primary" disabled={busy || disabled} onClick={()=>void create()}>{busy ? "Creating…" : "Create and select customer"}</button>{" "}
      <button type="button" className="secondary" disabled={busy} onClick={()=>setOpen(false)}>Cancel</button>
    </div>}
  </div>;
}
