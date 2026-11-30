import { NextRequest, NextResponse } from "next/server";
import { isAdmin, sameOrigin, smallJSON, clientKey } from "../../../../lib/security";
import { pool, rateLimit } from "../../../../lib/db";
import { createAdminCustomer } from "../../../../lib/admin-customer-create";
const headers = { "Cache-Control": "private, no-store" };
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid request origin." }, { status: 403, headers });
  if (!(await isAdmin())) return NextResponse.json({ error: "Admin sign-in required." }, { status: 401, headers });
  try {
    if (!(await rateLimit(clientKey(request, "admin-customer-create"), 60, 3600)))
      return NextResponse.json({ error: "Too many customers created. Try again later." }, { status: 429, headers });
    const customer = await createAdminCustomer(pool(), await smallJSON(request));
    return NextResponse.json({ customer }, { status: 201, headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const duplicate = message.startsWith("A customer with this email");
    const invalid = /^(Enter |Invalid request\.|Request is too large\.)/.test(message) || error instanceof SyntaxError;
    return NextResponse.json({ error: duplicate || invalid ? message : "Could not create customer. Please try again." }, { status: duplicate ? 409 : invalid ? 400 : 503, headers });
  }
}
