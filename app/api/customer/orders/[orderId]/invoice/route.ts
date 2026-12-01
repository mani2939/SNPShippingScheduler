import { NextResponse } from "next/server";
import { getCustomer } from "../../../../../../lib/customer-auth";
import { transaction } from "../../../../../../lib/db";
import { customerInventoryInvoice } from "../../../../../../lib/customer-inventory-orders";
import { createInventoryInvoice,inventoryInvoiceFilename } from "../../../../../../lib/inventory-invoice";
export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={"Cache-Control":"private, no-store"};
export async function GET(_request:Request,context:{params:Promise<{orderId:string}>}){
 try{
  const customer=await getCustomer();
  if(!customer)return NextResponse.json({error:"Please sign in."},{status:401,headers});
  const {orderId}=await context.params;
  const invoice=await transaction(async db=>{await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');return customerInventoryInvoice(db,customer.id,orderId);});
  if(!invoice)return NextResponse.json({error:"Order not found."},{status:404,headers});
  const pdf=await createInventoryInvoice(invoice);
  return new NextResponse(Buffer.from(pdf),{headers:{...headers,'Content-Type':'application/pdf','Content-Disposition':`attachment; filename="${inventoryInvoiceFilename(invoice.account,invoice.number)}"`}});
 }catch{return NextResponse.json({error:"Could not download your invoice. Please try again."},{status:503,headers});}
}
