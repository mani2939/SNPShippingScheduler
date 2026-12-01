"use client";
import { useState } from "react";
import { trackingURL } from "../../../lib/tracking";
import type { InventoryOrder } from "../../../lib/inventory-store";
export default function InventoryTracking({order,onSaved}:{order:InventoryOrder;onSaved:()=>void}){
 const [open,setOpen]=useState(false),[tracking,setTracking]=useState(order.royal_mail_tracking||""),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function save(event:React.FormEvent){
  event.preventDefault();setBusy(true);setError("");
  try{
   const r=await fetch(`/api/admin/inventory/${order.id}/tracking`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({account:order.account,version:order.version,tracking})});
   if(r.status===401){window.location.assign('/admin');return;}
   const data=await r.json();if(!r.ok)throw Error(data.error||"Could not save tracking.");
   setTracking(data.order.royal_mail_tracking);setOpen(false);onSaved();
  }catch(e){setError(e instanceof Error?e.message:"Could not save tracking.");}finally{setBusy(false);}
 }
 return <div className="inventory-tracking">
  {order.royal_mail_tracking&&<a href={trackingURL(order.royal_mail_tracking)} target="_blank" rel="noopener noreferrer">{order.royal_mail_tracking}</a>}
  {order.delivery_status!=='cancelled'&&<button type="button" className="secondary" disabled={busy} aria-expanded={open} onClick={()=>{setTracking(order.royal_mail_tracking||"");setError("");setOpen(!open);}}>{open?'Close tracking':order.royal_mail_tracking?'Update tracking':'Add tracking'}</button>}
  {open&&<form onSubmit={event=>void save(event)}><label htmlFor={`inventory-tracking-${order.id}`}>Royal Mail tracking</label><input id={`inventory-tracking-${order.id}`} value={tracking} onChange={e=>setTracking(e.target.value)} required maxLength={100} disabled={busy} placeholder="e.g. AB123456789GB"/><small>Saving marks this order Dispatched. Delivered orders stay Delivered.</small><button className="primary" disabled={busy}>{busy?'Saving…':'Save tracking'}</button></form>}
  {error&&<small role="alert">{error}</small>}
 </div>;
}
