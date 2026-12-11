import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { Altcha, solveChallenge } from '../src/altcha.js';
import { createApp } from '../src/app.js';
import { buildGuides } from '../src/registry.js';

const ORIGIN = 'https://fhir.ch';
const guides = buildGuides([
  { identifier: 'ch.fhir.ig.ch-core', name: 'CH Core', links: { history: 'http://fhir.ch/ig/ch-core/history.html', source: 'https://github.com/hl7ch/ch-core' } },
  { identifier: 'ch.fhir.ig.mednet-interface', name: 'MedNet Interface IG', links: { history: 'https://doc.mednet.swiss/fhir/history.html' } },
]);

const created = [];
const silent = { info() {}, warn() {}, error() {} };
let server;
let base;

before(async () => {
  const config = {
    allowedOrigins: [ORIGIN],
    trustProxy: false,
    rateLimit: { max: 20, windowSeconds: 60 },
    github: { labels: [] },
    dryRun: false,
  };
  const github = {
    async createIssue(repository, issue) {
      if (issue.title === 'fail') throw new Error('boom');
      created.push({ repository, issue });
      return { number: created.length, url: `https://github.com/${repository}/issues/${created.length}` };
    },
  };
  const app = createApp({
    config,
    altcha: new Altcha({ hmacKey: 'k', maxNumber: 1000, expiresSeconds: 60 }),
    registry: { find: async (id) => guides.get(id) || null },
    github,
    log: silent,
  });
  server = createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

async function solved() {
  const res = await fetch(`${base}/challenge`, { headers: { origin: ORIGIN } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), ORIGIN);
  return solveChallenge(await res.json());
}

function post(body, origin = ORIGIN) {
  return fetch(`${base}/feedback`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify(body),
  });
}

const form = {
  ig: 'ch.fhir.ig.ch-core#6.0.0',
  page: 'index.html',
  title: 'A title',
  description: 'A description that is long enough.',
  name: 'Jane Doe',
};

test('health check answers', async () => {
  const res = await fetch(`${base}/health`);
  assert.deepEqual(await res.json(), { status: 'ok' });
});

test('preflight is answered for the allowed origin only', async () => {
  const ok = await fetch(`${base}/feedback`, { method: 'OPTIONS', headers: { origin: ORIGIN } });
  assert.equal(ok.status, 204);
  assert.match(ok.headers.get('access-control-allow-methods'), /POST/);
  const refused = await fetch(`${base}/feedback`, { method: 'OPTIONS', headers: { origin: 'https://evil.example' } });
  assert.equal(refused.status, 403);
});

test('a valid submission opens an issue in the IG repository', async () => {
  const res = await post({ ...form, altcha: await solved() });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.repository, 'hl7ch/ch-core');
  assert.match(body.issue.url, /^https:\/\/github\.com\/hl7ch\/ch-core\/issues\/\d+$/);
  const last = created.at(-1);
  assert.equal(last.repository, 'hl7ch/ch-core');
  assert.match(last.issue.body, /https:\/\/fhir\.ch\/ig\/ch-core\/6\.0\.0\/index\.html/);
});

test('the same captcha cannot be used twice', async () => {
  const altcha = await solved();
  assert.equal((await post({ ...form, altcha })).status, 201);
  const res = await post({ ...form, altcha });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).reason, 'captcha');
});

test('a submission without captcha is refused', async () => {
  assert.equal((await post(form)).status, 403);
});

test('invalid fields are reported without using up the captcha', async () => {
  const altcha = await solved();
  const res = await post({ ...form, title: '', altcha });
  assert.equal(res.status, 400);
  assert.deepEqual(Object.keys((await res.json()).fields), ['title']);
  assert.equal((await post({ ...form, altcha })).status, 201);
});

test('an IG that fhir.ch does not list is refused', async () => {
  const res = await post({ ...form, ig: 'ch.fhir.ig.nope', altcha: await solved() });
  assert.equal(res.status, 404);
});

test('an IG without a repository is refused', async () => {
  const res = await post({ ...form, ig: 'ch.fhir.ig.mednet-interface', altcha: await solved() });
  assert.equal(res.status, 422);
});

test('a GitHub failure is reported as a bad gateway', async () => {
  const res = await post({ ...form, title: 'fail', altcha: await solved() });
  assert.equal(res.status, 502);
  assert.equal((await res.json()).repository, 'hl7ch/ch-core');
});

test('other origins and content types are refused', async () => {
  assert.equal((await post(form, 'https://evil.example')).status, 403);
  const res = await fetch(`${base}/feedback`, { method: 'POST', headers: { 'content-type': 'text/plain', origin: ORIGIN }, body: '{}' });
  assert.equal(res.status, 415);
});
