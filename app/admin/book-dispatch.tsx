"use client";
import { useState } from "react";
import CustomerAutocomplete from "../customer-autocomplete";
import NewCustomer from "./new-customer";
import { today } from "../../lib/schedule";
export default function BookDispatch({ customers, disabled, onBusyChange, onCustomerCreated, onBooked }: {
  customers: { id: string; name: string; email: string | null; phone?: string | null }[];
  disabled: boolean;
  onBusyChange: (value: boolean) => void;
  onCustomerCreated: () => void;
  onBooked: (reference: string, date: string) => void;
}) {
  const [open, setOpen] = useState(false), [customerId, setCustomerId] = useState(""),
    [date, setDate] = useState(() => today("Europe/London")),
    [requestId, setRequestId] = useState(() => crypto.randomUUID()),
    [busy, setBusy] = useState(false), [error, setError] = useState("");
  function creating(value: boolean) { setBusy(value); onBusyChange(value); }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!customers.some(c => c.id === customerId)) { setError("Select a customer from the suggestions."); return; }
    creating(true); setError("");
    try {
      const response = await fetch("/api/admin/bookings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId, customerId, date }) });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || "Could not book dispatch.");
      setRequestId(crypto.randomUUID()); setOpen(false); setCustomerId("");
      onBooked(result.booking.reference, result.booking.dispatch_date);
    } catch(e) { setError(e instanceof Error ? e.message : "Could not book dispatch."); }
    finally { creating(false); }
  }
  return <section className="panel admin-book-dispatch">
    <div className="admin-book-dispatch-heading"><div><h2>Book a dispatch for a customer</h2><p className="muted">Admin override · choose any date, even when the customer or date has reached its booking limit.</p></div>
      <button type="button" className="secondary" disabled={disabled || busy} onClick={() => { setOpen(!open); setError(""); }} aria-expanded={open}>{open ? "Close booking form" : "Book dispatch"}</button>
    </div>
    {open && <form onSubmit={event=>void submit(event)}>
      <div className="order-fields"><CustomerAutocomplete customers={customers} value={customerId} disabled={disabled || busy} onChange={id=>{setCustomerId(id);setRequestId(crypto.randomUUID());}} />
        <div><label htmlFor="admin-dispatch-date">Dispatch date</label><input id="admin-dispatch-date" type="date" required value={date} disabled={disabled || busy} onChange={e=>{setDate(e.target.value);setRequestId(crypto.randomUUID());}} /></div>
      </div>
      <NewCustomer disabled={disabled || busy} onBusyChange={creating} onCreated={customer=>{setCustomerId(customer.id);setRequestId(crypto.randomUUID());onCustomerCreated();}} />
      <p className="muted">Overrides lead time, booking window, weekdays, full or closed dates, existing bookings, pending urgent requests and email verification. An extra admin place is added if needed. Existing reservations are preserved.</p>
      <p><strong>No email or WhatsApp notification will be sent.</strong></p>
      {error && <p role="alert" className="error">{error}</p>}
      <button type="submit" className="primary" disabled={disabled || busy || !customerId}>{busy ? "Booking…" : "Confirm admin dispatch"}</button>
    </form>}
  </section>;
}
