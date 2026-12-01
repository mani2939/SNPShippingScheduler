"use client";
import { Fragment, useEffect, useState } from "react";
import Link from "next/link";
import { inventoryAccounts, inventoryAccount, inventoryOrderNumber, type InventoryAccount } from "../../lib/inventory-accounts";
import { inventoryMoney as money, deliveryStatuses, paymentStatuses } from "../../lib/inventory-calculations";
import type { InventoryData, InventoryDetail } from "../../lib/inventory-store";
import InvoiceButton from "./order-inventory/invoice-button";
import InventoryTracking from "./order-inventory/tracking-control";

function OrderItems({id,account}:{id:string;account:InventoryAccount}){
 const [order,setOrder]=useState<InventoryDetail|null>(null),[error,setError]=useState("");
 useEffect(()=>{const controller=new AbortController();void fetch(`/api/admin/inventory/${id}?account=${account}`,{cache:"no-store",signal:controller.signal}).then(async r=>{const d=await r.json();if(!r.ok)throw Error(d.error);if(!controller.signal.aborted)setOrder(d.order);}).catch(e=>{if(!controller.signal.aborted)setError(e.message||"Could not load items.");});return()=>controller.abort();},[id,account]);
 if(error)return <p role="alert">{error}</p>;if(!order)return <p>Loading items…</p>;
 return <div className="dispatch-order-items"><h3>{inventoryOrderNumber(order.number,account)} · {order.customer_name}</h3><ul>{order.items.map((item,i)=><li key={i}>{item.description} · {item.quantity} × {money(item.selling_pence)} = <strong>{money(item.quantity*item.selling_pence)}</strong></li>)}</ul><p>Shipping: {money(order.shipping_pence)} · <strong>Total: {money(order.sales_pence)}</strong></p></div>;
}
export default function DispatchInventoryOrders({customer,onClearCustomer}:{customer:{id:string;name:string}|null;onClearCustomer:()=>void}){
 const [account,setAccount]=useState<InventoryAccount>('snp'),[ready,setReady]=useState(false),[loaded,setLoaded]=useState<InventoryData|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState("");
 const [search,setSearch]=useState(""),[year,setYear]=useState('all'),[month,setMonth]=useState('all'),[status,setStatus]=useState('all'),[page,setPage]=useState(0),[refresh,setRefresh]=useState(0),[selected,setSelected]=useState<string|null>(null);
 const data=loaded?.account===account?loaded:null;
 useEffect(()=>{try{const raw=new URLSearchParams(window.location.search).get('orderAccount')||localStorage.getItem('snp_inventory_account')||'snp';setAccount(inventoryAccount(raw));}catch{setAccount('snp');}setReady(true);},[]);
 useEffect(()=>{
  if(!ready)return;const controller=new AbortController();setLoading(true);setError("");setLoaded(null);
  const params=new URLSearchParams({account,search,year,month,status,page:String(page),...(customer?{customerId:customer.id}:{})});
  const timer=window.setTimeout(()=>void fetch('/api/admin/inventory?'+params,{cache:"no-store",signal:controller.signal}).then(async r=>{if(r.status===401){window.location.assign('/admin');return;}const d=await r.json();if(!r.ok)throw Error(d.error);if(!controller.signal.aborted)setLoaded(d);}).catch(e=>{if(!controller.signal.aborted)setError(e.message||"Could not load orders.");}).finally(()=>{if(!controller.signal.aborted)setLoading(false);}),180);
  return()=>{clearTimeout(timer);controller.abort();};
 },[ready,account,search,year,month,status,page,refresh,customer?.id]);
 function switchAccount(value:string){const a=inventoryAccount(value);setAccount(a);setLoaded(null);setPage(0);setSearch('');setYear('all');setMonth('all');setStatus('all');setSelected(null);try{localStorage.setItem('snp_inventory_account',a);const u=new URL(window.location.href);u.searchParams.set('orderAccount',a);window.history.replaceState(null,'',u);}catch{}}
 const years=Array.from(new Set([new Date().getFullYear(),...(data?.years||[]),...(year==='all'?[]:[Number(year)])])).sort((a,b)=>b-a);
 return <section className="dispatch-inventory-orders">
  <div className="panel dispatch-orders-heading"><div><h2>Orders from Order Inventory</h2><p>Live inventory orders for {inventoryAccounts[account]}. Create and edit orders in Order Inventory; add tracking or download invoices here.</p></div><Link className="secondary" href={`/admin/order-inventory?account=${account}`}>Open Order Inventory</Link></div>
  <div className="customers-tools dispatch-inventory-filters">
   <label>Business account<select aria-label="Orders business account" value={account} disabled={!ready} onChange={e=>switchAccount(e.target.value)}>{Object.entries(inventoryAccounts).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
   <label>Search orders<input type="search" aria-label="Search orders" value={search} placeholder="Customer name or order number" onChange={e=>{setSearch(e.target.value);setPage(0);setSelected(null);}}/></label>
   <label>Year<select aria-label="Year" value={year} onChange={e=>{setYear(e.target.value);setMonth('all');setPage(0);}}><option value="all">All years</option>{years.map(y=><option key={y}>{y}</option>)}</select></label>
   <label>Month<select aria-label="Month" value={month} disabled={year==='all'} onChange={e=>{setMonth(e.target.value);setPage(0);}}><option value="all">All months</option>{Array.from({length:12},(_,i)=><option key={i} value={i+1}>{new Intl.DateTimeFormat('en-GB',{month:'long'}).format(new Date(2026,i,1))}</option>)}</select></label>
   <label>Delivery status<select aria-label="Delivery status" value={status} onChange={e=>{setStatus(e.target.value);setPage(0);}}><option value="all">All statuses</option>{Object.entries(deliveryStatuses).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
   <button type="button" className="secondary" onClick={()=>setRefresh(n=>n+1)}>Refresh orders</button>
  </div>
  {customer&&<p>Showing orders for <strong>{customer.name}</strong>. <button type="button" className="secondary" onClick={()=>{setPage(0);onClearCustomer();}}>Show all customers</button></p>}
  {error&&<p role="alert" className="error">{error}</p>}
  <div className="panel table-wrap"><table><thead><tr><th>Order</th><th>Date</th><th>Customer</th><th>Items</th><th>Total</th><th>Payment</th><th>Status</th><th>Royal Mail tracking</th><th>Invoice</th></tr></thead><tbody>
   {data?.orders.map(order=><Fragment key={order.id}><tr><td><button type="button" className="secondary" onClick={()=>setSelected(selected===order.id?null:order.id)} aria-expanded={selected===order.id}>{inventoryOrderNumber(order.number,account)}</button></td><td>{new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(order.order_date+'T12:00:00Z'))}</td><td>{order.customer_name}</td><td>{order.item_count}</td><td>{money(order.sales_pence)}</td><td>{paymentStatuses[order.payment_status]}</td><td>{deliveryStatuses[order.delivery_status]}</td><td><InventoryTracking key={`${order.id}:${order.version}`} order={order} onSaved={()=>{setRefresh(n=>n+1);setSelected(null);}}/></td><td><InvoiceButton id={order.id} account={account}/></td></tr>{selected===order.id&&<tr><td colSpan={9}><OrderItems key={`${account}:${order.id}`} id={order.id} account={account}/></td></tr>}</Fragment>)}
  </tbody></table>{loading?<p className="empty" role="status">Loading inventory orders…</p>:!data?.orders.length&&<p className="empty">No inventory orders match these filters.</p>}</div>
  <div className="dispatch-orders-pagination"><span>{data?.total||0} {data?.total===1?"order":"orders"} · Page {page+1} of {Math.max(1,Math.ceil((data?.total||0)/20))}</span><button type="button" className="secondary" disabled={loading||page===0} onClick={()=>{setPage(p=>p-1);setSelected(null);}}>Previous</button><button type="button" className="secondary" disabled={loading||(page+1)*20>=(data?.total||0)} onClick={()=>{setPage(p=>p+1);setSelected(null);}}>Next</button></div>
 </section>;
}
