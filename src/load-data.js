// Runs fhir.ch's own js/load-data.js, the script that builds the IG catalog on the home page,
// and returns the array it builds (window.FHIR_CH_IGS). That keeps the list of IGs and their
// GitHub repositories in one place: the site.
//
// The script is code from the website, so it runs in a separate Node process that cannot see
// this one's secrets: an empty environment, and Node's permission model (--permission), which
// refuses file system access, child processes and worker threads. It has no network either:
// each fetch() it makes is passed to this process, which fetches only files of the site.

import { spawn } from 'node:child_process';

// The sandbox's side. CommonJS, passed with -e. `window` is the global object, as in a browser.
const SANDBOX = `
'use strict';
const pending = new Map();
let nextId = 0;
globalThis.window = globalThis;
globalThis.fetch = (url) => new Promise((resolve) => {
  const id = ++nextId;
  pending.set(id, resolve);
  process.send({ type: 'fetch', id, url: String(url) });
});
process.on('message', (message) => {
  if (message.type === 'response') {
    const resolve = pending.get(message.id);
    pending.delete(message.id);
    const body = message.body;
    resolve({
      ok: message.status >= 200 && message.status < 300,
      status: message.status,
      text: async () => body,
      json: async () => JSON.parse(body),
    });
  } else if (message.type === 'run') {
    (0, eval)(message.source);
    Promise.resolve(globalThis.FHIR_CH_IGS_READY).then(
      (igs) => process.send({ type: 'done', igs }),
      (err) => process.send({ type: 'failed', message: String((err && err.message) || err) }),
    );
  }
});
`;

const MAX_FETCHES = 500;
const MAX_BODY_BYTES = 5 * 1024 * 1024;

/**
 * Fetches `${siteUrl}/js/load-data.js`, runs it in the sandbox and returns its array of IG entries.
 * Rejects if the script fails, times out, or reaches outside the site.
 */
export async function runLoadData({ siteUrl, timeoutMs = 60_000, fetchText = defaultFetchText }) {
  const root = new URL(siteUrl.replace(/\/*$/, '/'));
  const source = await fetchText(new URL('js/load-data.js', root).href);

  return new Promise((resolve, reject) => {
    // Windows needs SYSTEMROOT to start a process; nothing else is passed on.
    const env = process.platform === 'win32' ? { SYSTEMROOT: process.env.SYSTEMROOT } : {};
    const child = spawn(process.execPath, ['--permission', '-e', SANDBOX], {
      env,
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      windowsHide: true,
    });

    let stderr = '';
    let fetches = 0;
    let settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      if (err) reject(err);
      else resolve(value);
    };
    const timer = setTimeout(() => finish(new Error(`load-data.js did not finish within ${timeoutMs} ms`)), timeoutMs);

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-2000); });
    child.on('error', (err) => finish(err));
    child.on('exit', (code, signal) => {
      finish(new Error(`load-data.js stopped (${signal || `exit code ${code}`})${stderr ? `: ${stderr.trim()}` : ''}`));
    });

    child.on('message', async (message) => {
      if (message?.type === 'done') {
        if (Array.isArray(message.igs)) finish(null, message.igs);
        else finish(new Error('load-data.js did not set window.FHIR_CH_IGS_READY to a list'));
      } else if (message?.type === 'failed') {
        finish(new Error(`load-data.js failed: ${message.message}`));
      } else if (message?.type === 'fetch') {
        const reply = (status, body = '') => {
          if (!settled && child.connected) child.send({ type: 'response', id: message.id, status, body });
        };
        fetches += 1;
        if (fetches > MAX_FETCHES) return finish(new Error(`load-data.js made more than ${MAX_FETCHES} requests`));
        let url;
        try {
          url = new URL(message.url, root);
        } catch {
          return reply(400);
        }
        if (url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) return reply(403);
        try {
          reply(200, await fetchText(url.href));
        } catch (err) {
          reply(err.status || 502);
        }
      }
    });

    child.send({ type: 'run', source });
  });
}

async function defaultFetchText(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) {
    const err = new Error(`GET ${url} returned ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const length = Number(res.headers.get('content-length') || 0);
  if (length > MAX_BODY_BYTES) throw new Error(`GET ${url} is larger than ${MAX_BODY_BYTES} bytes`);
  const text = await res.text();
  if (text.length > MAX_BODY_BYTES) throw new Error(`GET ${url} is larger than ${MAX_BODY_BYTES} bytes`);
  return text;
}
