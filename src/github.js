// Opens issues with the token of the ig-feedback account (a classic personal access token with the
// `public_repo` scope), so that issues are authored by that account in any public repository.

const USER_AGENT = 'fhir-ch-feedback-backend';

export class GitHubError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export class GitHubClient {
  constructor({ apiUrl, token }, { fetchImpl = fetch } = {}) {
    this.apiUrl = apiUrl;
    this.token = token;
    this.fetch = fetchImpl;
  }

  async request(method, path, body) {
    const res = await this.fetch(`${this.apiUrl}${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${this.token}`,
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

  /**
   * Creates an issue and returns `{ number, url }`. GitHub silently drops the labels when the account
   * has no triage access to the repository.
   */
  async createIssue(repository, { title, body, labels }) {
    const issue = await this.request('POST', `/repos/${repository}/issues`,
      { title, body, ...(labels && labels.length ? { labels } : {}) });
    return { number: issue.number, url: issue.html_url };
  }
}
