// Non-destructive public checks: no sign-in attempts and no real customer writes.
// Usage: node scripts/security-check.mjs https://www.snpdispatch.com
import assert from "node:assert/strict";
const base = new URL(process.argv[2] || "http://127.0.0.1:3006").origin;
const uuid = "11111111-1111-4111-8111-111111111111";
const paths = ["/api/admin/inventory", "/api/admin/inventory/customers", `/api/admin/inventory/${uuid}`, "/api/admin", "/api/availability", "/api/customer/bookings", "/api/customer/orders",
  "/api/customer/addresses", "/api/customer/profile", `/api/admin/customers/${uuid}`,
  `/api/admin/customers/${uuid}/addresses`, `/api/orders/${uuid}/photos`,
  `/api/orders/${uuid}/photos/${uuid}`, "/api/cron/photo-retention"];
let checks = 0;
async function request(path, options = {}) {
  return fetch(base + path, { redirect: "manual", signal: AbortSignal.timeout(15000), ...options });
}
async function denied(path, options, status) {
  const response = await request(path,options);
  assert.equal(response.status,status,`${path}: expected ${status}, got ${response.status}`);
  assert.match(response.headers.get("cache-control") || "",/no-store/,`${path}: caching disabled`);
  await response.arrayBuffer();
  checks++;
}
for (const path of paths) await denied(path,{},401);
for (const path of ["/api/admin", "/api/availability", `/api/orders/${uuid}/photos`]) {
  await denied(path,{headers:{Cookie:"snp_admin=forged.invalid; snp_customer=invalid"}},401);
}
const mutationPaths = ["/api/admin/inventory", "/api/admin","/api/customer","/api/bookings","/api/urgent","/api/gdpr",
  "/api/customer/addresses","/api/customer/profile","/api/customer/cancellations",
  `/api/admin/customers/${uuid}`,`/api/admin/customers/${uuid}/addresses`,`/api/orders/${uuid}/photos`];
for (const path of mutationPaths) {
  await denied(path,{method:"POST",headers:{Origin:"https://untrusted.invalid","Content-Type":"application/json"},body:'{}'},403);
}
for (const path of mutationPaths.filter(p=>p!=="/api/customer")) {
  await denied(path,{method:"POST",headers:{Origin:base,"Content-Type":"application/json"},body:'{"action":"audit-noop"}'},401);
}
for (const body of ['null','[]','{invalid',JSON.stringify({text:"x".repeat(4096)})]) {
  await denied("/api/customer",{method:"POST",headers:{Origin:base,"Content-Type":"application/json"},body},400);
}
const nonceValues = [];
for (let i=0;i<2;i++) {
  const response=await request("/account");
  assert.equal(response.status,200);
  const policy=response.headers.get("content-security-policy") || "";
  const nonce=policy.match(/'nonce-([^']+)'/)?.[1];
  assert(nonce,"Per-request script nonce"); nonceValues.push(nonce);
  assert(policy.includes("frame-ancestors 'none'"));
  assert(policy.includes("form-action 'self'"));
  assert(!/script-src[^;]*'unsafe-inline'/.test(policy));
  assert.equal(response.headers.get("x-frame-options"),"DENY");
  assert.equal(response.headers.get("x-content-type-options"),"nosniff");
  assert(response.headers.get("permissions-policy"));
  assert.match(response.headers.get("strict-transport-security") || "",/max-age=/);
  const html=await response.text();
  const scripts=[...html.matchAll(/<script\b([^>]*)>/g)];
  assert(scripts.length>0);
  assert(scripts.every(([,attributes])=>attributes.includes(`nonce="${nonce}"`)),"All framework scripts carry the response nonce");
  checks++;
}
assert.notEqual(nonceValues[0],nonceValues[1],"Nonce is fresh per response");
console.log(`Passed ${checks} non-destructive HTTP security checks against ${base}.`);
