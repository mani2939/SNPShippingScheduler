import { NextRequest, NextResponse } from "next/server";
import { isAdmin, sameOrigin, smallJSON, clientKey } from "../../../../lib/security";
import { transaction, rateLimit } from "../../../../lib/db";
import { bookAdminDispatch } from "../../../../lib/admin-dispatch";
const headers = { "Cache-Control": "private, no-store" };
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid request origin." }, { status: 403, headers });
  if (!(await isAdmin())) return NextResponse.json({ error: "Admin sign-in required." }, { status: 401, headers });
  try {
    const input = await smallJSON(request);
    if (!(await rateLimit(clientKey(request, "admin-dispatch"), 120, 3600)))
      return NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429, headers });
    const booking = await transaction(db => bookAdminDispatch(db, input));
    return NextResponse.json({ booking }, { status: 201, headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const conflict = /^This dispatch/.test(message);
    const invalid = /^(Choose |Enter |Invalid |Request is too large)/.test(message);
    return NextResponse.json({ error: conflict || invalid ? message : "Could not book this dispatch. Please try again." }, { status: conflict ? 409 : invalid ? 400 : 503, headers });
  }
}
