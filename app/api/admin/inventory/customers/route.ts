import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "../../../../../lib/security";
import { pool } from "../../../../../lib/db";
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
    const result = await pool().query(
      "SELECT id,name,email FROM customers WHERE strpos(lower(name||' '||email),lower($1))>0 ORDER BY name,id LIMIT 20",
      [q],
    );
    return NextResponse.json({ customers: result.rows }, { headers });
  } catch {
    return NextResponse.json(
      { error: "Could not search customers." },
      { status: 503, headers },
    );
  }
}
