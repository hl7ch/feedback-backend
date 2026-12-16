# Changelog

All notable changes to this project are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). Pushing a `vX.Y.Z` tag publishes the Docker image
`ghcr.io/hl7ch/feedback-backend` as `X.Y.Z`, `X.Y` and `latest`.

## [0.2.0] - 2026-12-16

### Removed

- GitHub App support. `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` and `GITHUB_APP_PRIVATE_KEY_FILE` are no
  longer read. Issues are opened by the `ig-feedback` account: set `GITHUB_TOKEN` (or the new
  `GITHUB_TOKEN_FILE`) to that account's classic token with the `public_repo` scope. Without a token,
  the backend no longer starts unless `DRY_RUN` is set.

### Added

- `GITHUB_TOKEN_FILE`: reads the token from a file, such as a mounted secret.

### Fixed

- A `page` starting with `/`, as sent by the IG template, is accepted and linked correctly on fhir.ch.

## [0.1.0] - 2026-12-15

First release.

- `POST /feedback` checks a submission from `https://fhir.ch/feedback/` and opens an issue in the
  GitHub repository of the implementation guide. `GET /challenge` hands out ALTCHA proof-of-work
  challenges. `GET /health` answers `{ "status": "ok" }`.
- The list of IGs and their repositories comes from fhir.ch's `js/load-data.js`, run in a sandboxed
  child process (`--permission`, empty environment, fetches limited to `SITE_URL`, timeout). The list
  is cached (`REGISTRY_TTL_SECONDS`), and the last good list is kept when a refresh fails.
- Issues are opened with a GitHub App, or with `GITHUB_TOKEN` where the app is not installed. Optional
  labels (`ISSUE_LABELS`).
- Spam protection: single-use ALTCHA solutions, a honeypot field, a rate limit per client address,
  a CORS origin allowlist, a JSON-only body of at most 64 KiB.
- The issue body escapes Markdown in one-line fields, neutralizes `@mentions`, and links the page only
  on fhir.ch. The form has no email field, and an `email` sent anyway is not published.
- `DRY_RUN` logs issues instead of opening them.
- Docker image (`node:24-alpine`, no npm dependencies) built for amd64 and arm64.

[0.2.0]: https://github.com/hl7ch/feedback-backend/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/hl7ch/feedback-backend/releases/tag/v0.1.0
