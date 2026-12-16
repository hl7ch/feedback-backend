# AGENTS.md

Guidance for coding agents working in this repository. Read README.md for what the service does and how
it is configured; this file covers how to change it.

## What this is

A small HTTP service behind the feedback form at `https://fhir.ch/feedback/`. It checks a submission and
its ALTCHA proof-of-work, then opens a GitHub issue in the repository of the implementation guide (IG).
The form page is **not** here: it lives in the `hl7ch/hl7ch.github.io` repository, under `feedback/`.

## Commands

```sh
npm test            # node:test, all of test/**/*.test.js; must pass before any commit
npm start           # needs GitHub credentials, or DRY_RUN=true
DRY_RUN=true ALLOWED_ORIGINS='*' npm start   # local run without GitHub
docker build -t feedback-backend .
```

There is no build step, linter or `npm install`: the project has no dependencies.

## Layout

| File | Role |
|---|---|
| `src/server.js` | Entry point: reads config, wires the parts together, starts `node:http`. |
| `src/app.js` | Request handler: routes, CORS, rate limiting, body reading, error responses. |
| `src/config.js` | Every environment variable and its default. |
| `src/feedback.js` | Field validation, `ig` parsing, page links and the issue title/body (Markdown). |
| `src/altcha.js` | Creates and verifies ALTCHA challenges; remembers used ones. |
| `src/registry.js` | Caches the IG list and maps IG → repository (from each IG's GitHub `source` link). |
| `src/load-data.js` | Runs fhir.ch's `js/load-data.js` in a sandboxed child process and returns its IG list. |
| `src/github.js` | Issue creation with the ig-feedback account's token. |
| `src/rate-limit.js` | In-memory fixed-window limiter. |
| `test/` | One test file per module; `app.test.js` runs the handler on a real port with fakes. |
| `.github/workflows/docker.yml` | Tests, then builds and pushes the image to GHCR. |

## Rules

- **No npm dependencies.** Use Node built-ins only (`node:http`, `node:crypto`, global `fetch`, `node:test`).
  The image is `node:24-alpine` plus `package.json` and `src/`; keep it that way. Code must run on
  Node 22.13 or later (`--permission` in `src/load-data.js`; `engines` in package.json).
- ES modules, plain JavaScript, no TypeScript or transpiling.
- Keep dependencies injectable: modules take their collaborators (`fetchImpl`, `fetchJson`, `now`, `log`)
  as constructor options so the tests can replace them. Tests never call the real GitHub or fhir.ch.
- Every new environment variable goes into `src/config.js` with a default, the table in README.md, and
  `.env.example` if a deployer is likely to set it.
- Add or update tests with every behaviour change.
- Add a line under `## [Unreleased]` in CHANGELOG.md for every change a deployer or the form would
  notice: endpoints, request or response format, environment variables, the issue text, the image.
  Say what to change on upgrade when something is removed or renamed.

## Releasing

1. Move the `[Unreleased]` entries in CHANGELOG.md under `## [X.Y.Z] - YYYY-MM-DD`, leave an empty
   `[Unreleased]` section, and update the comparison links at the bottom.
2. Set `"version"` in package.json to `X.Y.Z`.
3. Commit, then tag `vX.Y.Z` and push the tag: the workflow publishes the image as `X.Y.Z`, `X.Y` and
   `latest`. A breaking change to the API or the configuration bumps the major version (the minor
   version while it is 0.x).

## Keep in step with the form page

`hl7ch.github.io/feedback/feedback.js` repeats some of this logic in the browser. A change on one side
needs the same change on the other:

- how `ig` is parsed (`ch.fhir.ig.x#version`, `|version`, short `x`, the separate `version` field);
- how an IG is found in the `load-data.js` catalog (`identifier`, `name`, the GitHub `links.source`,
  the canonical from `links.history`);
- field names and length limits (`LIMITS` in `src/feedback.js`, `RULES` in `feedback.js`);
- page links (`pageUrl`: relative paths only, or `https://fhir.ch/…`);
- the ALTCHA challenge and payload format (`pow-worker.js` solves it);
- the API: paths, request body, status codes, and the `reason: 'captcha'` that makes the form retry.

The `POST /feedback` contract is documented in README.md; update it there too.

## Security and privacy

The service is public and writes to repositories of several organizations. Do not weaken:

- the ALTCHA check, its expiry and the single-use check of solutions;
- validation before the captcha is used up, so a typo does not force a new proof-of-work;
- the `application/json`-only body (it forces a CORS preflight), the 64 KiB body limit, the origin check;
- `escapeInline` for one-line fields and `neutralizeMentions` on all submitted text;
- `pageUrl`, which only links to fhir.ch;
- the token is a classic token with only `public_repo`; never log the token or send GitHub's error details to the client.
- the sandbox in `src/load-data.js`: `--permission`, the empty environment, fetches limited to
  `SITE_URL`, the timeout. The site's script must never run in this process.

The repository an issue goes to comes only from fhir.ch data, never from the request. Never log
submitted text or names; logs name the repository and issue number only. The one
exception is `DRY_RUN`, which prints the whole issue and is meant for testing only. Never commit
secrets: `.env` and `*.pem` are git-ignored.

Used challenges and rate-limit counters live in memory, so the service must run as a single instance.
Mention it if a change would make that matter more.
