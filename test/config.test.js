import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/config.js';

const quiet = { warn() {} };

test('the GitHub token is required unless it is a dry run', () => {
  assert.throws(() => loadConfig({}, quiet), /GITHUB_TOKEN/);
  assert.equal(loadConfig({ DRY_RUN: 'true' }, quiet).github.token, '');
  assert.equal(loadConfig({ GITHUB_TOKEN: ' pat ' }, quiet).github.token, 'pat');
});

test('the GitHub token can be read from a file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'feedback-config-'));
  try {
    const file = join(dir, 'token');
    writeFileSync(file, 'ghp_example\n');
    assert.equal(loadConfig({ GITHUB_TOKEN_FILE: file }, quiet).github.token, 'ghp_example');
    assert.equal(loadConfig({ GITHUB_TOKEN: 'env', GITHUB_TOKEN_FILE: file }, quiet).github.token, 'env');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
