import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GitHubClient, GitHubError } from '../src/github.js';

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

test('the token opens the issue in the repository', async () => {
  const fetchImpl = async (url, init) => {
    assert.equal(url, 'https://api.test/repos/hl7ch/ch-core/issues');
    assert.equal(init.method, 'POST');
    assert.equal(init.headers.authorization, 'Bearer pat');
    assert.deepEqual(JSON.parse(init.body), { title: 't', body: 'b', labels: ['feedback'] });
    return jsonResponse(201, { number: 3, html_url: 'https://github.com/hl7ch/ch-core/issues/3' });
  };
  const client = new GitHubClient({ apiUrl: 'https://api.test', token: 'pat' }, { fetchImpl });
  assert.deepEqual(await client.createIssue('hl7ch/ch-core', { title: 't', body: 'b', labels: ['feedback'] }),
    { number: 3, url: 'https://github.com/hl7ch/ch-core/issues/3' });
});

test('no labels are sent when there are none', async () => {
  const fetchImpl = async (url, init) => {
    assert.deepEqual(JSON.parse(init.body), { title: 't', body: 'b' });
    return jsonResponse(201, { number: 1, html_url: 'u' });
  };
  const client = new GitHubClient({ apiUrl: 'https://api.test', token: 'pat' }, { fetchImpl });
  assert.equal((await client.createIssue('a/b', { title: 't', body: 'b', labels: [] })).number, 1);
});

test('a GitHub error carries the status and message', async () => {
  const fetchImpl = async () => jsonResponse(410, { message: 'Issues are disabled for this repo' });
  const client = new GitHubClient({ apiUrl: 'https://api.test', token: 'pat' }, { fetchImpl });
  await assert.rejects(client.createIssue('a/b', { title: 't', body: 'b' }), (err) => {
    assert.ok(err instanceof GitHubError);
    assert.equal(err.status, 410);
    assert.match(err.message, /Issues are disabled/);
    return true;
  });
});
