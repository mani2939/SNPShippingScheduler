import { NextResponse } from "next/server";
import { isAdmin } from "../../../../../lib/security";
import { transaction } from "../../../../../lib/db";
import { inventoryDetail } from "../../../../../lib/inventory-store";
const headers = { "Cache-Control": "private, no-store" };
export async function GET(
  _request: Request,
  context: { params: Promise<{ orderId: string }> },
) {
  if (!(await isAdmin()))
    return NextResponse.json(
      { error: "Admin sign-in required." },
      { status: 401, headers },
    );
  try {
    const { orderId } = await context.params;
    const order = await transaction(async (db) => {
      await db.query(
        "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY",
      );
      return inventoryDetail(db, orderId);
    });
    return order
      ? NextResponse.json({ order }, { headers })
      : NextResponse.json(
          { error: "Order not found." },
          { status: 404, headers },
        );
  } catch {
    return NextResponse.json(
      { error: "Could not load this order." },
      { status: 503, headers },
    );
  }
}
