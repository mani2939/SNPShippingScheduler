import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import type { CustomerDB } from "../lib/customer-store.ts";
import { createAdminSession, validAdminSession, revokeAdminSession } from "../lib/admin-session.ts";
import { smallJSON, maxJSONBytes } from "../lib/request-input.ts";
import { contentSecurityPolicy } from "../lib/security-headers.ts";

const config = {username:"admin",passwordHash:"stored-password-hash",secret:"secret-for-tests-".repeat(4)};

test("admin logout revokes copied tokens, sessions are hashed, and credential changes invalidate sessions", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(await readFile(new URL("../lib/schema.sql",import.meta.url),"utf8"));
    const db = {query:(sql:string,params?:unknown[])=>pg.query(sql,params)} as unknown as CustomerDB;
    const token = await createAdminSession(db,config);
    const other = await createAdminSession(db,config);
    assert.equal(await validAdminSession(db,token,config),true);
    const stored = (await pg.query("SELECT token_hash FROM admin_sessions")).rows as {token_hash:string}[];
    assert(stored.every(row=>/^[a-f0-9]{64}$/.test(row.token_hash) && row.token_hash!==token));
    assert.equal(await validAdminSession(db,token,{...config,passwordHash:"changed"}),false);
    assert.equal(await validAdminSession(db,token,{...config,username:"changed"}),false);
    assert.equal(await validAdminSession(db,token,{...config,secret:"changed"}),false);
    for (const malformed of [token+".extra",token+"g", "invalid", "x".repeat(1025)]) {
      assert.equal(await validAdminSession(db,malformed,config),false);
    }
    await revokeAdminSession(db,token);
    assert.equal(await validAdminSession(db,token,config),false);
    assert.equal(await validAdminSession(db,other,config),true);
    await db.query("UPDATE admin_sessions SET expires_at=now()-interval '1 second'");
    assert.equal(await validAdminSession(db,other,config),false);
  } finally {await pg.close();}
});

test("JSON input stops oversized streamed bodies and counts UTF-8 bytes", async () => {
  assert.deepEqual(await smallJSON(new Request("http://localhost",{method:"POST",body:'{"action":"save"}'})),{action:"save"});
  for (const body of ['null','[]','"text"','42','{invalid']) {
    await assert.rejects(smallJSON(new Request("http://localhost",{method:"POST",body})),/Invalid request/);
  }
  await assert.rejects(smallJSON(new Request("http://localhost",{method:"POST",body:JSON.stringify({text:"£".repeat(maxJSONBytes/2)})})),/Request is too large/);
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {controller.enqueue(new Uint8Array(maxJSONBytes+1));},
    cancel() {cancelled=true;},
  });
  const request = {headers:new Headers(),body:stream} as Request;
  await assert.rejects(smallJSON(request),/Request is too large/);
  assert.equal(cancelled,true);
  await assert.rejects(smallJSON(new Request("http://localhost",{method:"POST",body:'{}',headers:{"Content-Length":"4097"}})),/Request is too large/);
});

test("production CSP restricts scripts with nonces while allowing fonts, photos, AdSense and compression", () => {
  const policy = contentSecurityPolicy("random-test-nonce");
  assert.match(policy,/script-src 'self' 'nonce-random-test-nonce' 'strict-dynamic'/);
  assert(!policy.match(/script-src[^;]*'unsafe-inline'/));
  assert(!policy.includes("'unsafe-eval'"));
  assert.match(policy, /frame-src 'self' https:\/\/\*\.googlesyndication\.com/);
  assert.match(policy, /connect-src 'self' https:\/\/\*\.googlesyndication\.com/);
  for (const directive of ["object-src 'none'","base-uri 'none'","frame-ancestors 'none'","form-action 'self'","connect-src 'self'","'wasm-unsafe-eval'","worker-src 'self' blob:","https://fonts.gstatic.com"]) assert(policy.includes(directive));
});
