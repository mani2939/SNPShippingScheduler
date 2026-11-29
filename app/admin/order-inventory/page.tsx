import { redirect } from "next/navigation";
import { isAdmin } from "../../../lib/security";
import OrderInventory from "./workspace";
export const dynamic = "force-dynamic";
export default async function OrderInventoryPage() {
  if (!(await isAdmin())) redirect("/admin?module=inventory");
  return <OrderInventory />;
}
