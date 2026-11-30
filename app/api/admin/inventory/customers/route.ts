import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "../../../../../lib/security";
import { pool } from "../../../../../lib/db";
import { inventoryAccount } from "../../../../../lib/inventory-accounts";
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
    const result = await pool().query(
      `SELECT id,name,email FROM customers WHERE $2='snp' AND strpos(lower(name||' '||email),lower($1))>0
       UNION ALL SELECT NULL::uuid AS id,customer_name AS name,'' AS email FROM inventory_orders
       WHERE account=$2 AND customer_id IS NULL AND customer_name<>'Deleted customer' AND strpos(lower(customer_name),lower($1))>0
       GROUP BY customer_name ORDER BY name,id LIMIT 20`,
      [q, account],
    );
    return NextResponse.json({ customers: result.rows }, { headers });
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
