import { NextRequest, NextResponse } from "next/server";
import { isAdmin, sameOrigin, smallJSON } from "../../../../lib/security";
import { pool, transaction, rateLimit } from "../../../../lib/db";
import {
  inventoryData,
  inventoryFilters,
  saveInventoryOrder,
} from "../../../../lib/inventory-store";
import { inventoryAccount } from "../../../../lib/inventory-accounts";
const headers = { "Cache-Control": "private, no-store" };
export async function GET(request: NextRequest) {
  if (!(await isAdmin()))
    return NextResponse.json(
      { error: "Admin sign-in required." },
      { status: 401, headers },
    );
  try {
    return NextResponse.json(
      await transaction(async (db) => {
        await db.query(
          "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
        );
        return inventoryData(
          db,
          inventoryFilters(request.nextUrl.searchParams),
        );
      }),
      { headers },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const safe = message.startsWith("Choose ");
    return NextResponse.json(
      {
        error: safe
          ? message
          : "Could not load order inventory. Please try again.",
      },
      { status: safe ? 400 : 503, headers },
    );
  }
}
export async function POST(request: NextRequest) {
  if (!sameOrigin(request))
    return NextResponse.json(
      { error: "Invalid request origin." },
      { status: 403, headers },
    );
  if (!(await isAdmin()))
    return NextResponse.json(
      { error: "Admin sign-in required." },
      { status: 401, headers },
    );
  try {
    const input = await smallJSON(request, 128 * 1024);
    const account = inventoryAccount(input.account);
    if (!(await rateLimit(`inventory-writes:${account}`, 120, 3600)))
      return NextResponse.json(
        { error: "Too many changes. Please try again later." },
        { status: 429, headers },
      );
    const order = await transaction((db) => saveInventoryOrder(db, input));
    return NextResponse.json({ order }, { headers });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const safe =
      /^(Enter |Choose |Order not found|This order changed|This order request changed|Invalid request\.|Request is too large)/.test(
        message,
      );
    return NextResponse.json(
      {
        error: safe ? message : "Could not save this order. Please try again.",
      },
      {
        status:
          message.startsWith("This order changed") ||
          message.startsWith("This order request changed")
            ? 409
            : message === "Order not found."
              ? 404
              : safe
                ? 400
                : 503,
        headers,
      },
    );
  }
}
