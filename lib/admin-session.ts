import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { CustomerDB } from "./customer-store.ts";

type Config = { username: string; passwordHash: string; secret: string };
const duration = 8 * 60 * 60 * 1000;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const signature = (payload: string, config: Config) => createHmac("sha256", config.secret).update(payload).digest("hex");

export async function createAdminSession(db: CustomerDB, config: Config) {
  const expires = Date.now() + duration;
  const payload = Buffer.from(JSON.stringify({ username: config.username, exp: expires,
    credential: digest(config.passwordHash), nonce: randomBytes(32).toString("hex") })).toString("base64url");
  const token = `${payload}.${signature(payload, config)}`;
  await db.query("DELETE FROM admin_sessions WHERE expires_at <= now()");
  await db.query("INSERT INTO admin_sessions(token_hash,expires_at) VALUES($1,$2)", [digest(token), new Date(expires)]);
  return token;
}

export async function validAdminSession(db: CustomerDB, token: string, config: Config) {
  if (token.length > 1024 || !/^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/.test(token)) return false;
  const [payload, sig] = token.split(".");
  if (!timingSafeEqual(Buffer.from(signature(payload, config), "hex"), Buffer.from(sig, "hex"))) return false;
  try {
    const session = JSON.parse(Buffer.from(payload,"base64url").toString("utf8"));
    if (session.username !== config.username || session.credential !== digest(config.passwordHash)
      || typeof session.exp !== "number" || session.exp <= Date.now()) return false;
  } catch { return false; }
  const result = await db.query("SELECT 1 FROM admin_sessions WHERE token_hash=$1 AND expires_at>now()", [digest(token)]);
  return result.rows.length > 0;
}

export async function revokeAdminSession(db: CustomerDB, token: string) {
  if (token.length <= 1024) await db.query("DELETE FROM admin_sessions WHERE token_hash=$1", [digest(token)]);
}
