import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Altcha, solveChallenge } from '../src/altcha.js';

const options = { hmacKey: 'test-key', maxNumber: 2000, expiresSeconds: 60 };

test('a solved challenge verifies once', () => {
  const altcha = new Altcha(options);
  const challenge = altcha.createChallenge();
  assert.equal(challenge.algorithm, 'SHA-256');
  assert.equal(challenge.maxnumber, 2000);
  const payload = solveChallenge(challenge);
  assert.deepEqual(altcha.verify(payload), { ok: true });
  assert.deepEqual(altcha.verify(payload), { ok: false, reason: 'replayed' });
});

test('a wrong number is refused', () => {
  const altcha = new Altcha(options);
  const challenge = altcha.createChallenge();
  const data = JSON.parse(Buffer.from(solveChallenge(challenge), 'base64').toString());
  data.number += 1;
  assert.equal(altcha.verify(Buffer.from(JSON.stringify(data)).toString('base64')).ok, false);
});

test('a challenge signed with another key is refused', () => {
  const other = new Altcha({ ...options, hmacKey: 'other' });
  const payload = solveChallenge(other.createChallenge());
  assert.deepEqual(new Altcha(options).verify(payload), { ok: false, reason: 'invalid' });
});

test('an expired challenge is refused', () => {
  let now = Date.now();
  const altcha = new Altcha(options, () => now);
  const payload = solveChallenge(altcha.createChallenge());
  now += 61_000;
  assert.deepEqual(altcha.verify(payload), { ok: false, reason: 'expired' });
});

test('garbage is refused', () => {
  const altcha = new Altcha(options);
  for (const payload of [undefined, '', 'not base64 !', Buffer.from('[]').toString('base64'), Buffer.from('{"number":"1"}').toString('base64')]) {
    assert.equal(altcha.verify(payload).ok, false);
  }
});
