import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildGuides, Registry, repositoryFromSource } from '../src/registry.js';

// Entries as js/load-data.js on fhir.ch builds them (only the fields used here).
const igs = [
  { identifier: 'ch.fhir.ig.ch-core', name: 'CH Core', links: { history: 'http://fhir.ch/ig/ch-core/history.html', source: 'https://github.com/hl7ch/ch-core' } },
  { identifier: 'ch.fhir.ig.ch-core', name: 'CH Core', links: { history: 'http://fhir.ch/ig/ch-core/history.html', source: 'https://github.com/hl7ch/ch-core' } },
  { identifier: 'ch.fhir.ig.ch-elm', name: 'CH ELM', links: { history: 'http://fhir.ch/ig/ch-elm/history.html', source: 'https://github.com/ahdis/ch-elm/' } },
  { identifier: 'ch.fhir.ig.mednet-interface', name: 'MedNet Interface IG', links: { history: 'https://doc.mednet.swiss/fhir/history.html' } },
  { identifier: 'ch.fhir.ig.ch-term', name: 'CH Term', links: { source: 'https://gitlab.com/hl7ch/ch-term' } },
];

test('the repository is read from the GitHub source link', () => {
  assert.equal(repositoryFromSource('https://github.com/hl7ch/ch-core'), 'hl7ch/ch-core');
  assert.equal(repositoryFromSource('https://github.com/CARA-ch/ch-emed-epr.git'), 'CARA-ch/ch-emed-epr');
  assert.equal(repositoryFromSource('https://github.com/ahdis/ch-elm/wiki'), null);
  assert.equal(repositoryFromSource('https://gitlab.com/hl7ch/ch-term'), null);
  assert.equal(repositoryFromSource(undefined), null);
});

test('the catalog becomes one guide per IG', () => {
  const guides = buildGuides(igs);
  assert.equal(guides.size, 4);
  assert.deepEqual(guides.get('ch.fhir.ig.ch-core'), {
    id: 'ch.fhir.ig.ch-core', title: 'CH Core', canonical: 'http://fhir.ch/ig/ch-core', repository: 'hl7ch/ch-core',
  });
  assert.equal(guides.get('ch.fhir.ig.ch-elm').repository, 'ahdis/ch-elm');
  assert.equal(guides.get('ch.fhir.ig.mednet-interface').repository, null);
  assert.equal(guides.get('ch.fhir.ig.ch-term').repository, null);
  assert.equal(buildGuides(null).size, 0);
});

test('the IG list is cached and kept when a refresh fails', async () => {
  let now = 0;
  let calls = 0;
  let result = igs;
  const loadIgs = async () => {
    calls += 1;
    if (result instanceof Error) throw result;
    return result;
  };
  const registry = new Registry({ ttlSeconds: 60 }, { loadIgs, now: () => now, log: { warn() {} } });
  assert.equal((await registry.find('ch.fhir.ig.ch-core')).repository, 'hl7ch/ch-core');
  assert.equal(await registry.find('ch.fhir.ig.unknown'), null);
  assert.equal(calls, 1);

  now = 61_000;
  result = new Error('down');
  assert.equal((await registry.find('ch.fhir.ig.ch-core')).repository, 'hl7ch/ch-core');
  assert.equal(calls, 2);

  // An empty list is treated as a failure, not as "no IG takes feedback".
  now = 200_000;
  result = [];
  assert.equal((await registry.find('ch.fhir.ig.ch-core')).repository, 'hl7ch/ch-core');
});

test('a first load that fails is reported', async () => {
  const registry = new Registry({ ttlSeconds: 60 }, { loadIgs: async () => { throw new Error('down'); } });
  await assert.rejects(registry.find('ch.fhir.ig.ch-core'), /down/);
});
