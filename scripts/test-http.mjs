// Exercise the real production build without production data or sending services.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { scryptSync } from 'node:crypto';
const listener = createServer();
await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
const port = listener.address().port;
await new Promise(resolve => listener.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const env = { ...process.env, NODE_ENV: 'production', APP_URL: origin,
  SNP_DATABASE_URL: 'postgresql://test:test@127.0.0.1:1/never_connect', DATABASE_URL: '', POSTGRES_URL: '',
  ADMIN_USERNAME: 'http-test-admin', ADMIN_PASSWORD_HASH: 'test-salt:' + scryptSync('http-test-password', 'test-salt', 64).toString('hex'),
  SESSION_SECRET: 'isolated-http-test-session-secret-'.repeat(2), CRON_SECRET: 'isolated-http-test-cron',
  RESEND_API_KEY: '', EMAIL_FROM: '', TWILIO_ACCOUNT_SID: '', TWILIO_AUTH_TOKEN: '',
  BLOB_READ_WRITE_TOKEN: '', VERCEL: '', NEXT_TELEMETRY_DISABLED: '1' };
let output = '';
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(port)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
server.stdout.on('data', chunk => { output = (output + chunk).slice(-12000); });
server.stderr.on('data', chunk => { output = (output + chunk).slice(-12000); });
const closed = once(server, 'close');
try {
  let ready = false;
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline && server.exitCode === null) {
    try { const r = await fetch(origin + '/api/customer', { signal: AbortSignal.timeout(1000) }); await r.arrayBuffer(); if (r.status === 200) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  if (!ready) throw Error('Production test server did not start.\n' + output);
  const tests = spawn(process.execPath, ['--test', 'tests/http/*.test.mjs'], { env: { ...env, TEST_HTTP_ORIGIN: origin }, stdio: 'inherit' });
  const [code] = await once(tests, 'close');
  if (code !== 0) process.exitCode = 1;
} catch (error) { console.error(error); process.exitCode = 1; }
finally {
  server.kill('SIGTERM');
  const timer = setTimeout(() => server.kill('SIGKILL'), 5000);
  await closed;
  clearTimeout(timer);
}
