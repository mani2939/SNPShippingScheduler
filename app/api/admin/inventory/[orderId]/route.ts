import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "../../../../../lib/security";
import { transaction } from "../../../../../lib/db";
import { inventoryAccount } from "../../../../../lib/inventory-accounts";
import { inventoryDetail } from "../../../../../lib/inventory-store";
const headers = { "Cache-Control": "private, no-store" };
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ orderId: string }> },
) {
  if (!(await isAdmin()))
    return NextResponse.json(
      { error: "Admin sign-in required." },
      { status: 401, headers },
    );
  try {
    const account = inventoryAccount(
      request.nextUrl.searchParams.get("account"),
    );
    const { orderId } = await context.params;
    const order = await transaction(async (db) => {
      await db.query(
        "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
      );
      return inventoryDetail(db, orderId, account);
    });
    return order
      ? NextResponse.json({ order }, { headers })
      : NextResponse.json(
          { error: "Order not found." },
          { status: 404, headers },
        );
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Choose "))
      return NextResponse.json(
        { error: error.message },
        { status: 400, headers },
      );
    return NextResponse.json(
      { error: "Could not load this order." },
      { status: 503, headers },
    );
  }
}
