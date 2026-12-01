import { NextRequest, NextResponse } from "next/server";
import { isAdmin, sameOrigin, smallJSON, clientKey } from "../../../../../../lib/security";
import { rateLimit, transaction } from "../../../../../../lib/db";
import { saveInventoryTracking } from "../../../../../../lib/inventory-tracking";
const headers={"Cache-Control":"private, no-store"};
export async function POST(request: NextRequest, context: {params:Promise<{orderId:string}>}){
 if(!sameOrigin(request))return NextResponse.json({error:"Invalid request origin."},{status:403,headers});
 if(!(await isAdmin()))return NextResponse.json({error:"Admin sign-in required."},{status:401,headers});
 try{
  const input=await smallJSON(request),{orderId}=await context.params;
  if(!(await rateLimit(clientKey(request,"inventory-tracking"),120,3600)))return NextResponse.json({error:"Too many changes. Try again later."},{status:429,headers});
  const order=await transaction(db=>saveInventoryTracking(db,orderId,input));
  return NextResponse.json({order},{headers});
 }catch(error){
  const message=error instanceof Error?error.message:"",safe=/^(Choose |Enter |This order changed|Order not found|Invalid request\.|Request is too large)/.test(message);
  return NextResponse.json({error:safe?message:"Could not save tracking. Please try again."},{status:message==='Order not found.'?404:message.startsWith('This order changed')?409:safe?400:503,headers});
 }
}
