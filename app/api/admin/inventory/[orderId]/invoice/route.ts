import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "../../../../../../lib/security";
import { transaction } from "../../../../../../lib/db";
import { inventoryAccount } from "../../../../../../lib/inventory-accounts";
import { inventoryDetail } from "../../../../../../lib/inventory-store";
import { inventoryInvoiceData, createInventoryInvoice, inventoryInvoiceFilename } from "../../../../../../lib/inventory-invoice";
const headers = { "Cache-Control": "private, no-store" };
export const runtime = "nodejs";
export async function GET(request: NextRequest, context: { params: Promise<{ orderId: string }> }) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Admin sign-in required." }, { status: 401, headers });
  try {
    const account=inventoryAccount(request.nextUrl.searchParams.get("account"));
    const { orderId }=await context.params;
    const data=await transaction(async db=>{
      await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const order=await inventoryDetail(db,orderId,account);
      if(!order)return null;
      const contact=order.customer_id ? (await db.query(`SELECT c.email,a.address FROM customers c LEFT JOIN customer_addresses a ON a.customer_id=c.id AND a.is_default WHERE c.id=$1`,[order.customer_id])).rows[0] : undefined;
      return inventoryInvoiceData(order,contact);
    });
    if(!data)return NextResponse.json({ error: "Order not found." },{ status:404,headers });
    const pdf=await createInventoryInvoice(data);
    return new NextResponse(Buffer.from(pdf),{headers:{...headers,"Content-Type":"application/pdf","Content-Disposition":`attachment; filename="${inventoryInvoiceFilename(account,data.number)}"`}});
  } catch(error) {
    const message=error instanceof Error?error.message:"";
    return NextResponse.json({ error:message.startsWith("Choose ")?message:"Could not generate this invoice. Please try again." },{ status:message.startsWith("Choose ")?400:503,headers });
  }
}
