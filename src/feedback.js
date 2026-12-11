// Checks a submission and turns it into a GitHub issue.

export const LIMITS = {
  title: { min: 3, max: 200 },
  description: { min: 10, max: 20000 },
  name: { min: 2, max: 200 },
  organization: { min: 0, max: 200 },
  email: { min: 0, max: 254 },
  page: { min: 0, max: 500 },
};

const VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,39}$/;
const EMAIL_PATTERN = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/;
const RELATIVE_PAGE_PATTERN = /^[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*(?:#[A-Za-z0-9._~-]*)?$/;

/** Removes control characters (except newlines and tabs in multi-line fields) and trims. */
function clean(value, multiline = false) {
  if (typeof value !== 'string') return '';
  let text = value.replace(/\r\n?/g, '\n');
  text = multiline
    ? text.replace(/[\u0000-\u0008\u000B-\u001F\u007F​-‏‪-‮⁦-⁩]/g, '')
    : text.replace(/[\u0000-\u001F\u007F​-‏‪-‮⁦-⁩]/g, ' ');
  return text.trim();
}

/**
 * Splits the `ig` value: "ch.fhir.ig.ch-core", "ch.fhir.ig.ch-core#6.0.0", "ch.fhir.ig.ch-core|6.0.0"
 * or the short form "ch-core". An explicit `version` field wins over the suffix.
 */
export function parseIg(ig, version) {
  const raw = clean(ig);
  const [id, suffix] = raw.split(/[#|]/, 2);
  const packageId = id && !id.includes('.') ? `ch.fhir.ig.${id}` : (id || '');
  return { packageId, version: clean(version) || clean(suffix) };
}

/**
 * Validates the submitted fields. Returns `{ value }` with cleaned values, or `{ errors }` mapping
 * each wrong field to a message.
 */
export function validateSubmission(body) {
  const errors = {};
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { errors: { form: 'The request body must be a JSON object.' } };
  }

  const { packageId, version } = parseIg(body.ig, body.version);
  const value = {
    packageId,
    version,
    page: clean(body.page),
    title: clean(body.title),
    description: clean(body.description, true),
    name: clean(body.name),
    organization: clean(body.organization),
    email: clean(body.email),
  };

  if (!/^[a-z0-9][a-z0-9.-]{1,100}$/i.test(packageId)) errors.ig = 'Unknown implementation guide.';
  if (version && !VERSION_PATTERN.test(version)) errors.version = 'Invalid version.';

  for (const [field, { min, max }] of Object.entries(LIMITS)) {
    const length = [...value[field]].length;
    if (min > 0 && length === 0) errors[field] = 'This field is required.';
    else if (length > 0 && length < min) errors[field] = `Please enter at least ${min} characters.`;
    else if (length > max) errors[field] = `Please enter at most ${max} characters.`;
  }
  if (value.email && !errors.email && !EMAIL_PATTERN.test(value.email)) {
    errors.email = 'Please enter a valid email address.';
  }
  if (typeof body.website === 'string' && body.website.trim() !== '') {
    errors.form = 'The submission was rejected.'; // honeypot field, hidden from people
  }
  return Object.keys(errors).length ? { errors } : { value };
}

/** Stops GitHub from notifying users or teams named with @ in submitted text. */
export function neutralizeMentions(text) {
  return text.replace(/(^|[^\w`])@(?=[A-Za-z0-9])/g, '$1@​');
}

/** Escapes text so it renders literally inside a Markdown line. */
export function escapeInline(text) {
  return neutralizeMentions(text.replace(/[\\`*_{}[\]()#+!|<>~]/g, '\\$&'));
}

/** Returns a link to the page on fhir.ch, or null if the page is not a plain relative path or fhir.ch URL. */
export function pageUrl(guide, version, page) {
  if (!page) return null;
  if (/^https:\/\/(www\.)?fhir\.ch\/[^\s<>()]*$/.test(page)) return page;
  if (!RELATIVE_PAGE_PATTERN.test(page) || page.split('/').includes('..') || !guide.canonical) return null;
  const base = guide.canonical.replace(/^http:\/\//, 'https://').replace(/\/+$/, '');
  return version ? `${base}/${version}/${page}` : `${base}/${page}`;
}

export function buildIssue(guide, submission, labels = []) {
  const { version, page, title, description, name, organization, email } = submission;
  const igLine = `${escapeInline(guide.title)} · \`${guide.id}\`${version ? ` · version ${escapeInline(version)}` : ''}`;
  const url = pageUrl(guide, version, page);
  const lines = [
    neutralizeMentions(description),
    '',
    '---',
    '',
    `- **Implementation guide:** ${igLine}`,
  ];
  if (page) {
    lines.push(`- **Page:** ${url ? `[${escapeInline(page)}](${url})` : escapeInline(page)}`);
  }
  lines.push(`- **Submitted by:** ${escapeInline(name)}${organization ? ` (${escapeInline(organization)})` : ''}`);
  if (email) lines.push(`- **Email:** \`${email.replace(/`/g, '')}\``);
  lines.push('', '<sub>Submitted through the fhir.ch feedback form.</sub>');

  return { title: neutralizeMentions(title), body: lines.join('\n'), labels };
}
