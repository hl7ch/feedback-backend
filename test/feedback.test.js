import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildIssue, neutralizeMentions, pageUrl, parseIg, validateSubmission } from '../src/feedback.js';

const guide = { id: 'ch.fhir.ig.ch-core', title: 'CH Core (R4)', canonical: 'http://fhir.ch/ig/ch-core', repository: 'hl7ch/ch-core' };

const valid = {
  ig: 'ch.fhir.ig.ch-core#6.0.0',
  page: 'StructureDefinition-ch-core-patient.html',
  title: 'Patient gender extension',
  description: 'The extension should allow more values.',
  name: 'Jane Doe',
  organization: 'Example AG',
};

test('parseIg accepts the package id with or without a version, and the short id', () => {
  assert.deepEqual(parseIg('ch.fhir.ig.ch-core#6.0.0'), { packageId: 'ch.fhir.ig.ch-core', version: '6.0.0' });
  assert.deepEqual(parseIg('ch.fhir.ig.ch-core|6.0.0'), { packageId: 'ch.fhir.ig.ch-core', version: '6.0.0' });
  assert.deepEqual(parseIg('ch.fhir.ig.ch-core'), { packageId: 'ch.fhir.ig.ch-core', version: '' });
  assert.deepEqual(parseIg('ch-core', '7.0.0-ballot'), { packageId: 'ch.fhir.ig.ch-core', version: '7.0.0-ballot' });
});

test('a complete submission is valid', () => {
  const { value, errors } = validateSubmission(valid);
  assert.equal(errors, undefined);
  assert.equal(value.packageId, 'ch.fhir.ig.ch-core');
  assert.equal(value.version, '6.0.0');
});

test('optional fields can be left out', () => {
  const { errors } = validateSubmission({ ...valid, page: '', organization: '' });
  assert.equal(errors, undefined);
});

test('a leading slash in the page is dropped', () => {
  assert.equal(validateSubmission({ ...valid, page: '/StructureDefinition-ch-core-patient.html' }).value.page,
    'StructureDefinition-ch-core-patient.html');
  assert.equal(validateSubmission({ ...valid, page: '/' }).value.page, '');
});

test('missing and wrong fields are reported', () => {
  const { errors } = validateSubmission({ ig: 'x y', title: '', description: 'short', name: 'J' });
  assert.deepEqual(Object.keys(errors).sort(), ['description', 'ig', 'name', 'title']);
});

test('the honeypot field rejects the submission', () => {
  assert.ok(validateSubmission({ ...valid, website: 'http://spam' }).errors.form);
});

test('a non-object body is rejected', () => {
  assert.ok(validateSubmission(null).errors.form);
  assert.ok(validateSubmission([1]).errors.form);
});

test('mentions are neutralized, email addresses are not', () => {
  assert.equal(neutralizeMentions('ping @octocat'), 'ping @​octocat');
  assert.equal(neutralizeMentions('@hl7ch/team'), '@​hl7ch/team');
  assert.equal(neutralizeMentions('jane@example.org'), 'jane@example.org');
});

test('page links point to the right version on fhir.ch', () => {
  assert.equal(pageUrl(guide, '6.0.0', 'index.html'), 'https://fhir.ch/ig/ch-core/6.0.0/index.html');
  assert.equal(pageUrl(guide, '', 'index.html#intro'), 'https://fhir.ch/ig/ch-core/index.html#intro');
  assert.equal(pageUrl(guide, '6.0.0', 'https://fhir.ch/ig/ch-core/6.0.0/a.html'), 'https://fhir.ch/ig/ch-core/6.0.0/a.html');
  assert.equal(pageUrl(guide, '6.0.0', '../../evil'), null);
  assert.equal(pageUrl(guide, '6.0.0', 'javascript:alert(1)'), null);
  assert.equal(pageUrl(guide, '6.0.0', 'https://evil.example/x'), null);
});

test('the issue carries the feedback and its context', () => {
  const { value } = validateSubmission({ ...valid, description: 'See @someone, [link](x)', email: 'jane@example.org' });
  const issue = buildIssue(guide, value, ['feedback']);
  assert.equal(issue.title, 'Patient gender extension');
  assert.deepEqual(issue.labels, ['feedback']);
  assert.match(issue.body, /^See @​someone, \[link\]\(x\)/);
  assert.match(issue.body, /CH Core \\\(R4\\\) · `ch\.fhir\.ig\.ch-core` · version 6\.0\.0/);
  assert.match(issue.body, /\[StructureDefinition-ch-core-patient\.html\]\(https:\/\/fhir\.ch\/ig\/ch-core\/6\.0\.0\/StructureDefinition-ch-core-patient\.html\)/);
  assert.match(issue.body, /\*\*Submitted by:\*\* Jane Doe \(Example AG\)/);
  // The form has no email field; an email sent anyway is not published.
  assert.doesNotMatch(issue.body, /jane@example\.org/);
});

test('markup in the name is escaped', () => {
  const { value } = validateSubmission({ ...valid, name: '<img src=x> [a](b) @team', organization: '' });
  const issue = buildIssue(guide, value);
  assert.match(issue.body, /\*\*Submitted by:\*\* \\<img src=x\\> \\\[a\\\]\\\(b\\\) @​team\n/);
});
