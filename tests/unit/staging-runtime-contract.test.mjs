import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const source = (path) => readFile(new URL('../../' + path, import.meta.url), 'utf8');
const accountId = '0'.repeat(32);
const stagingDatabase = {
  binding: 'DB',
  database_name: 'nawasena-staging-db',
  database_id: 'd90c1777-629d-45c3-bbad-fa540a74b3cf',
  migrations_dir: 'db/d1/migrations'
};

async function generateTarget(t, mutate = () => {}) {
  const cwd = await mkdtemp(join(tmpdir(), 'nawasena-staging-contract-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const config = JSON.parse(await source('wrangler.jsonc'));
  mutate(config);
  await writeFile(join(cwd, 'wrangler.jsonc'), JSON.stringify(config));
  const workflow = await source('.github/workflows/ci.yml');
  const generator = workflow.match(/node --input-type=module <<'JS'\n([\s\S]*?)\n\s+JS(?:\n|$)/);
  assert.ok(generator, 'staging config generator must exist');
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', generator[1]], {
    cwd,
    env: { ...process.env, STAGING_ACCOUNT_ID: accountId },
    encoding: 'utf8'
  });
  assert.ifError(result.error);
  return { result, path: join(cwd, 'wrangler.staging.generated.jsonc') };
}

test('Workers rendering avoids Cache Components and dependent partial prefetching', async () => {
  const config = await source('next.config.ts');
  assert.match(config, /^\s*cacheComponents:\s*false,/m);
  assert.match(config, /^\s*partialPrefetching:\s*false,/m);
});

test('staging generator preserves bindings and emits explicit valid deployment settings', async (t) => {
  const { result, path } = await generateTarget(t);
  assert.equal(result.status, 0, result.stderr);
  const target = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(target.name, 'nawasena-staging');
  assert.equal(target.account_id, accountId);
  assert.equal(target.keep_vars, true);
  assert.equal(target.workers_dev, true);
  assert.equal(target.preview_urls, false);
  assert.equal(target.main, '.open-next/worker.js');
  assert.deepEqual(target.assets, { directory: '.open-next/assets', binding: 'ASSETS' });
  assert.deepEqual(target.d1_databases, [stagingDatabase]);
  assert.deepEqual(target.env, {
    staging: { name: 'nawasena-staging', account_id: accountId, d1_databases: [stagingDatabase] }
  });
});

test('staging generator rejects a database outside the approved staging target', async (t) => {
  const { result, path } = await generateTarget(t, (config) => {
    config.env.staging.d1_databases[0].database_id = '11111111-1111-1111-1111-111111111111';
  });
  assert.notEqual(result.status, 0, 'unexpected staging database must be rejected');
  assert.match(result.stderr, /AssertionError/);
  await assert.rejects(readFile(path), { code: 'ENOENT' });
});
