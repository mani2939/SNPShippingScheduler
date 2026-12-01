import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, rgb, pushGraphicsState, popGraphicsState, moveTo, appendBezierCurve, closePath, clip, endPath } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { inventoryAccounts, inventoryOrderNumber, type InventoryAccount } from "./inventory-accounts.ts";
import type { InventoryDetail } from "./inventory-store.ts";
import type { Address } from "./address-fields.ts";

// Explicit allow-list: purchase costs and profit never enter the document model.
export function inventoryInvoiceData(order: InventoryDetail, contact?: { email?: string; address?: Address | null }) {
  return {
    account: order.account, number: order.number, date: order.order_date,
    customerName: order.customer_name, email: contact?.email || "",
    address: contact?.address || null, payment: order.payment_status,
    cancelled: order.delivery_status === "cancelled", vatEnabled: order.vat_enabled,
    total: order.sales_pence, vat: order.vat_pence, shipping: order.shipping_pence,
    items: order.items.map(item => ({ description: item.description, quantity: item.quantity, price: item.selling_pence })),
  };
}
export type InventoryInvoiceData = ReturnType<typeof inventoryInvoiceData>;
export function inventoryInvoiceFilename(account: InventoryAccount, number: number) {
  return `Invoice-${account === "snp" ? "SNP" : "EL"}-${String(number).padStart(5,"0")}.pdf`;
}
let assets: Promise<[Buffer, Buffer]> | undefined;
function invoiceAssets() {
  return assets ??= Promise.all([
    readFile(path.join(process.cwd(),"assets/invoice/DejaVuSans.ttf")),
    readFile(path.join(process.cwd(),"assets/invoice/logo-source.png")),
  ]);
}
export async function createInventoryInvoice(data: InventoryInvoiceData) {
  const doc = await PDFDocument.create(); doc.registerFontkit(fontkit);
  const [fontBytes, logoBytes] = await invoiceAssets();
  const font = await doc.embedFont(fontBytes, { subset: true }), logo = await doc.embedPng(logoBytes);
  const W=595.28,H=841.89,M=44,R=W-M;
  const forest=rgb(35/255,59/255,43/255), cream=rgb(249/255,248/255,243/255), green=rgb(180/255,211/255,121/255), ink=rgb(.16,.20,.17), muted=rgb(.43,.47,.43), line=rgb(.87,.89,.85);
  const money=(p:number)=>`£${(p/100).toFixed(2)}`;
  const ref=inventoryOrderNumber(data.number,data.account), invoice=`INV-${data.account==="snp"?"SNP":"EL"}-${String(data.number).padStart(5,"0")}`;
  doc.setTitle(`Invoice ${invoice}`);doc.setAuthor(inventoryAccounts[data.account]);doc.setSubject(`Customer invoice for ${ref}`);
  let page=doc.addPage([W,H]), y=0;
  const text=(value:string,x:number,baseline:number,size=10,color=ink)=>page.drawText(value,{x,y:baseline,size,font,color});
  const right=(value:string,x:number,baseline:number,size=10,color=ink)=>text(value,x-font.widthOfTextAtSize(value,size),baseline,size,color);
  const wrap=(value:string,width:number,size:number)=>{
    const lines:string[]=[];let current="";
    for(let word of value.replace(/[\u0000-\u001f\u007f]/g," ").trim().split(/\s+/)) {
      const combined=current?`${current} ${word}`:word;
      if(font.widthOfTextAtSize(combined,size)<=width){current=combined;continue;}
      if(current){lines.push(current);current="";}
      // Keep normal words intact, and safely split an unbroken long SKU/URL.
      for(const char of word){
        if(current && font.widthOfTextAtSize(current+char,size)>width){lines.push(current);current="";}
        current+=char;
      }
    }
    if(current)lines.push(current);return lines.length?lines:[""];
  };
  const paragraph=(value:string,x:number,baseline:number,width:number,size=10,color=ink)=>{
    for(const row of wrap(value,width,size)){text(row,x,baseline,size,color);baseline-=size*1.5;} return baseline;
  };
  function drawLogo(cx:number,cy:number,r:number){
    // Crop the supplied screenshot directly inside the PDF. The logo pixels
    // are unchanged; the grey screenshot and green UI ring are clipped away.
    const k=.5522847498*r;
    page.pushOperators(pushGraphicsState(),moveTo(cx+r,cy),appendBezierCurve(cx+r,cy+k,cx+k,cy+r,cx,cy+r),appendBezierCurve(cx-k,cy+r,cx-r,cy+k,cx-r,cy),appendBezierCurve(cx-r,cy-k,cx-k,cy-r,cx,cy-r),appendBezierCurve(cx+k,cy-r,cx+r,cy-k,cx+r,cy),closePath(),clip(),endPath());
    const scale=r/102;
    page.drawImage(logo,{x:cx-169.5*scale,y:cy-(logo.height-160)*scale,width:logo.width*scale,height:logo.height*scale});
    page.pushOperators(popGraphicsState());
  }
  function tableHeader(){
    page.drawRectangle({x:M,y:y-28,width:R-M,height:28,color:forest});
    text("DESCRIPTION",M+12,y-18,8,cream);right("QTY",374,y-18,8,cream);right("SELLING PRICE",450,y-18,8,cream);right("TOTAL",R-12,y-18,8,cream);y-=28;
  }
  function continuation(withTable=true){
    page=doc.addPage([W,H]);page.drawRectangle({x:0,y:0,width:W,height:H,color:cream});page.drawRectangle({x:0,y:H-93,width:W,height:93,color:forest});drawLogo(M+25,H-45,25);
    text("INVOICE",M+66,H-43,20,cream);text(`${invoice} · continued`,M+66,H-63,9,green);y=H-116;if(withTable)tableHeader();
  }
  page.drawRectangle({x:0,y:0,width:W,height:H,color:cream});
  page.drawRectangle({x:0,y:H-163,width:W,height:163,color:forest});
  page.drawEllipse({x:W*.51,y:H-174,xScale:W*.67,yScale:31,color:cream});
  drawLogo(M+45,H-72,45);text("INVOICE",M+112,H-66,31,cream);
  text(inventoryAccounts[data.account],M+113,H-89,12,cream);text(invoice,M+113,H-111,10,green);
  right(data.cancelled?"CANCELLED":data.payment.toUpperCase(),R,H-43,9,green);
  let leftY=H-211,rightY=H-211;
  text("BILL TO",M,leftY,9,muted);leftY-=23;
  leftY=paragraph(data.customerName,M,leftY,260,13);
  if(data.email)leftY=paragraph(data.email,M,leftY-3,260,9,muted);
  if(data.address) for(const value of [data.address.line1,data.address.line2,[data.address.city,data.address.region].filter(Boolean).join(", "),data.address.postcode,data.address.country])
    if(value)leftY=paragraph(value,M,leftY,260,9,muted);
  text("FROM",345,rightY,9,muted);rightY-=23;
  rightY=paragraph(inventoryAccounts[data.account],345,rightY,R-345,12);
  text("snpdispatch.com",345,rightY-4,9,muted);rightY-=36;
  text("ORDER DATE",345,rightY,8,muted);rightY-=17;
  text(new Intl.DateTimeFormat("en-GB",{day:"numeric",month:"long",year:"numeric",timeZone:"UTC"}).format(new Date(data.date+"T12:00:00Z")),345,rightY,10);rightY-=20;
  text(ref,345,rightY,9,muted);
  y=Math.min(leftY,rightY)-30;tableHeader();
  const rows=[...data.items,{description:"Shipping",quantity:1,price:data.shipping}];
  for(const [index,item] of rows.entries()){
    const description=wrap(item.description,264,9.5),height=Math.max(35,description.length*14+18);
    if(y-height<80)continuation();
    page.drawRectangle({x:M,y:y-height,width:R-M,height,color:index%2===0?rgb(1,1,1):rgb(.95,.96,.93)});
    description.forEach((row,n)=>text(row,M+12,y-21-n*14,9.5));
    right(String(item.quantity),374,y-21,9.5);right(money(item.price),450,y-21,9.5);right(money(item.price*item.quantity),R-12,y-21,9.5);
    page.drawLine({start:{x:M,y:y-height},end:{x:R,y:y-height},thickness:.5,color:line});y-=height;
  }
  const summaryHeight=data.vatEnabled?155:125;
  if(y-summaryHeight<85)continuation(false);
  y-=24;
  if(data.vatEnabled){text("Subtotal excluding VAT",315,y,9,muted);right(money(data.total-data.vat),R-12,y,10);y-=22;
    text("VAT included (20%)",315,y,9,muted);right(money(data.vat),R-12,y,10);y-=20;}
  page.drawRectangle({x:304,y:y-38,width:R-304,height:38,color:forest});text("TOTAL",317,y-24,10,cream);right(money(data.total),R-12,y-25,17,cream);y-=67;
  text("Thank you for your order.",M,y,17,forest);y-=24;
  text(data.cancelled?"This order is cancelled. No payment is requested.":"All amounts are in GBP. Shipping is included in the total.",M,y,9,muted);
  const pages=doc.getPages();pages.forEach((p,index)=>{
    p.drawLine({start:{x:M,y:49},end:{x:R,y:49},color:line,thickness:.6});
    p.drawText(`${inventoryAccounts[data.account]} · snpdispatch.com`,{x:M,y:32,size:8,font,color:muted});
    const label=`${index+1} / ${pages.length}`;p.drawText(label,{x:R-font.widthOfTextAtSize(label,8),y:32,size:8,font,color:muted});
  });
  return doc.save();
}
