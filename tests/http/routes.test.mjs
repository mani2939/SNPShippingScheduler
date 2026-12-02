import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
const base = process.env.TEST_HTTP_ORIGIN;
if (!base || new URL(base).hostname !== '127.0.0.1') throw Error('Run npm run test:http against the isolated local production build.');
const id = '11111111-1111-4111-8111-111111111111';
async function routes(dir = new URL('../../app/api/', import.meta.url)) {
  const result = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const url = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir);
    if (entry.isDirectory()) result.push(...await routes(url));
    else if (entry.name === 'route.ts') {
      const source = await readFile(url, 'utf8');
      const path = '/api/' + url.pathname.split('/app/api/')[1].replace(/\/route.ts$/, '').replace(/\[[^\]]+\]/g, id);
      result.push({ path, source });
    }
  }
  return result;
}
const inventory = await routes();
async function request(path, options = {}) {
  return fetch(base + path, { redirect: 'manual', signal: AbortSignal.timeout(10000), ...options });
}
async function denied(path, options, status) {
  const r = await request(path, options);
  assert.equal(r.status, status, `${options.method || 'GET'} ${path}`);
  assert.match(r.headers.get('cache-control') || '', /no-store/, path);
  const body = await r.text();
  if (path.endsWith('/' + id) && path.includes('/photos/')) assert.equal(body, '', path);
  else assert.equal(typeof JSON.parse(body).error, 'string', path);
}
for (const route of inventory) {
  if (/export async function GET\(/.test(route.source) && route.path !== '/api/customer') {
    test(`GET ${route.path} denies anonymous and forged sessions`, async () => {
      await denied(route.path, {}, 401);
      await denied(route.path, { headers: { Cookie: 'snp_admin=forged.invalid; snp_customer=invalid' } }, 401);
    });
  }
  for (const method of ['POST', 'PATCH', 'DELETE', 'PUT']) {
    if (!new RegExp(`export async function ${method}\\(`).test(route.source)) continue;
    test(`${method} ${route.path} rejects cross-site and missing origins`, async () => {
      for (const origin of ['https://untrusted.invalid', null]) {
        const headers = { 'Content-Type': 'application/json' };
        if (origin) headers.Origin = origin;
        await denied(route.path, { method, headers, body: '{}' }, 403);
      }
    });
    if (route.path !== '/api/customer') test(`${method} ${route.path} requires a signed-in account`, async () => {
      await denied(route.path, { method, headers: { Origin: base, 'Content-Type': 'application/json' }, body: '{"action":"verify"}' }, 401);
    });
  }
}
test('customer session endpoint returns no account without a valid session', async () => {
  const r = await request('/api/customer'); assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { customer: null }); assert.match(r.headers.get('cache-control'), /no-store/);
});
test('customer account endpoint rejects malformed and oversized bodies before service access', async () => {
  for (const body of ['null', '[]', '{invalid', JSON.stringify({ text: 'x'.repeat(4096) })]) await denied('/api/customer', { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body }, 400);
});
test('logout clears the customer cookie securely without a session', async () => {
  const r = await request('/api/customer', { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' }, body: '{"action":"logout"}' });
  assert.equal(r.status, 200); assert.deepEqual(await r.json(), { ok: true });
  const cookie = r.headers.get('set-cookie');
  for (const part of ['snp_customer=', 'Max-Age=0', 'HttpOnly', 'Secure', 'SameSite=lax']) assert(cookie.toLowerCase().includes(part.toLowerCase()), part);
});
test('admin-only workspaces redirect to the appropriate login module', async () => {
  for (const [path, module] of [['/admin/accounting', 'accounting'], ['/admin/order-inventory', 'inventory']]) {
    const r = await request(path); assert.equal(r.status, 307); assert.equal(r.headers.get('location'), `/admin?module=${module}`);
  }
});
test('booking page requires customer sign-in', async () => {
  const r = await request('/'); assert.equal(r.status, 307); assert.equal(r.headers.get('location'), '/account');
});
test('public pages render and use fresh CSP nonces on every response', async () => {
  const nonces = [];
  for (const path of ['/account', '/admin', '/cookies', '/account']) {
    const r = await request(path); assert.equal(r.status, 200, path);
    assert.equal(r.headers.get('x-frame-options'), 'DENY'); assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    const csp = r.headers.get('content-security-policy') || '';
    const nonce = csp.match(/'nonce-([^']+)'/)?.[1]; assert(nonce, path); nonces.push(nonce);
    assert(csp.includes("frame-ancestors 'none'")); assert(!/script-src[^;]*'unsafe-inline'/.test(csp));
    const html = await r.text(); const scripts = [...html.matchAll(/<script\b([^>]*)>/g)];
    assert(scripts.length > 0); assert(scripts.every(([, attributes]) => attributes.includes(`nonce="${nonce}"`)), path);
  }
  assert.equal(new Set(nonces).size, nonces.length);
});
