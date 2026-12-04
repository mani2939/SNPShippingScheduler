"use client";
import NewCustomer from "../new-customer";
import type { InventoryAccount } from "../../../lib/inventory-accounts";
import { useEffect, useState } from "react";
type Customer = { id: string | null; name: string; email: string | null; phone?: string | null };
export default function InventoryCustomerPicker({
  name,
  account,
  customerId,
  onChange,
  disabled,
  onBusyChange,
}: {
  name: string;
  account: InventoryAccount;
  customerId: string;
  onChange: (name: string, id: string) => void;
  disabled: boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const [open, setOpen] = useState(false),
    [options, setOptions] = useState<Customer[]>([]),
    [active, setActive] = useState(-1),
    [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      void fetch(
        `/api/admin/inventory/customers?account=${account}&q=${encodeURIComponent(name)}`,
        { signal: controller.signal, cache: "no-store" },
      )
        .then(async (response) => {
          if (response.status === 401) {
            window.location.assign("/admin?module=inventory");
            return;
          }
          const data = await response.json();
          if (!response.ok) throw Error(data.error);
          if (!controller.signal.aborted) {
            setOptions(data.customers);
            setActive(-1);
            setError("");
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setOptions([]);
            setError(
              "Customer search unavailable. You can enter a name manually.",
            );
          }
        });
    }, 180);
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [name, open, account]);
  function choose(customer: Customer) {
    onChange(customer.name, customer.id || "");
    setOpen(false);
  }
  return (
    <div className="oi-customer">
      <label htmlFor="oi-customer">Customer name</label>
      <input
        id="oi-customer"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls="oi-customer-options"
        aria-activedescendant={
          open && active >= 0 ? `oi-customer-${active}` : undefined
        }
        required
        minLength={2}
        maxLength={100}
        autoComplete="off"
        value={name}
        disabled={disabled}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={(event) => {
          onChange(event.target.value, "");
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
            setActive((index) => Math.min(index + 1, options.length - 1));
          }
          if (event.key === "ArrowUp") {
            event.preventDefault();
            setActive((index) => Math.max(0, index - 1));
          }
          if (event.key === "Enter" && open && active >= 0 && options[active]) {
            event.preventDefault();
            choose(options[active]);
          }
        }}
        placeholder="Search name, email or phone"
      />
      {open && (
        <ul id="oi-customer-options" role="listbox" aria-label="Customers">
          {options.map((customer, index) => (
            <li
              id={`oi-customer-${index}`}
              key={customer.id || customer.name}
              role="option"
              aria-selected={active === index}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => choose(customer)}
            >
              <strong>{customer.name}</strong>
              <small>{[customer.email, customer.phone].filter(Boolean).join(" · ")}</small>
            </li>
          ))}
          {!options.length && (
            <li role="presentation">
              {error ||
                "No matching customers. Create a new customer below."}
            </li>
          )}
        </ul>
      )}
      <NewCustomer onOpen={() => setOpen(false)} initialName={name} disabled={disabled} onBusyChange={onBusyChange} onCreated={choose} />
      <small>
        {customerId
          ? "Linked to this customer’s account and order history."
          : "Select or create a customer account to show this order in their history. A manually entered name alone is not linked."}
      </small>
    </div>
  );
}
