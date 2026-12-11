import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runLoadData } from '../src/load-data.js';

const SITE = 'https://fhir.ch';

/** Serves the given files of the site; anything else is a 404. */
function site(files) {
  const requested = [];
  const fetchText = async (url) => {
    requested.push(url);
    if (Object.hasOwn(files, url)) return files[url];
    const err = new Error(`GET ${url} returned 404`);
    err.status = 404;
    throw err;
  };
  return { fetchText, requested };
}

test('runs load-data.js and returns its list, fetching files relative to the site', async () => {
  const { fetchText, requested } = site({
    [`${SITE}/js/load-data.js`]: `(function () {
      window.FHIR_CH_IGS_READY = fetch('./package-registry.json', { cache: 'no-cache' })
        .then(function (r) { return r.text(); })
        .then(function (t) { return JSON.parse(t).packages.map(function (p) {
          return { identifier: p['package-id'], links: { source: 'https://github.com/hl7ch/x' } };
        }); });
    })();`,
    [`${SITE}/package-registry.json`]: JSON.stringify({ packages: [{ 'package-id': 'ch.fhir.ig.ch-core' }] }),
  });
  const igs = await runLoadData({ siteUrl: SITE, fetchText });
  assert.deepEqual(igs, [{ identifier: 'ch.fhir.ig.ch-core', links: { source: 'https://github.com/hl7ch/x' } }]);
  assert.deepEqual(requested, [`${SITE}/js/load-data.js`, `${SITE}/package-registry.json`]);
});

test('the script sees no secrets, no files and no other site', async () => {
  process.env.FEEDBACK_TEST_SECRET = 'secret';
  try {
    const { fetchText, requested } = site({
      [`${SITE}/js/load-data.js`]: `(function () {
        var file;
        try { require('node:fs').readFileSync(${JSON.stringify(import.meta.filename)}); file = 'read'; }
        catch (e) { file = e.code; }
        window.FHIR_CH_IGS_READY = fetch('https://example.org/x').then(function (r) {
          return [{ secret: process.env.FEEDBACK_TEST_SECRET || null, file: file, otherSite: r.status }];
        });
      })();`,
    });
    const [result] = await runLoadData({ siteUrl: SITE, fetchText });
    assert.deepEqual(result, { secret: null, file: 'ERR_ACCESS_DENIED', otherSite: 403 });
    assert.deepEqual(requested, [`${SITE}/js/load-data.js`]);
  } finally {
    delete process.env.FEEDBACK_TEST_SECRET;
  }
});

test('failures of the script are reported', async () => {
  const run = (source, timeoutMs) => runLoadData({ siteUrl: SITE, timeoutMs, fetchText: site({ [`${SITE}/js/load-data.js`]: source }).fetchText });
  await assert.rejects(run(`window.FHIR_CH_IGS_READY = Promise.reject(new Error('IGs failed'));`), /IGs failed/);
  await assert.rejects(run(`window.FHIR_CH_IGS = [];`), /did not set window\.FHIR_CH_IGS_READY/);
  await assert.rejects(run(`this is not javascript`), /stopped/);
  await assert.rejects(run(`window.FHIR_CH_IGS_READY = new Promise(function () {});`, 1000), /did not finish/);
  await assert.rejects(runLoadData({ siteUrl: SITE, fetchText: site({}).fetchText }), /404/);
});
