// The list of implementation guides comes from fhir.ch itself: the IG catalog that js/load-data.js
// builds for the home page (see load-data.js here). Feedback on an IG goes to the GitHub repository
// of its "source" link in that catalog; an IG without a GitHub source link takes no feedback.
// The feedback form page reads the same catalog.

import { runLoadData } from './load-data.js';

const GITHUB_SOURCE = /^https:\/\/github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+?)(?:\.git)?\/?$/;

export function repositoryFromSource(source) {
  return GITHUB_SOURCE.exec(typeof source === 'string' ? source : '')?.[1] ?? null;
}

/**
 * Builds the map package-id -> { id, title, canonical, repository } from the catalog entries,
 * which come one per published and one per ballot version of an IG.
 */
export function buildGuides(igs) {
  const guides = new Map();
  for (const ig of Array.isArray(igs) ? igs : []) {
    const id = ig?.identifier;
    if (typeof id !== 'string' || !id) continue;
    const history = typeof ig.links?.history === 'string' ? ig.links.history : '';
    const entry = {
      id,
      title: typeof ig.name === 'string' && ig.name ? ig.name : id,
      canonical: history.replace(/\/history\.html$/, ''),
      repository: repositoryFromSource(ig.links?.source),
    };
    const known = guides.get(id);
    if (!known) {
      guides.set(id, entry);
    } else {
      known.repository ??= entry.repository;
      known.canonical ||= entry.canonical;
    }
  }
  return guides;
}

export class Registry {
  constructor({ siteUrl, ttlSeconds }, { loadIgs = () => runLoadData({ siteUrl }), now = () => Date.now(), log = console } = {}) {
    this.loadIgs = loadIgs;
    this.ttlMs = ttlSeconds * 1000;
    this.now = now;
    this.log = log;
    this.guides = null;
    this.loadedAt = 0;
    this.pending = null;
  }

  /** Returns the guide for a package id, or null if fhir.ch does not list it. */
  async find(packageId) {
    const guides = await this.load();
    return guides.get(packageId) || null;
  }

  async load() {
    if (this.guides && this.now() - this.loadedAt < this.ttlMs) return this.guides;
    if (!this.pending) {
      this.pending = this.refresh().finally(() => { this.pending = null; });
    }
    return this.pending;
  }

  async refresh() {
    try {
      const guides = buildGuides(await this.loadIgs());
      if (guides.size === 0) throw new Error('load-data.js listed no implementation guides');
      this.guides = guides;
      this.loadedAt = this.now();
      return this.guides;
    } catch (err) {
      if (this.guides) {
        // Keep serving the last good copy if fhir.ch is briefly unreachable.
        this.log.warn(`Could not refresh the IG list, using the cached copy: ${err.message}`);
        this.loadedAt = this.now() - this.ttlMs + 60_000; // retry in a minute
        return this.guides;
      }
      throw err;
    }
  }
}
