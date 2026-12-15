# fhir.ch feedback backend

Receives the feedback form at [fhir.ch/feedback/](https://fhir.ch/feedback/) and opens an issue in the
GitHub repository of the implementation guide (IG) the feedback is about. The form page itself is part of
[hl7ch.github.io](https://github.com/hl7ch/hl7ch.github.io) (`feedback/`); this project only holds the
backend, published as a Docker image.

For each submission the backend:

1. checks the fields (lengths, a hidden honeypot field);
2. checks the anti-spam proof-of-work ([ALTCHA](https://altcha.org) format, self-hosted: no third-party
   service, cookies or tracking), and refuses a solution that has already been used;
3. checks that fhir.ch lists the IG and finds its repository (see below);
4. opens the issue with a GitHub App (or a token), and returns its link.

It needs Node.js 22.13 or later (for `--permission`) and has no npm dependencies.

## Which repository gets the issue

The list of IGs is the catalog of the fhir.ch home page, built by
[`js/load-data.js`](https://github.com/hl7ch/hl7ch.github.io/blob/main/js/load-data.js) from
`package-registry.json`, its overrides, its blacklist and its extra IGs. The issue goes to the GitHub
repository of the IG's **source** link there (`OVERRIDES[...].links.source`, by default
`https://github.com/hl7ch/<id>`). An IG without a GitHub source link takes no feedback. To change where
feedback on an IG goes, change its source link in `load-data.js`.

The backend runs that script itself, so the form page and the backend always agree. The script is code
from the website, so it runs in a separate Node process with an empty environment and Node's permission
model (`--permission`: no file system, no child processes, no workers). Its `fetch()` calls are passed to
the backend, which fetches only files under `SITE_URL`. The result is cached for
`REGISTRY_TTL_SECONDS`; if a refresh fails, the last good list is kept.

## HTTP API

| Method and path   | Purpose |
|-------------------|---------|
| `GET /challenge`  | A new ALTCHA challenge: `{ algorithm, challenge, maxnumber, salt, signature }`. |
| `POST /feedback`  | Submits the form as JSON (below). Answers `201 { repository, issue: { number, url } }`. |
| `GET /health`     | `200 { "status": "ok" }`, for health checks. |

`POST /feedback` body:

```json
{
  "ig": "ch.fhir.ig.ch-core#6.0.0",
  "page": "StructureDefinition-ch-core-patient.html",
  "title": "…",
  "description": "…",
  "name": "…",
  "organization": "…",
  "altcha": "<base64 ALTCHA payload>"
}
```

`ig` is the package id, optionally followed by `#<version>` (a separate `version` field also works).
`page` and `organization` are optional; other fields are ignored. Errors come back as `{ error, fields? }` with status
400 (invalid fields), 403 (anti-spam check or origin), 404 (IG not on fhir.ch), 422 (no repository for the
IG), 429 (rate limit), 502 (GitHub refused) or 503 (registry unavailable).

The issue body contains the description, then the IG, version, page (linked on fhir.ch), the name and
organization. **Issues are public**, and the form says so. The form collects no email address: people who
want to follow the discussion are pointed to GitHub, the form's preferred route. `@mentions` in submitted text are neutralized so that submissions cannot ping people.

## Configuration

| Variable | Default | |
|---|---|---|
| `ALTCHA_HMAC_KEY` | random at start | Secret that signs challenges. Set it (`openssl rand -hex 32`), or challenges are lost on restart. |
| `GITHUB_APP_ID` | | GitHub App ID. |
| `GITHUB_APP_PRIVATE_KEY` / `GITHUB_APP_PRIVATE_KEY_FILE` | | The app's private key (PEM), inline (`\n` allowed) or as a file path. |
| `GITHUB_TOKEN` | | Token used when there is no app, or for repositories where the app is not installed. |
| `ALLOWED_ORIGINS` | `https://fhir.ch,https://www.fhir.ch` | Origins allowed to call the API (CORS). `*` allows any. |
| `SITE_URL` | `https://fhir.ch` | The site whose `js/load-data.js` lists the IGs. |
| `REGISTRY_TTL_SECONDS` | `600` | How long the IG list is cached. |
| `ISSUE_LABELS` | | Comma-separated labels added to each issue. |
| `ALTCHA_MAX_NUMBER` | `100000` | Proof-of-work difficulty (about 1 s in a desktop browser). |
| `ALTCHA_EXPIRES_SECONDS` | `1200` | How long a challenge stays valid. |
| `RATE_LIMIT_MAX` / `RATE_LIMIT_WINDOW_SECONDS` | `5` / `900` | Submissions per client address per window (challenges: 12×). `0` turns it off. |
| `TRUST_PROXY` | `false` | Take the client address from the last `X-Forwarded-For` entry. Set it behind a reverse proxy. |
| `GITHUB_API_URL` | `https://api.github.com` | |
| `DRY_RUN` | `false` | Log the issue instead of opening it; no GitHub credentials needed. |
| `PORT` | `8080` | |

Used challenges and rate-limit counters are kept in memory: run a single instance.

## GitHub App

1. Create a GitHub App (organization settings → Developer settings → GitHub Apps), with no webhook and the
   repository permission **Issues: Read and write** (Metadata: read-only is added automatically).
2. Generate a private key and note the App ID.
3. Install the app on every organization or repository that hosts an IG listed on fhir.ch (hl7ch,
   ehealthsuisse, ahdis, CARA-ch, bag-epl, umzhconnect, …). For an organization outside HL7 Switzerland,
   make the app public so they can install it, or set `GITHUB_TOKEN` for a bot account that can open
   issues there.

Issues are then authored by `<app-name>[bot]`.

## Run

```sh
docker run -d --name fhir-ch-feedback -p 8080:8080 \
  -e ALTCHA_HMAC_KEY=… -e GITHUB_APP_ID=… \
  -e GITHUB_APP_PRIVATE_KEY_FILE=/run/secrets/github-app.pem \
  -v /path/to/github-app.pem:/run/secrets/github-app.pem:ro \
  -e TRUST_PROXY=true \
  ghcr.io/hl7ch/feedback-backend:latest
```

Put it behind HTTPS (the form page is served over HTTPS and browsers block mixed content), and set the
backend's URL in `feedback/index.html` of hl7ch.github.io (`<meta name="feedback-backend">`).

Locally, without GitHub:

```sh
DRY_RUN=true ALLOWED_ORIGINS='*' npm start
npm test
```

## Publishing

`.github/workflows/docker.yml` runs the tests, then builds the image for amd64 and arm64 and pushes it to
`ghcr.io/<owner>/<repo>`: tagged with the branch name and commit on every push to `main`, and with the
version and `latest` for a `v*` tag.
