"use client";
import { useEffect,useState } from "react";
import { Download,Package,RefreshCw } from "lucide-react";
import type { CustomerInventoryOrder } from "../lib/customer-inventory-orders";
import { inventoryOrderNumber } from "../lib/inventory-accounts";
import { deliveryStatuses,inventoryMoney as money } from "../lib/inventory-calculations";
import { trackingURL } from "../lib/tracking";
export function CustomerInvoiceButton({id}:{id:string}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 async function download(){setBusy(true);setError('');try{
  const r=await fetch(`/api/customer/orders/${id}/invoice`,{cache:'no-store'});
  if(r.status===401){window.location.assign('/account');return;}
  if(!r.ok){const d=await r.json();throw Error(d.error||'Could not download invoice.');}
  const url=URL.createObjectURL(await r.blob()),link=document.createElement('a');link.href=url;link.download=r.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1]||'Invoice.pdf';document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),10000);
 }catch(e){setError(e instanceof Error?e.message:'Could not download invoice.');}finally{setBusy(false);}}
 return <span className="customer-invoice-action"><button type="button" className="secondary" disabled={busy} onClick={()=>void download()}><Download size={15}/>{busy?'Preparing…':'Download invoice'}</button>{error&&<small role="alert">{error}</small>}</span>;
}
export default function CustomerInventoryOrders({legacy}:{legacy:React.ReactNode}){
 const [orders,setOrders]=useState<CustomerInventoryOrder[]>([]),[page,setPage]=useState(0),[hasMore,setHasMore]=useState(false),[hasLegacy,setHasLegacy]=useState(false),[loading,setLoading]=useState(true),[error,setError]=useState(''),[refresh,setRefresh]=useState(0),[showLegacy,setShowLegacy]=useState(false);
 useEffect(()=>{const controller=new AbortController();setLoading(true);setError('');void fetch(`/api/customer/orders?page=${page}`,{cache:'no-store',signal:controller.signal}).then(async r=>{if(r.status===401){window.location.assign('/account');return;}const d=await r.json();if(!r.ok)throw Error(d.error);if(!controller.signal.aborted){setOrders(d.orders);setHasMore(d.hasMore);setHasLegacy(d.hasLegacyOrders);}}).catch(e=>{if(!controller.signal.aborted)setError(e.message||'Could not load orders.');}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();},[page,refresh]);
 return <><div className="page-intro"><div><div className="eyebrow">YOUR ACCOUNT / ORDERS</div><h1>Order history</h1><p>Your orders, delivery updates and invoices. Totals include shipping.</p></div><button type="button" className="secondary" disabled={loading} onClick={()=>setRefresh(n=>n+1)}><RefreshCw size={16}/> Refresh</button></div>
  {loading?<p role="status">Loading orders…</p>:error?<p className="error" role="alert">{error}</p>:<section className="panel table-wrap customer-inventory-history"><table><thead><tr><th>Order ID</th><th>Date</th><th>Total incl. shipping</th><th>Delivery status</th><th>Royal Mail tracking</th><th>Invoice</th></tr></thead><tbody>{orders.map(order=><tr key={order.id}><td className="customer-order-reference">{inventoryOrderNumber(order.number,order.account)}</td><td>{new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(order.order_date+'T12:00:00Z'))}</td><td><strong>{money(order.total_pence)}</strong><small>Includes {money(order.shipping_pence)} shipping</small></td><td><span className={`customer-delivery-status customer-delivery-${order.delivery_status}`}>{deliveryStatuses[order.delivery_status]}</span></td><td>{order.royal_mail_tracking?<a className="tracking-link" href={trackingURL(order.royal_mail_tracking)} target="_blank" rel="noopener noreferrer">{order.royal_mail_tracking}</a>:<span className="muted">Not available yet</span>}</td><td><CustomerInvoiceButton id={order.id}/></td></tr>)}</tbody></table>{!orders.length&&<div className="empty"><Package size={28}/><h3>No orders yet</h3><p>Orders linked to your account will appear here.</p></div>}</section>}
  <nav className="history-pagination" aria-label="Order history pages"><button type="button" className="secondary" disabled={loading||page===0} onClick={()=>setPage(p=>p-1)}>Previous</button><span>Page {page+1}</span><button type="button" className="secondary" disabled={loading||!hasMore} onClick={()=>setPage(p=>p+1)}>Next</button></nav>
  {hasLegacy&&<section className="customer-legacy-orders"><button type="button" className="secondary" aria-expanded={showLegacy} onClick={()=>setShowLegacy(v=>!v)}>{showLegacy?'Hide earlier order history':'View earlier order history'}</button>{showLegacy&&legacy}</section>}
 </>;
}
