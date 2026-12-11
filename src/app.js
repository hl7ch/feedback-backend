import { buildIssue, validateSubmission } from './feedback.js';
import { RateLimiter } from './rate-limit.js';

const MAX_BODY_BYTES = 64 * 1024;

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const type = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (type !== 'application/json') {
      reject(new HttpError(415, 'The request must be sent as application/json.'));
      req.resume();
      return;
    }
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(413, 'The submission is too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'The request body is not valid JSON.'));
      }
    });
    req.on('error', reject);
  });
}

function send(res, status, body, headers = {}) {
  const payload = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...headers,
  });
  res.end(payload);
}

/**
 * Creates the request handler. Dependencies are passed in so the tests can replace them.
 */
export function createApp({ config, altcha, registry, github, log = console }) {
  const submitLimiter = new RateLimiter(config.rateLimit);
  const challengeLimiter = new RateLimiter({
    max: config.rateLimit.max === 0 ? 0 : config.rateLimit.max * 12,
    windowSeconds: config.rateLimit.windowSeconds,
  });
  const anyOrigin = config.allowedOrigins.includes('*');

  function clientAddress(req) {
    if (config.trustProxy) {
      // The right-most entry was added by our own proxy; entries to its left come from the client.
      const forwarded = (req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
      if (forwarded.length) return forwarded[forwarded.length - 1];
    }
    return req.socket.remoteAddress || 'unknown';
  }

  function corsHeaders(req) {
    const origin = req.headers.origin;
    if (!origin) return {};
    if (anyOrigin || config.allowedOrigins.includes(origin)) {
      return { 'access-control-allow-origin': origin, vary: 'Origin' };
    }
    return null;
  }

  async function submit(req, res, cors) {
    const client = clientAddress(req);
    if (!submitLimiter.allow(client)) {
      throw new HttpError(429, 'Too many submissions. Please try again later.',
        { headers: { 'retry-after': String(submitLimiter.retryAfterSeconds(client)) } });
    }

    const body = await readJson(req);
    const { value, errors } = validateSubmission(body);
    if (errors) throw new HttpError(400, 'Some fields need your attention.', { fields: errors });

    const check = altcha.verify(body.altcha);
    if (!check.ok) {
      throw new HttpError(403, check.reason === 'expired'
        ? 'The anti-spam check has expired. Please submit again.'
        : 'The anti-spam check failed. Please reload the page and try again.', { reason: 'captcha' });
    }

    let guide;
    try {
      guide = await registry.find(value.packageId);
    } catch (err) {
      log.error(`Could not load the IG registry: ${err.message}`);
      throw new HttpError(503, 'The list of implementation guides is unavailable. Please try again later.');
    }
    if (!guide) throw new HttpError(404, 'This implementation guide is not listed on fhir.ch.', { fields: { ig: 'Unknown implementation guide.' } });
    if (!guide.repository) {
      throw new HttpError(422, 'Feedback for this implementation guide cannot be sent from fhir.ch.');
    }

    const issue = buildIssue(guide, value, config.github.labels);
    if (config.dryRun) {
      log.info(`[dry run] would open an issue in ${guide.repository}:\n# ${issue.title}\n${issue.body}`);
      send(res, 201, { repository: guide.repository, issue: null, dryRun: true }, cors);
      return;
    }

    let created;
    try {
      created = await github.createIssue(guide.repository, issue);
    } catch (err) {
      log.error(`Could not open an issue in ${guide.repository}: ${err.message}`);
      throw new HttpError(502, 'GitHub did not accept the issue. Please try again later, or open it on GitHub directly.',
        { repository: guide.repository });
    }
    log.info(`Opened ${guide.repository}#${created.number} for ${guide.id}`);
    send(res, 201, { repository: guide.repository, issue: created }, cors);
  }

  return async function handle(req, res) {
    const cors = corsHeaders(req);
    try {
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname.replace(/\/+$/, '') || '/';

      if (req.method === 'OPTIONS') {
        if (!cors) throw new HttpError(403, 'Origin not allowed.');
        res.writeHead(204, {
          ...cors,
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers': 'content-type',
          'access-control-max-age': '86400',
        });
        res.end();
        return;
      }
      if (cors === null) throw new HttpError(403, 'Origin not allowed.');

      if (req.method === 'GET' && path === '/health') {
        send(res, 200, { status: 'ok' }, cors);
      } else if (req.method === 'GET' && path === '/challenge') {
        const client = clientAddress(req);
        if (!challengeLimiter.allow(client)) {
          throw new HttpError(429, 'Too many requests. Please try again later.',
            { headers: { 'retry-after': String(challengeLimiter.retryAfterSeconds(client)) } });
        }
        send(res, 200, altcha.createChallenge(), cors);
      } else if (req.method === 'POST' && path === '/feedback') {
        await submit(req, res, cors);
      } else {
        throw new HttpError(404, 'Not found.');
      }
    } catch (err) {
      if (res.headersSent) return;
      if (err instanceof HttpError) {
        const { headers = {}, ...extra } = err.extra;
        send(res, err.status, { error: err.message, ...extra }, { ...(cors || {}), ...headers });
      } else {
        log.error(err);
        send(res, 500, { error: 'Internal error.' }, cors || {});
      }
    }
  };
}
