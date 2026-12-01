import test from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { createInventoryInvoice, inventoryInvoiceData, inventoryInvoiceFilename } from "../lib/inventory-invoice.ts";
import { inventoryTotals, automaticInventoryVAT, inventoryShippingPence } from "../lib/inventory-calculations.ts";
import type { InventoryDetail } from "../lib/inventory-store.ts";
const detail = {
  account:"snp",number:42,order_date:"2026-12-01",customer_name:"Zoë Customer",payment_status:"paid",delivery_status:"unfulfilled",vat_enabled:true,
  sales_pence:12400,vat_pence:2067,shipping_pence:400,cogs_pence:987654,profit_pence:-1,
  items:[{description:"Premium AD necklace",quantity:2,selling_pence:6000,cost_pence:493827,vat_pence:2000}],
} as InventoryDetail;
test("invoices use an explicit customer-facing field list, never costs or profit",async()=>{
 const data=inventoryInvoiceData(detail);
 assert(!JSON.stringify(data).includes("cost"));assert(!JSON.stringify(data).includes("profit"));assert(!JSON.stringify(data).includes("987654"));
 assert.deepEqual(data.items,[{description:"Premium AD necklace",quantity:2,price:6000}]);
 const bytes=await createInventoryInvoice(data),pdf=await PDFDocument.load(bytes);
 assert.equal(pdf.getPageCount(),1);assert.equal(pdf.getTitle(),"Invoice INV-SNP-00042");
 assert.equal(inventoryInvoiceFilename("elina",42),"Invoice-EL-00042.pdf");
});
test("long invoices include every item across multiple pages",async()=>{
 const data=inventoryInvoiceData({...detail,account:"elina",items:Array.from({length:100},(_,i)=>({...detail.items[0],description:`Item ${i+1} `+"Long detailed product description ".repeat(12)}))});
 const bytes=await createInventoryInvoice(data),pdf=await PDFDocument.load(bytes);
 assert(pdf.getPageCount()>5);assert.equal(pdf.getAuthor(),"Elina Luxe Ltd.");
});
test("shipping increases sales, includes optional automatic VAT and never increases unit count or COGS",()=>{
 const item=detail.items[0];
 const withVat=inventoryTotals([item],inventoryShippingPence,true),withoutVat=inventoryTotals([{...item,vat_pence:0}],inventoryShippingPence,false);
 assert.equal(withVat.sales_pence,12400);assert.equal(withVat.vat_pence,2067);assert.equal(withVat.item_count,2);assert.equal(withVat.cogs_pence,item.cost_pence*2);
 assert.equal(withoutVat.sales_pence,12400);assert.equal(withoutVat.vat_pence,0);
 assert.equal(automaticInventoryVAT(400,1,true),67);
});
