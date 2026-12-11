// Opens issues with a GitHub App (preferred) or a token.
//
// With an app, the backend signs a JWT, looks up the app's installation on the target repository
// and exchanges it for an installation token, which is cached until shortly before it expires.

import { createSign } from 'node:crypto';

const USER_AGENT = 'fhir-ch-feedback-backend';

export class GitHubError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

export function createAppJwt(appId, privateKey, nowSeconds = Math.floor(Date.now() / 1000)) {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({ iat: nowSeconds - 60, exp: nowSeconds + 540, iss: String(appId) }));
  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  return `${header}.${payload}.${signer.sign(privateKey, 'base64url')}`;
}

export class GitHubClient {
  constructor({ apiUrl, appId, privateKey, token }, { fetchImpl = fetch, now = () => Date.now() } = {}) {
    this.apiUrl = apiUrl;
    this.appId = appId;
    this.privateKey = privateKey;
    this.token = token;
    this.fetch = fetchImpl;
    this.now = now;
    /** "owner/repo" -> installation id */
    this.installations = new Map();
    /** installation id -> { token, expiresAt } */
    this.tokens = new Map();
  }

  get usesApp() {
    return Boolean(this.appId && this.privateKey);
  }

  async request(method, path, auth, body) {
    const res = await this.fetch(`${this.apiUrl}${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${auth}`,
        'user-agent': USER_AGENT,
        'x-github-api-version': '2022-11-28',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (!res.ok) {
      const detail = (json && json.message) || text.slice(0, 200);
      throw new GitHubError(`${method} ${path} returned ${res.status}: ${detail}`, res.status);
    }
    return json;
  }

  async tokenFor(repository) {
    if (!this.usesApp) return this.token;

    let installationId = this.installations.get(repository);
    if (!installationId) {
      try {
        const installation = await this.request('GET', `/repos/${repository}/installation`,
          createAppJwt(this.appId, this.privateKey, Math.floor(this.now() / 1000)));
        installationId = installation.id;
      } catch (err) {
        if (err.status === 404 && this.token) return this.token;
        if (err.status === 404) {
          throw new GitHubError(`The GitHub App is not installed on ${repository}`, 404);
        }
        throw err;
      }
      this.installations.set(repository, installationId);
    }

    const cached = this.tokens.get(installationId);
    if (cached && cached.expiresAt - 5 * 60_000 > this.now()) return cached.token;

    const created = await this.request('POST', `/app/installations/${installationId}/access_tokens`,
      createAppJwt(this.appId, this.privateKey, Math.floor(this.now() / 1000)),
      { permissions: { issues: 'write' } });
    this.tokens.set(installationId, { token: created.token, expiresAt: Date.parse(created.expires_at) });
    return created.token;
  }

  /** Creates an issue and returns `{ number, url }`. */
  async createIssue(repository, { title, body, labels }) {
    const token = await this.tokenFor(repository);
    const issue = await this.request('POST', `/repos/${repository}/issues`, token,
      { title, body, ...(labels && labels.length ? { labels } : {}) });
    return { number: issue.number, url: issue.html_url };
  }
}
