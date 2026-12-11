// ALTCHA-compatible proof-of-work (https://altcha.org/docs/server-integration).
//
// A challenge is the SHA-256 of `salt + secretNumber`. The client brute-forces the number between
// 0 and maxnumber and sends it back. The challenge is signed with an HMAC so the server needs no
// storage to verify it; the expiry is part of the salt, which is covered by the hash. A short-lived
// in-memory set rejects a solved challenge that is submitted twice.

import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

const ALGORITHM = 'SHA-256';

function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}

function hmacHex(key, value) {
  return createHmac('sha256', key).update(value).digest('hex');
}

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

export class Altcha {
  constructor({ hmacKey, maxNumber, expiresSeconds }, now = () => Date.now()) {
    this.hmacKey = hmacKey;
    this.maxNumber = maxNumber;
    this.expiresSeconds = expiresSeconds;
    this.now = now;
    /** signature -> expiry (ms) of challenges already used */
    this.used = new Map();
  }

  createChallenge() {
    const expires = Math.floor(this.now() / 1000) + this.expiresSeconds;
    const salt = `${randomBytes(12).toString('hex')}?expires=${expires}`;
    const number = randomInt(0, this.maxNumber + 1);
    const challenge = sha256Hex(salt + number);
    return {
      algorithm: ALGORITHM,
      challenge,
      maxnumber: this.maxNumber,
      salt,
      signature: hmacHex(this.hmacKey, challenge),
    };
  }

  /**
   * Verifies a base64-encoded ALTCHA payload. Returns `{ ok: true }` or `{ ok: false, reason }`.
   * A payload that verifies is remembered and refused the next time.
   */
  verify(payload) {
    let data;
    try {
      data = JSON.parse(Buffer.from(String(payload), 'base64').toString('utf8'));
    } catch {
      return { ok: false, reason: 'malformed' };
    }
    if (!data || typeof data !== 'object') return { ok: false, reason: 'malformed' };
    const { algorithm, challenge, number, salt, signature } = data;
    if (algorithm !== ALGORITHM || typeof salt !== 'string' || typeof challenge !== 'string'
      || typeof signature !== 'string' || !Number.isInteger(number) || number < 0) {
      return { ok: false, reason: 'malformed' };
    }

    const expires = Number(new URLSearchParams(salt.split('?')[1] || '').get('expires'));
    if (!Number.isFinite(expires) || expires * 1000 < this.now()) {
      return { ok: false, reason: 'expired' };
    }
    if (!safeEqualHex(hmacHex(this.hmacKey, challenge), signature)) {
      return { ok: false, reason: 'invalid' };
    }
    if (!safeEqualHex(sha256Hex(salt + number), challenge)) {
      return { ok: false, reason: 'invalid' };
    }

    this.prune();
    if (this.used.has(signature)) return { ok: false, reason: 'replayed' };
    this.used.set(signature, expires * 1000);
    return { ok: true };
  }

  prune() {
    const now = this.now();
    for (const [signature, expiry] of this.used) {
      if (expiry < now) this.used.delete(signature);
    }
  }
}

/** Solves a challenge by brute force. Used by the tests; browsers solve it in feedback/pow-worker.js. */
export function solveChallenge({ challenge, salt, maxnumber, algorithm, signature }) {
  for (let n = 0; n <= maxnumber; n++) {
    if (sha256Hex(salt + n) === challenge) {
      return Buffer.from(JSON.stringify({ algorithm, challenge, number: n, salt, signature })).toString('base64');
    }
  }
  return null;
}
