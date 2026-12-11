import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

function list(value, fallback) {
  if (value === undefined) return fallback;
  return value.split(',').map((s) => s.trim()).filter(Boolean);
}

function int(value, fallback) {
  if (value === undefined || value === '') return fallback;
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n) || n < 0) throw new Error(`Invalid integer: ${value}`);
  return n;
}

function bool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

/**
 * Reads the configuration from environment variables. See README.md for the full list.
 */
export function loadConfig(env = process.env, log = console) {
  let hmacKey = env.ALTCHA_HMAC_KEY;
  if (!hmacKey) {
    hmacKey = randomBytes(32).toString('hex');
    log.warn('ALTCHA_HMAC_KEY is not set: using a random key. Challenges will not survive a restart, '
      + 'and several instances will not accept each other\'s challenges.');
  }

  let privateKey = env.GITHUB_APP_PRIVATE_KEY;
  if (!privateKey && env.GITHUB_APP_PRIVATE_KEY_FILE) {
    privateKey = readFileSync(env.GITHUB_APP_PRIVATE_KEY_FILE, 'utf8');
  }
  if (privateKey) {
    // Allow the key to be passed on one line with literal "\n" sequences.
    privateKey = privateKey.replace(/\\n/g, '\n');
  }

  const config = {
    port: int(env.PORT, 8080),
    allowedOrigins: list(env.ALLOWED_ORIGINS, ['https://fhir.ch', 'https://www.fhir.ch']),
    trustProxy: bool(env.TRUST_PROXY, false),
    altcha: {
      hmacKey,
      maxNumber: int(env.ALTCHA_MAX_NUMBER, 100000),
      expiresSeconds: int(env.ALTCHA_EXPIRES_SECONDS, 1200),
    },
    registry: {
      siteUrl: (env.SITE_URL || 'https://fhir.ch').replace(/\/+$/, ''),
      ttlSeconds: int(env.REGISTRY_TTL_SECONDS, 600),
    },
    github: {
      apiUrl: (env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, ''),
      appId: env.GITHUB_APP_ID || '',
      privateKey: privateKey || '',
      token: env.GITHUB_TOKEN || '',
      labels: list(env.ISSUE_LABELS, []),
    },
    rateLimit: {
      max: int(env.RATE_LIMIT_MAX, 5),
      windowSeconds: int(env.RATE_LIMIT_WINDOW_SECONDS, 900),
    },
    dryRun: bool(env.DRY_RUN, false),
  };

  const hasApp = config.github.appId && config.github.privateKey;
  if (!hasApp && !config.github.token && !config.dryRun) {
    throw new Error('GitHub credentials are missing: set GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY '
      + '(or GITHUB_APP_PRIVATE_KEY_FILE), or GITHUB_TOKEN, or DRY_RUN=true.');
  }
  return config;
}
