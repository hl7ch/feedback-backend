import assert from 'node:assert/strict';
import { createPublicKey, createVerify, generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { createAppJwt, GitHubClient } from '../src/github.js';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

test('the app JWT is signed with RS256', () => {
  const jwt = createAppJwt(12345, privateKey, 1_000_000);
  const [header, payload, signature] = jwt.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url')), { alg: 'RS256', typ: 'JWT' });
  assert.deepEqual(JSON.parse(Buffer.from(payload, 'base64url')), { iat: 999_940, exp: 1_000_540, iss: '12345' });
  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${header}.${payload}`);
  assert.ok(verifier.verify(createPublicKey(privateKey), signature, 'base64url'));
});

test('an app finds the installation, caches its token and opens the issue', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(`${init.method} ${url.replace('https://api.test', '')}`);
    if (url.endsWith('/repos/hl7ch/ch-core/installation')) return jsonResponse(200, { id: 7 });
    if (url.endsWith('/app/installations/7/access_tokens')) {
      assert.deepEqual(JSON.parse(init.body), { permissions: { issues: 'write' } });
      return jsonResponse(201, { token: 'inst-token', expires_at: new Date(Date.now() + 3600_000).toISOString() });
    }
    if (url.endsWith('/repos/hl7ch/ch-core/issues')) {
      assert.equal(init.headers.authorization, 'Bearer inst-token');
      return jsonResponse(201, { number: 42, html_url: 'https://github.com/hl7ch/ch-core/issues/42' });
    }
    return jsonResponse(404, { message: 'Not Found' });
  };
  const client = new GitHubClient({ apiUrl: 'https://api.test', appId: '1', privateKey, token: '' }, { fetchImpl });
  const issue = { title: 't', body: 'b', labels: [] };
  assert.deepEqual(await client.createIssue('hl7ch/ch-core', issue), { number: 42, url: 'https://github.com/hl7ch/ch-core/issues/42' });
  await client.createIssue('hl7ch/ch-core', issue);
  assert.deepEqual(calls, [
    'GET /repos/hl7ch/ch-core/installation',
    'POST /app/installations/7/access_tokens',
    'POST /repos/hl7ch/ch-core/issues',
    'POST /repos/hl7ch/ch-core/issues',
  ]);
});

test('a repository without the app installed is reported, or falls back to the token', async () => {
  const fetchImpl = async (url, init) => {
    if (url.endsWith('/installation')) return jsonResponse(404, { message: 'Not Found' });
    assert.equal(init.headers.authorization, 'Bearer fallback');
    return jsonResponse(201, { number: 1, html_url: 'u' });
  };
  const appOnly = new GitHubClient({ apiUrl: 'https://api.test', appId: '1', privateKey, token: '' }, { fetchImpl });
  await assert.rejects(appOnly.createIssue('a/b', { title: 't', body: 'b' }), /not installed on a\/b/);

  const withToken = new GitHubClient({ apiUrl: 'https://api.test', appId: '1', privateKey, token: 'fallback' }, { fetchImpl });
  assert.equal((await withToken.createIssue('a/b', { title: 't', body: 'b' })).number, 1);
});

test('a token alone opens issues directly', async () => {
  const fetchImpl = async (url, init) => {
    assert.equal(url, 'https://api.test/repos/a/b/issues');
    assert.equal(init.headers.authorization, 'Bearer pat');
    assert.deepEqual(JSON.parse(init.body), { title: 't', body: 'b', labels: ['feedback'] });
    return jsonResponse(201, { number: 3, html_url: 'u' });
  };
  const client = new GitHubClient({ apiUrl: 'https://api.test', appId: '', privateKey: '', token: 'pat' }, { fetchImpl });
  assert.equal((await client.createIssue('a/b', { title: 't', body: 'b', labels: ['feedback'] })).number, 3);
});
