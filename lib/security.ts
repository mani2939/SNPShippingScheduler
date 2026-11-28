import { pool } from "./db";
import { createAdminSession, validAdminSession, revokeAdminSession } from "./admin-session";
export { smallJSON } from "./request-input";
import { createHmac } from "node:crypto";
import { cookies } from "next/headers";
import { NextRequest } from "next/server";
import { adminConfigured } from "./credentials";
export { adminConfigured, credentialsMatch } from "./credentials";
function adminConfig() {
  return { username: process.env.ADMIN_USERNAME!, passwordHash: process.env.ADMIN_PASSWORD_HASH!, secret: process.env.SESSION_SECRET! };
}
export async function newSession() {
  if (!adminConfigured()) throw Error("Admin sign-in has not been configured.");
  return createAdminSession(pool(), adminConfig());
}
export async function isAdmin() {
  if (!adminConfigured()) return false;
  try {
    const token = (await cookies()).get("snp_admin")?.value;
    return token ? await validAdminSession(pool(), token, adminConfig()) : false;
  } catch { return false; }
}
export async function endAdminSession() {
  const token = (await cookies()).get("snp_admin")?.value;
  if (token) await revokeAdminSession(pool(), token);
}
export function sameOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  return (
    origin === request.nextUrl.origin ||
    (!!process.env.APP_URL && origin === new URL(process.env.APP_URL).origin)
  );
}
export function clientKey(request: NextRequest, category: string) {
  const ip = process.env.VERCEL
    ? request.headers.get("x-vercel-forwarded-for") || "unknown"
    : "local";
  return (
    category +
    ":" +
    createHmac("sha256", process.env.SESSION_SECRET || "local-preview")
      .update(ip)
      .digest("hex")
  );
}
