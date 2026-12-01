"use client";
import { useState } from "react";
import { Download } from "lucide-react";
import type { InventoryAccount } from "../../../lib/inventory-accounts";
export default function InvoiceButton({ id, account, disabled=false, compact=false }: { id: string; account: InventoryAccount; disabled?: boolean; compact?: boolean }) {
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  async function download(){
    setBusy(true);setError("");
    try {
      const response=await fetch(`/api/admin/inventory/${id}/invoice?account=${account}`,{cache:"no-store"});
      if(response.status===401){window.location.assign("/admin?module=inventory");return;}
      if(!response.ok){const data=await response.json();throw Error(data.error||"Could not download invoice.");}
      const blob=await response.blob(),url=URL.createObjectURL(blob),link=document.createElement("a");
      link.href=url;link.download=response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1]||"Invoice.pdf";
      document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),10000);
    }catch(e){setError(e instanceof Error?e.message:"Could not download invoice.");}finally{setBusy(false);}
  }
  return <span className="oi-invoice-control"><button className="oi-button secondary" type="button" aria-label="Download invoice" disabled={disabled||busy} onClick={()=>void download()}><Download size={15}/>{busy?"Preparing…":compact?"Invoice":"Download invoice"}</button>{error&&<small role="alert">{error}</small>}</span>;
}
