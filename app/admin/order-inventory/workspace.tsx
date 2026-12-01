"use client";
import {
  inventoryAccounts,
  inventoryAccount,
  inventoryOrderNumber,
  type InventoryAccount,
} from "../../../lib/inventory-accounts";
import InventoryTracking from "./tracking-control";
import InvoiceButton from "./invoice-button";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  LayoutDashboard,
  ShoppingBag,
  ChartNoAxesCombined,
  LogOut,
  ArrowUpRight,
  Plus,
  RefreshCw,
  Search,
  Package,
  PoundSterling,
  TrendingUp,
  Wallet,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import type {
  InventoryData,
  InventoryDetail,
  InventorySummary,
} from "../../../lib/inventory-store";
import {
  inventoryMoney as money,
  paymentStatuses,
  deliveryStatuses,
} from "../../../lib/inventory-calculations";
import AdminWorkspaceSwitcher from "../workspace-switcher";
import InventoryEditor from "./editor";
import InventoryChart, { monthNames } from "./chart";
import "./inventory.css";
type Tab = "dashboard" | "orders" | "analytics";
const currentYear = () =>
  Number(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/London",
      year: "numeric",
    }).format(new Date()),
  );

function shortDate(date: string) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(date + "T12:00:00Z"));
}
function margin(summary: InventorySummary) {
  const revenue = summary.sales_pence - summary.vat_pence;
  return revenue > 0
    ? `${((summary.profit_pence / revenue) * 100).toFixed(1)}%`
    : "—";
}
export default function OrderInventory() {
  const [account, setAccount] = useState<InventoryAccount>("snp");
  const [accountReady, setAccountReady] = useState(false);
  const [editorSaving, setEditorSaving] = useState(false);
  const orderNumber = (number: number) => inventoryOrderNumber(number, account);
  useEffect(() => {
    let chosen: InventoryAccount = "snp";
    try {
      chosen = inventoryAccount(
        new URLSearchParams(window.location.search).get("account") ||
          localStorage.getItem("snp_inventory_account") ||
          "snp",
      );
    } catch {
      /* Invalid stored choices fall back to SNP. */
    }
    setAccount(chosen);
    setAccountReady(true);
  }, []);
  const [tab, setTab] = useState<Tab>("dashboard"),
    [loadedData, setData] = useState<InventoryData | null>(null),
    [error, setError] = useState("");
  const [year, setYear] = useState(String(currentYear())),
    [month, setMonth] = useState("all"),
    [search, setSearch] = useState(""),
    [status, setStatus] = useState("all"),
    [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true),
    [refresh, setRefresh] = useState(0),
    [editor, setEditor] = useState<{
      order: InventoryDetail | null;
      key: string;
    } | null>(null),
    [opening, setOpening] = useState(false),
    [signingOut, setSigningOut] = useState(false),
    [notice, setNotice] = useState("");
  const data = loadedData?.account === account ? loadedData : null;
  useEffect(() => {
    if (!accountReady) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const timeout = window.setTimeout(() => {
      const params = new URLSearchParams({
        account,
        year,
        month,
        search,
        status,
        page: String(page),
      });
      void fetch(`/api/admin/inventory?${params}`, {
        cache: "no-store",
        signal: controller.signal,
      })
        .then(async (response) => {
          if (response.status === 401) {
            window.location.assign("/admin?module=inventory");
            return;
          }
          const result = await response.json();
          if (!response.ok)
            throw Error(result.error || "Could not load inventory.");
          if (!controller.signal.aborted) setData(result);
        })
        .catch((error) => {
          if (!controller.signal.aborted)
            setError(
              error instanceof Error
                ? error.message
                : "Could not load inventory.",
            );
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 200);
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [account, accountReady, year, month, search, status, page, refresh]);
  function switchAccount(next: InventoryAccount) {
    if (next === account) return;
    if (
      editor &&
      !window.confirm(
        "Switch business account? Unsaved order changes will be lost.",
      )
    )
      return;
    setAccount(next);
    setData(null);
    setEditor(null);
    setNotice("");
    setError("");
    setYear(String(currentYear()));
    setMonth("all");
    setSearch("");
    setStatus("all");
    setPage(0);
    setLoading(true);
    try {
      localStorage.setItem("snp_inventory_account", next);
    } catch {
      /* The URL still remembers the choice. */
    }
    const url = new URL(window.location.href);
    url.searchParams.set("account", next);
    window.history.replaceState(null, "", url);
  }
  function show(next: Tab) {
    setTab(next);
    setEditor(null);
    setError("");
    setNotice("");
  }
  function newOrder() {
    setTab("orders");
    setEditor({ order: null, key: crypto.randomUUID() });
    setNotice("");
  }
  async function openOrder(id: string) {
    setOpening(true);
    setError("");
    try {
      const response = await fetch(
        `/api/admin/inventory/${id}?account=${account}`,
        {
          cache: "no-store",
        },
      );
      if (response.status === 401) {
        window.location.assign("/admin?module=inventory");
        return;
      }
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      setEditor({ order: result.order, key: crypto.randomUUID() });
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Could not open order.",
      );
    } finally {
      setOpening(false);
    }
  }
  async function logout() {
    setSigningOut(true);
    setError("");
    try {
      const response = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "logout" }),
      });
      if (!response.ok && response.status !== 401)
        throw Error("Could not sign out. Please try again.");
      window.location.assign("/admin?module=inventory");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not sign out.");
      setSigningOut(false);
    }
  }
  const years = [
    ...new Set([currentYear(), currentYear() - 1, ...(data?.years || [])]),
  ].sort((a, b) => b - a);
  const summary = data?.summary,
    lifetime = data?.lifetime;
  function metricCards(period: InventorySummary | null | undefined) {
    return (
      <div className="oi-metrics">
        <Metric
          label="Total sales"
          value={period ? money(period.sales_pence) : "—"}
          note="Selling prices as entered"
          icon={<PoundSterling size={19} />}
        />
        <Metric
          label="COGS"
          value={period ? money(period.cogs_pence) : "—"}
          note="Cost × quantity"
          icon={<Package size={19} />}
        />
        <Metric
          label="Net profit"
          value={period ? money(period.profit_pence) : "—"}
          note="After VAT and COGS · before overheads"
          icon={<TrendingUp size={19} />}
          featured
        />
        <Metric
          label="VAT total"
          value={period ? money(period.vat_pence) : "—"}
          note="Only orders with VAT enabled"
          icon={<Wallet size={19} />}
        />
      </div>
    );
  }
  function filters() {
    return (
      <div className="oi-filters">
        <div className="oi-search">
          <Search size={18} />
          <input
            aria-label="Search orders by customer or order number"
            placeholder="Search customer or order number…"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(0);
            }}
            maxLength={100}
          />
        </div>
        <div>
          <label htmlFor="oi-year">Year</label>
          <select
            id="oi-year"
            value={year}
            onChange={(event) => {
              setYear(event.target.value);
              setMonth("all");
              setPage(0);
            }}
          >
            <option value="all">All years</option>
            {years.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="oi-month">Month</label>
          <select
            id="oi-month"
            value={month}
            disabled={year === "all"}
            onChange={(event) => {
              setMonth(event.target.value);
              setPage(0);
            }}
          >
            <option value="all">All months</option>
            {monthNames.map((name, index) => (
              <option key={name} value={index + 1}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="oi-status">Delivery</label>
          <select
            id="oi-status"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(0);
            }}
          >
            <option value="all">All statuses</option>
            {Object.entries(deliveryStatuses).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {(search || month !== "all" || status !== "all") && (
          <button
            type="button"
            className="oi-link-button"
            onClick={() => {
              setSearch("");
              setMonth("all");
              setStatus("all");
              setPage(0);
            }}
          >
            Clear filters
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="oi-app">
      <aside className="oi-sidebar">
        <Link href="/admin/order-inventory" className="oi-brand">
          <span className="oi-brand-icon">
            <ShoppingBag size={23} />
          </span>
          <span>
            {inventoryAccounts[account]}
            <small>ORDER INVENTORY</small>
          </span>
        </Link>
        <div className="oi-nav-label">YOUR WORKSPACE</div>
        <nav aria-label="Order Inventory sections">
          {(
            [
              {
                id: "dashboard",
                label: "Dashboard",
                icon: <LayoutDashboard size={19} />,
              },
              {
                id: "orders",
                label: "Orders",
                icon: <ShoppingBag size={19} />,
              },
              {
                id: "analytics",
                label: "Analytics",
                icon: <ChartNoAxesCombined size={19} />,
              },
            ] as const
          ).map((item) => (
            <button
              type="button"
              key={item.id}
              aria-current={tab === item.id ? "page" : undefined}
              onClick={() => {
                if (
                  editor &&
                  !window.confirm(
                    "Leave this order? Unsaved changes will be lost.",
                  )
                )
                  return;
                show(item.id);
              }}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>
        <div className="oi-sidebar-bottom">
          <Link href="/admin">
            <ArrowUpRight size={18} /> Dispatch module
          </Link>
          <button
            type="button"
            disabled={signingOut}
            onClick={() => void logout()}
          >
            <LogOut size={18} />
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
          <p>
            Small details.
            <br />A clearer picture.
          </p>
        </div>
      </aside>
      <main className="oi-main" aria-busy={loading}>
        <header className="oi-topbar">
          <AdminWorkspaceSwitcher
            current="inventory"
            disabled={signingOut || opening || editorSaving}
            hasUnsavedChanges={!!editor}
          />
          <div>
            <span className="oi-admin-avatar">
              {account === "snp" ? "SP" : "EL"}
            </span>
            <span>
              {inventoryAccounts[account]}
              <small>Order Inventory</small>
            </span>
          </div>
        </header>
        <div className="oi-account-bar">
          <div>
            <label htmlFor="oi-business-account">Business account</label>
            <select
              id="oi-business-account"
              value={account}
              disabled={!accountReady || opening || signingOut || editorSaving}
              onChange={(event) =>
                switchAccount(inventoryAccount(event.target.value))
              }
            >
              {Object.entries(inventoryAccounts).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <span>
            Viewing {inventoryAccounts[account]} only · separate orders and
            financial reports
          </span>
        </div>
        {editor ? (
          <InventoryEditor
            key={`${account}-${editor.key}`}
            account={account}
            onBusyChange={setEditorSaving}
            order={editor.order}
            onClose={() => setEditor(null)}
            onSaved={(saved) => {
              setEditor(null);
              setYear(saved.order_date.slice(0, 4));
              setMonth("all");
              setSearch("");
              setStatus("all");
              setRefresh((value) => value + 1);
              setPage(0);
              setNotice("Order saved. Your reports are up to date.");
            }}
          />
        ) : (
          <>
            <div className="oi-heading">
              <div>
                <span className="oi-eyebrow">
                  ORDER INVENTORY / {tab.toUpperCase()}
                </span>
                <h1>
                  {tab === "dashboard"
                    ? "Your business, at a glance."
                    : tab === "orders"
                      ? "Orders"
                      : "Know your numbers."}
                </h1>
                <p>
                  {tab === "dashboard"
                    ? "Sales, costs and profit — all in one place."
                    : tab === "orders"
                      ? "Every customer. Every item. Every order."
                      : "Explore your sales performance and your most valuable customers."}
                </p>
              </div>
              <div className="oi-heading-actions">
                <button
                  type="button"
                  aria-label="Refresh inventory"
                  title="Refresh"
                  className="oi-icon-button"
                  disabled={loading}
                  onClick={() => setRefresh((value) => value + 1)}
                >
                  <RefreshCw size={18} />
                </button>
                <button
                  type="button"
                  className="oi-button oi-primary"
                  onClick={newOrder}
                >
                  <Plus size={18} /> Create order
                </button>
              </div>
            </div>
            {notice && (
              <div className="oi-notice" role="status">
                {notice}
              </div>
            )}
            {error && (
              <div className="error" role="alert">
                {error}{" "}
                <button
                  type="button"
                  onClick={() => setRefresh((value) => value + 1)}
                >
                  Try again
                </button>
              </div>
            )}
            {loading && !data && (
              <p role="status">Loading your order inventory…</p>
            )}
            {tab === "dashboard" ? (
              <>
                <div className="oi-period-caption">
                  ALL-TIME PERFORMANCE{" "}
                  <span>
                    {lifetime?.order_count || 0} orders · cancelled orders
                    excluded
                  </span>
                </div>
                {metricCards(lifetime)}
                <section className="oi-panel">
                  <div className="oi-panel-heading">
                    <div>
                      <h2>Sales report</h2>
                      <p>Monthly sales and cost of goods sold.</p>
                    </div>
                    <div className="oi-year-select">
                      <label htmlFor="oi-report-year">Report year</label>
                      <select
                        id="oi-report-year"
                        value={
                          year === "all"
                            ? String(data?.reportYear || currentYear())
                            : year
                        }
                        onChange={(event) => {
                          setYear(event.target.value);
                          setMonth("all");
                          setPage(0);
                        }}
                      >
                        {years.map((value) => (
                          <option key={value} value={value}>
                            {value}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="oi-report-total">
                    <strong>
                      {data
                        ? money(
                            data.monthly.reduce(
                              (sum, row) => sum + row.sales_pence,
                              0,
                            ),
                          )
                        : "—"}
                    </strong>
                    <span>Sales in {data?.reportYear || year}</span>
                  </div>
                  {data && (
                    <InventoryChart
                      months={data.monthly}
                      year={data.reportYear}
                    />
                  )}
                </section>
                <section className="oi-panel oi-table-panel">
                  <div className="oi-panel-heading">
                    <div>
                      <h2>Month by month</h2>
                      <p>
                        {data?.reportYear || year} · figures exclude cancelled
                        orders.
                      </p>
                    </div>
                    <span className="oi-tag">GBP</span>
                  </div>
                  <MonthlyTable data={data} />
                </section>
                <p className="oi-calculation-note">
                  Net profit = total sales − VAT − COGS. This is profit before
                  overheads, fees, delivery expenses and other business costs.
                  Sales include recorded paid and unpaid orders.
                </p>
              </>
            ) : tab === "orders" ? (
              <>
                <div className="oi-order-metrics">
                  <MiniMetric
                    label="Orders"
                    value={summary?.order_count ?? 0}
                  />
                  <MiniMetric
                    label="Items ordered"
                    value={summary?.item_count ?? 0}
                  />
                  <MiniMetric
                    label="Total sales"
                    value={summary ? money(summary.sales_pence) : "—"}
                  />
                  <MiniMetric
                    label="Unpaid orders"
                    value={summary?.unpaid_count ?? 0}
                  />
                  <MiniMetric
                    label="Cancelled"
                    value={summary?.cancelled_count ?? 0}
                  />
                </div>
                <section className="oi-panel oi-table-panel">
                  {filters()}
                  <div className="oi-table-wrap">
                    <table className="oi-table">
                      <thead>
                        <tr>
                          <th>Order</th>
                          <th>Date ↓</th>
                          <th>Customer</th>
                          <th>Items</th>
                          <th>Total</th>
                          <th>Payment status</th>
                          <th>Delivery status</th>
                          <th>Royal Mail tracking</th>
                          <th>Invoice</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data?.orders.map((order) => (
                          <tr key={order.id}>
                            <td>
                              <button
                                type="button"
                                className="oi-order-link"
                                disabled={opening}
                                onClick={() => void openOrder(order.id)}
                              >
                                {orderNumber(order.number)}
                              </button>
                            </td>
                            <td>{shortDate(order.order_date)}</td>
                            <td>
                              <strong>{order.customer_name}</strong>
                              {order.vat_enabled && <small>VAT included</small>}
                            </td>
                            <td>{order.item_count}</td>
                            <td className="oi-money-cell">
                              {money(order.sales_pence)}
                            </td>
                            <td>
                              <span
                                className={`oi-status oi-${order.payment_status}`}
                              >
                                <i />
                                {paymentStatuses[order.payment_status]}
                              </span>
                            </td>
                            <td>
                              <span
                                className={`oi-status oi-${order.delivery_status}`}
                              >
                                {deliveryStatuses[order.delivery_status]}
                              </span>
                            </td>
                            <td><InventoryTracking key={`${order.id}:${order.version}`} order={order} onSaved={()=>setRefresh(value=>value+1)}/></td>
                            <td><InvoiceButton id={order.id} account={account}/></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {!loading && !data?.orders.length && (
                    <div className="oi-empty">
                      <ShoppingBag size={34} />
                      <h3>
                        {search || month !== "all" || status !== "all"
                          ? "No orders match these filters"
                          : "Your orders start here"}
                      </h3>
                      <p>Create an order or try another reporting period.</p>
                      <button
                        type="button"
                        className="oi-button oi-primary"
                        onClick={newOrder}
                      >
                        <Plus size={16} /> Create order
                      </button>
                    </div>
                  )}
                  {opening && (
                    <p role="status" className="oi-loading-note">
                      Opening order…
                    </p>
                  )}
                  <div className="oi-pagination">
                    <span>
                      {data?.total
                        ? `${page * 20 + 1}–${Math.min((page + 1) * 20, data.total)} of ${data.total} orders`
                        : "0 orders"}
                    </span>
                    <div>
                      <button
                        type="button"
                        aria-label="Previous orders"
                        disabled={loading || page === 0}
                        onClick={() => setPage((value) => value - 1)}
                      >
                        <ChevronLeft size={17} />
                      </button>
                      <span>Page {page + 1}</span>
                      <button
                        type="button"
                        aria-label="Next orders"
                        disabled={
                          loading || !data || (page + 1) * 20 >= data.total
                        }
                        onClick={() => setPage((value) => value + 1)}
                      >
                        <ChevronRight size={17} />
                      </button>
                    </div>
                  </div>
                </section>
                <p className="oi-calculation-note">
                  Select an order number to view items, edit amounts or update
                  payment and delivery status. The period summaries exclude
                  cancelled orders.
                </p>
              </>
            ) : (
              <>
                <section className="oi-panel oi-filter-panel">
                  {filters()}
                </section>
                {metricCards(summary)}
                <div className="oi-order-metrics">
                  <MiniMetric
                    label="Average order"
                    value={
                      summary?.order_count
                        ? money(
                            Math.round(
                              summary.sales_pence / summary.order_count,
                            ),
                          )
                        : money(0)
                    }
                  />
                  <MiniMetric
                    label="Net margin"
                    value={summary ? margin(summary) : "—"}
                  />
                  <MiniMetric
                    label="Units sold"
                    value={summary?.item_count ?? 0}
                  />
                  <MiniMetric
                    label="Customers"
                    value={summary?.customer_count ?? 0}
                  />
                </div>
                <div className="oi-analytics-grid">
                  <section className="oi-panel oi-table-panel">
                    <div className="oi-panel-heading">
                      <div>
                        <h2>Top customers</h2>
                        <p>Ranked by sales within your filters.</p>
                      </div>
                      <span className="oi-tag">TOP 10</span>
                    </div>
                    <div className="oi-table-wrap">
                      <table className="oi-table">
                        <thead>
                          <tr>
                            <th>Customer</th>
                            <th>Orders</th>
                            <th>Sales</th>
                            <th>Net profit</th>
                          </tr>
                        </thead>
                        <tbody>
                          {data?.topCustomers.map((customer, index) => (
                            <tr key={index}>
                              <td>
                                <span className="oi-rank">{index + 1}</span>
                                <strong>{customer.name}</strong>
                              </td>
                              <td>{customer.order_count}</td>
                              <td>{money(customer.sales_pence)}</td>
                              <td>{money(customer.profit_pence)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {!data?.topCustomers.length && (
                      <p className="oi-loading-note">
                        No sales for this period yet.
                      </p>
                    )}
                  </section>
                  <section className="oi-panel">
                    <h2>Payment overview</h2>
                    <p className="oi-subtle">
                      Order counts in the selected period.
                    </p>
                    <PaymentBreakdown summary={summary} />
                    <div className="oi-insight">
                      <TrendingUp size={20} />
                      <p>
                        <strong>
                          {summary ? margin(summary) : "—"} net margin
                        </strong>
                        <span>
                          Profit as a share of sales after VAT, before
                          overheads.
                        </span>
                      </p>
                    </div>
                  </section>
                </div>
                <section className="oi-panel">
                  <div className="oi-panel-heading">
                    <div>
                      <h2>Annual trend</h2>
                      <p>
                        {data?.reportYear || currentYear()} · full-year sales
                        and COGS, independent of month, search and status
                        filters.
                      </p>
                    </div>
                  </div>
                  {data && (
                    <InventoryChart
                      months={data.monthly}
                      year={data.reportYear}
                    />
                  )}
                </section>
                <p className="oi-calculation-note">
                  Only the annual trend uses the full report year. Other
                  analytics follow your selected filters. Unpaid orders are
                  recorded sales; these figures do not represent cash received.
                </p>
              </>
            )}
          </>
        )}
        <footer className="oi-footer">
          {inventoryAccounts[account].toUpperCase()}{" "}
          <span>Order Inventory · GBP</span>
        </footer>
      </main>
    </div>
  );
}
function Metric({
  label,
  value,
  note,
  icon,
  featured = false,
}: {
  label: string;
  value: string;
  note: string;
  icon: React.ReactNode;
  featured?: boolean;
}) {
  return (
    <article className={`oi-metric${featured ? " oi-metric-featured" : ""}`}>
      <div>
        <span>{label}</span>
        {icon}
      </div>
      <strong>{value}</strong>
      <small>{note}</small>
    </article>
  );
}
function MiniMetric({
  label,
  value,
}: {
  label: string;
  value: string | number;
}) {
  return (
    <div>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
function MonthlyTable({ data }: { data: InventoryData | null }) {
  const totals = data?.monthly.reduce(
    (sum, row) => ({
      orders: sum.orders + row.order_count,
      items: sum.items + row.item_count,
      sales: sum.sales + row.sales_pence,
      cogs: sum.cogs + row.cogs_pence,
      vat: sum.vat + row.vat_pence,
      profit: sum.profit + row.profit_pence,
    }),
    { orders: 0, items: 0, sales: 0, cogs: 0, vat: 0, profit: 0 },
  );
  return (
    <div className="oi-table-wrap">
      <table className="oi-table">
        <thead>
          <tr>
            <th>Month</th>
            <th>Orders</th>
            <th>Items</th>
            <th>Total sales</th>
            <th>COGS</th>
            <th>VAT</th>
            <th>Net profit</th>
          </tr>
        </thead>
        <tbody>
          {data?.monthly.map((row) => (
            <tr key={row.month}>
              <td>
                {monthNames[row.month - 1]} {data.reportYear}
              </td>
              <td>{row.order_count}</td>
              <td>{row.item_count}</td>
              <td>{money(row.sales_pence)}</td>
              <td>{money(row.cogs_pence)}</td>
              <td>{money(row.vat_pence)}</td>
              <td
                className={row.profit_pence < 0 ? "oi-negative" : "oi-profit"}
              >
                {money(row.profit_pence)}
              </td>
            </tr>
          ))}
        </tbody>
        {totals && (
          <tfoot>
            <tr>
              <th>Year total</th>
              <td>{totals.orders}</td>
              <td>{totals.items}</td>
              <td>{money(totals.sales)}</td>
              <td>{money(totals.cogs)}</td>
              <td>{money(totals.vat)}</td>
              <td>{money(totals.profit)}</td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
function PaymentBreakdown({ summary }: { summary?: InventorySummary }) {
  const total = summary?.order_count || 0,
    unpaid = summary?.unpaid_count || 0,
    paid = total - unpaid;
  return (
    <div className="oi-payment-breakdown">
      <strong>
        {total}
        <small>orders</small>
      </strong>
      <div className="oi-payment-track">
        <span style={{ width: `${total ? (paid / total) * 100 : 0}%` }} />
      </div>
      <div>
        <span>
          <i /> Paid
        </span>
        <b>{paid}</b>
      </div>
      <div>
        <span>
          <i /> Unpaid
        </span>
        <b>{unpaid}</b>
      </div>
    </div>
  );
}
