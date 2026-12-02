import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
const { scripts } = JSON.parse(await readFile(new URL('../package.json', import.meta.url)));
// Execute the configured release command with fake npm stages. No real build or
// migration runs: this proves a failed prerequisite cannot reach the database.
for (const failure of ['test:coverage', 'build', 'test:http', 'db:migrate', 'none']) {
  test(`release gate ${failure === 'none' ? 'runs all checks before migration' : 'stops on ' + failure}`, async () => {
    const dir = await mkdtemp(join(tmpdir(), 'snp-release-gate-'));
    try {
      const executable = join(dir, 'npm'), log = join(dir, 'stages');
      await writeFile(executable, `#!/bin/sh\nif [ "$2" = check ]; then exec /bin/sh -c "$GATE_CHECK"; fi\nprintf '%s\\n' "$2" >> "$GATE_LOG"\n[ "$2" != "$GATE_FAIL" ]\n`);
      await chmod(executable, 0o755);
      const result = spawnSync('/bin/sh', ['-c', scripts['vercel-build']], { env: { ...process.env, PATH: dir + ':' + process.env.PATH, GATE_CHECK: scripts.check, GATE_LOG: log, GATE_FAIL: failure }, timeout: 5000 });
      assert.ifError(result.error);
      const stages = ['test:coverage', 'build', 'test:http', 'db:migrate'];
      assert.deepEqual((await readFile(log, 'utf8')).trim().split('\n'), failure === 'none' ? stages : stages.slice(0, stages.indexOf(failure) + 1));
      assert.equal(result.status, failure === 'none' ? 0 : 1);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
}
