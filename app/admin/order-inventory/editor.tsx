"use client";
import {
  inventoryAccounts,
  inventoryOrderNumber,
  type InventoryAccount,
} from "../../../lib/inventory-accounts";
import { useState } from "react";
import { Plus, Trash2, ArrowLeft, Save } from "lucide-react";
import InvoiceButton from "./invoice-button";
import InventoryCustomerPicker from "./customer-picker";
import {
  inventoryMoney as money,
  inventoryTotals,
  inventoryShippingPence,
  automaticInventoryVAT,
  moneyInput,
  validateInventoryItems,
  paymentStatuses,
  deliveryStatuses,
  type InventoryItemInput,
} from "../../../lib/inventory-calculations";
import type { InventoryDetail } from "../../../lib/inventory-store";
import { trackingURL } from "../../../lib/tracking";
import { today } from "../../../lib/schedule";
const blankItem = (): InventoryItemInput & { key: string } => ({
  key: crypto.randomUUID(),
  description: "",
  quantity: "1",
  cost: "",
  selling: "",
});
const pounds = (pence: number) => (pence / 100).toFixed(2);
export default function InventoryEditor({
  order,
  account,
  onBusyChange,
  onClose,
  onSaved,
}: {
  order: InventoryDetail | null;
  account: InventoryAccount;
  onBusyChange: (busy: boolean) => void;
  onClose: () => void;
  onSaved: (saved: InventoryDetail) => void;
}) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [name, setName] = useState(order?.customer_name || ""),
    [customerId, setCustomerId] = useState(order?.customer_id || "");
  const [date, setDate] = useState(order?.order_date || today("Europe/London"));
  const [royalMailTracking, setRoyalMailTracking] = useState(order?.royal_mail_tracking || "");
  const [vat, setVat] = useState(order?.vat_enabled || false);
  const [payment, setPayment] = useState<keyof typeof paymentStatuses>(
    order?.payment_status || "unpaid",
  );
  const [delivery, setDelivery] = useState<keyof typeof deliveryStatuses>(
    order?.delivery_status || "unfulfilled",
  );
  const [items, setItems] = useState(() =>
    order
      ? order.items.map((item) => ({
          key: crypto.randomUUID(),
          description: item.description,
          quantity: String(item.quantity),
          cost: pounds(item.cost_pence),
          selling: pounds(item.selling_pence),
        }))
      : [blankItem()],
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  let totals: ReturnType<typeof inventoryTotals> | null = null;
  try {
    totals = inventoryTotals(validateInventoryItems(items, vat), inventoryShippingPence, vat);
  } catch {
    /* Incomplete rows are validated on save. */
  }
  function change(key: string, field: keyof InventoryItemInput, value: string) {
    setItems((rows) =>
      rows.map((row) => (row.key === key ? { ...row, [field]: value } : row)),
    );
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setBusy(true);
    onBusyChange(true);
    try {
      validateInventoryItems(items, vat);
      const response = await fetch("/api/admin/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId,
          account,
          ...(order ? { id: order.id, version: order.version } : {}),
          date,
          customerId: customerId || undefined,
          customerName: name,
          vatEnabled: vat,
          paymentStatus: payment,
          deliveryStatus: delivery,
          royalMailTracking,
          items: items.map(({ key, ...item }) => item),
        }),
      });
      if (response.status === 401) {
        window.location.assign("/admin?module=inventory");
        return;
      }
      const data = await response.json();
      if (!response.ok) throw Error(data.error || "Could not save order.");
      onSaved(data.order);
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Could not save order. Please try again.",
      );
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  }
  return (
    <div className="oi-editor">
      <button
        className="oi-back"
        type="button"
        disabled={busy}
        onClick={() => {
          if (window.confirm("Leave this order? Unsaved changes will be lost."))
            onClose();
        }}
      >
        <ArrowLeft size={17} /> Back to orders
      </button>
      <div className="oi-heading">
        <div>
          <span className="oi-eyebrow">ORDER INVENTORY / ORDERS</span>
          <h1>
            {order
              ? `Edit ${inventoryOrderNumber(order.number, account)}`
              : "Create an order"}
          </h1>
          <p>
            Add the customer and the items they ordered. All amounts are in GBP.
            Account: {inventoryAccounts[account]}.
          </p>
        </div>
        {order && <div><InvoiceButton id={order.id} account={account} disabled={busy}/><small className="oi-invoice-note">Invoice uses the saved order. Save changes before downloading.</small></div>}
      </div>
      <form onSubmit={save}>
        <fieldset disabled={busy} className="oi-form-fieldset">
          <section className="oi-panel">
            <div className="oi-panel-heading">
              <h2>Order details</h2>
              <span className="oi-tag">
                {order ? "Existing order" : "New order"}
              </span>
            </div>
            <div className="oi-order-fields">
              <InventoryCustomerPicker
                account={account}
                name={name}
                customerId={customerId}
                onBusyChange={value => { setBusy(value); onBusyChange(value); }}
                disabled={busy}
                onChange={(name, id) => {
                  setName(name);
                  setCustomerId(id);
                }}
              />
              <div>
                <label htmlFor="oi-date">Order date</label>
                <input
                  id="oi-date"
                  required
                  type="date"
                  min="2000-01-01"
                  max="2100-12-31"
                  value={date}
                  onChange={(event) => setDate(event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="oi-payment">Payment status</label>
                <select
                  id="oi-payment"
                  value={payment}
                  onChange={(event) =>
                    setPayment(event.target.value as typeof payment)
                  }
                >
                  {Object.entries(paymentStatuses).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="oi-delivery">Delivery status</label>
                <select
                  id="oi-delivery"
                  value={delivery}
                  onChange={(event) =>
                    setDelivery(event.target.value as typeof delivery)
                  }
                >
                  {Object.entries(deliveryStatuses).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="oi-vat-choice">
              <label>
                <input
                  type="checkbox"
                  checked={vat}
                  onChange={(event) => setVat(event.target.checked)}
                />
                <span>
                  <strong>VAT applies to this order</strong>
                  <small>
                    {vat
                      ? "20% VAT is calculated automatically from VAT-inclusive selling prices, rounded per item row."
                      : "Optional — VAT is £0 while switched off."}
                  </small>
                </span>
              </label>
            </div>
          </section>
          <section className="oi-panel oi-items-panel">
            <div className="oi-panel-heading">
              <div>
                <h2>Items in this order</h2>
                <p>
                  Cost and selling prices are per unit. Quantity multiplies both
                  prices.
                </p>
              </div>
              <span className="oi-tag">{items.length} / 100 rows</span>
            </div>
            <div className="oi-item-head" aria-hidden="true">
              <span>Description</span>
              <span>Cost / unit</span>
              <span>Sell / unit{vat ? " (inc. VAT)" : ""}</span>
              <span>Qty</span>
              <span>VAT / row (auto)</span>
              <span>Sales total</span>
              <span />
            </div>
            <div className="oi-item-rows">
              {items.map((item, index) => {
                const rowTotal =
                  Number(item.selling) * Number(item.quantity) * 100;
                let rowVAT = 0;
                try {
                  rowVAT = automaticInventoryVAT(
                    moneyInput(item.selling, "selling price"),
                    Number(item.quantity) || 0,
                    vat,
                  );
                } catch {
                  /* Show zero until a valid price is entered. */
                }
                return (
                  <div className="oi-item-row" key={item.key}>
                    <div>
                      <label
                        className="oi-mobile-label"
                        htmlFor={`desc-${item.key}`}
                      >
                        Description
                      </label>
                      <input
                        id={`desc-${item.key}`}
                        aria-label={`Item ${index + 1} description`}
                        placeholder="e.g. Kundan necklace set"
                        required
                        maxLength={500}
                        value={item.description}
                        onChange={(event) =>
                          change(item.key, "description", event.target.value)
                        }
                      />
                    </div>
                    <div>
                      <label
                        className="oi-mobile-label"
                        htmlFor={`cost-${item.key}`}
                      >
                        Cost / unit (£)
                      </label>
                      <input
                        id={`cost-${item.key}`}
                        aria-label={`Item ${index + 1} cost per unit in pounds`}
                        type="number"
                        inputMode="decimal"
                        min="0"
                        max="999999.99"
                        step="0.01"
                        required
                        placeholder="0.00"
                        value={item.cost}
                        onChange={(event) =>
                          change(item.key, "cost", event.target.value)
                        }
                      />
                    </div>
                    <div>
                      <label
                        className="oi-mobile-label"
                        htmlFor={`sell-${item.key}`}
                      >
                        Sell / unit (£)
                      </label>
                      <input
                        id={`sell-${item.key}`}
                        aria-label={`Item ${index + 1} selling price per unit in pounds`}
                        type="number"
                        inputMode="decimal"
                        min="0"
                        max="999999.99"
                        step="0.01"
                        required
                        placeholder="0.00"
                        value={item.selling}
                        onChange={(event) =>
                          change(item.key, "selling", event.target.value)
                        }
                      />
                    </div>
                    <div>
                      <label
                        className="oi-mobile-label"
                        htmlFor={`qty-${item.key}`}
                      >
                        Quantity
                      </label>
                      <input
                        id={`qty-${item.key}`}
                        aria-label={`Item ${index + 1} quantity`}
                        type="number"
                        inputMode="numeric"
                        min="1"
                        max="9999"
                        step="1"
                        required
                        value={item.quantity}
                        onChange={(event) =>
                          change(item.key, "quantity", event.target.value)
                        }
                      />
                    </div>
                    <div>
                      <label
                        className="oi-mobile-label"
                        htmlFor={`vat-${item.key}`}
                      >
                        VAT / row (£)
                      </label>
                      <input
                        id={`vat-${item.key}`}
                        aria-label={`Item ${index + 1} total VAT amount in pounds`}
                        readOnly
                        aria-readonly="true"
                        title="Calculated automatically at 20% from the VAT-inclusive row total"
                        type="text"
                        value={pounds(rowVAT)}
                      />
                    </div>
                    <div className="oi-row-total">
                      <span className="oi-mobile-label">Sales total</span>
                      <strong>
                        {Number.isFinite(rowTotal)
                          ? money(Math.round(rowTotal))
                          : "—"}
                      </strong>
                    </div>
                    <button
                      type="button"
                      className="oi-icon-button"
                      aria-label={`Remove item ${index + 1}`}
                      title="Remove item"
                      disabled={items.length === 1}
                      onClick={() =>
                        setItems((rows) =>
                          rows.filter((row) => row.key !== item.key),
                        )
                      }
                    >
                      <Trash2 size={17} />
                    </button>
                  </div>
                );
              })}
            </div>
            <button
              type="button"
              className="oi-button secondary"
              disabled={items.length >= 100}
              onClick={() => setItems((rows) => [...rows, blankItem()])}
            >
              <Plus size={16} /> Add item
            </button>
          </section>
          <section className="oi-panel">
            <h2>Royal Mail tracking</h2>
            <label htmlFor="oi-royal-mail-tracking">Tracking number (optional)</label>
            <input id="oi-royal-mail-tracking" value={royalMailTracking} maxLength={100} disabled={delivery === "cancelled"} placeholder="e.g. AB123456789GB" onChange={e=>{
              setRoyalMailTracking(e.target.value);
              if(e.target.value.trim() && delivery !== "delivered" && delivery !== "cancelled") setDelivery("in_transit");
            }}/>
            <p>Save the order to save tracking and automatically mark it Dispatched. Delivered orders stay Delivered; cancelled orders cannot receive new tracking. No notification is sent.</p>
            {order?.royal_mail_tracking && <a href={trackingURL(order.royal_mail_tracking)} target="_blank" rel="noopener noreferrer">Track {order.royal_mail_tracking} on Royal Mail</a>}
          </section>
          <section className="oi-panel oi-totals">
            <div>
              <h2>Order summary</h2>
              <p>
                Net profit = sales − VAT − COGS, before overheads and other
                expenses. Costs use the values you enter.
              </p>
              {delivery === "cancelled" && (
                <p className="oi-warning">
                  Cancelled orders are excluded from sales, COGS, VAT and profit
                  reports.
                </p>
              )}
            </div>
            <dl>
              <div>
                <dt>Items</dt>
                <dd>{totals?.item_count ?? "—"}</dd>
              </div>
              <div><dt>Items subtotal</dt><dd>{totals ? money(totals.sales_pence - inventoryShippingPence) : "—"}</dd></div>
              <div><dt>Shipping</dt><dd>{money(inventoryShippingPence)}</dd></div>
              <div>
                <dt>Total sales{vat ? " (inc. VAT)" : ""}</dt>
                <dd>{totals ? money(totals.sales_pence) : "—"}</dd>
              </div>
              <div>
                <dt>VAT</dt>
                <dd>{totals ? money(totals.vat_pence) : "—"}</dd>
              </div>
              <div>
                <dt>COGS</dt>
                <dd>{totals ? money(totals.cogs_pence) : "—"}</dd>
              </div>
              <div className="oi-profit-total">
                <dt>Net profit</dt>
                <dd>{totals ? money(totals.profit_pence) : "—"}</dd>
              </div>
            </dl>
          </section>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <div className="oi-save-bar">
            <span>
              {order
                ? "Changes update the reports automatically."
                : "Your order will appear in Orders and reports after saving."}
            </span>
            <button className="oi-button oi-primary" disabled={busy}>
              <Save size={17} />
              {busy ? "Saving…" : order ? "Save changes" : "Create order"}
            </button>
          </div>
        </fieldset>
      </form>
    </div>
  );
}
