import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "../../../../../lib/security";
import { pool } from "../../../../../lib/db";
import { inventoryAccount } from "../../../../../lib/inventory-accounts";
import { searchInventoryCustomers } from "../../../../../lib/admin-customer-create";
const headers = { "Cache-Control": "private, no-store" };
export async function GET(request: NextRequest) {
  if (!(await isAdmin()))
    return NextResponse.json(
      { error: "Admin sign-in required." },
      { status: 401, headers },
    );
  const q = (request.nextUrl.searchParams.get("q") || "").trim();
  if (q.length > 100)
    return NextResponse.json(
      { error: "Enter a shorter customer search." },
      { status: 400, headers },
    );
  try {
    const account = inventoryAccount(
      request.nextUrl.searchParams.get("account"),
    );
    const customers = await searchInventoryCustomers(pool(), q, account);
    return NextResponse.json({ customers }, { headers });
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Choose "))
      return NextResponse.json(
        { error: error.message },
        { status: 400, headers },
      );
    return NextResponse.json(
      { error: "Could not search customers." },
      { status: 503, headers },
    );
  }
}
