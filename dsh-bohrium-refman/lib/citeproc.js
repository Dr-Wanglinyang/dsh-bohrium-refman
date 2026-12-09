/**
 * The CSL rendering engine, loaded from the vendored citeproc-js build.
 *
 * `vendor/citeproc.cjs` is the upstream citeproc-js 2.4.63 CommonJS build
 * (Frank Bennett, CPAL-1.0 / AGPL-3.0), shipped verbatim so the plugin renders
 * any CSL style offline — no network, no npm install at run time. The style
 * itself may still be fetched on demand (see `lib/stylelib.js`).
 *
 * citeproc is a CommonJS module and this package is ESM, so it is pulled in
 * through `createRequire` rather than a static import.
 *
 * @module dsh-bohrium-refman/lib/citeproc
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Absolute path of the vendored engine. */
export const ENGINE_PATH = path.join(here, '..', 'vendor', 'citeproc.cjs');

/** Absolute path of the bundled en-US locale, used when nothing else is given. */
export const LOCALE_PATH = path.join(here, '..', 'vendor', 'locales-en-US.xml');

let engineModule;
let localeXml;
/** Engine load failures are reported once, then the next call rethrows. */
let loadFailure;

/**
 * The citeproc constructor namespace, loaded once per process.
 * @returns {object} the `CSL` object citeproc exports.
 */
export function citeproc() {
  if (engineModule !== undefined) return engineModule;
  if (loadFailure !== undefined) throw loadFailure;
  try {
    const require = createRequire(import.meta.url);
    const loaded = require(ENGINE_PATH);
    // The CommonJS build exports CSL directly; a bundled build may nest it.
    const csl = loaded?.Engine !== undefined ? loaded : (loaded?.default ?? loaded);
    if (csl?.Engine === undefined) throw new Error('the vendored citeproc build exposes no Engine');
    engineModule = csl;
    return engineModule;
  } catch (error) {
    loadFailure = error;
    throw error;
  }
}

/**
 * Bundled en-US locale XML, read once.
 * @returns {string} the locale XML.
 */
export function defaultLocaleXml() {
  if (localeXml === undefined) localeXml = readFileSync(LOCALE_PATH, 'utf8');
  return localeXml;
}

/**
 * Whether the engine can be loaded in this process.
 * @returns {{ available: boolean, error?: string }}
 */
export function engineStatus() {
  try {
    citeproc();
    return { available: true };
  } catch (error) {
    return { available: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Render a list of CSL records with a CSL style.
 *
 * The two-step call order matters: citeproc only emits a bibliography for items
 * registered through `updateItems`, so a run that skips it returns an empty
 * entry array with no error.
 *
 * @param {object[]} records CSL-JSON records.
 * @param {{
 *   styleXml: string,
 *   localeXml?: string,
 *   styleId?: string,
 *   lang?: string,
 *   keepOrder?: boolean,
 * }} options
 * @returns {{
 *   entries: Array<{ index: number, text: string, title: string }>,
 *   bibliography: string,
 *   citation: string,
 *   kind: string,
 *   warnings: string[],
 * }}
 */
export function renderWithCsl(records, options) {
  const CSL = citeproc();
  const {
    styleXml,
    localeXml: locale = defaultLocaleXml(),
    styleId = 'style',
    lang = 'en-US',
    keepOrder = false,
  } = options ?? {};
  if (typeof styleXml !== 'string' || !styleXml.includes('<style')) {
    throw new Error('renderWithCsl needs CSL style XML');
  }
  if (styleXml.includes('independent-parent') && !styleXml.includes('<citation')) {
    throw new Error('a dependent CSL style carries no template; resolve its parent first');
  }

  // citeproc keys items by id and hands the same object back when asked, so the
  // records are indexed once and the originals are left untouched.
  const byId = new Map();
  const list = (Array.isArray(records) ? records : []).filter((record) => record !== null && typeof record === 'object');
  list.forEach((record, position) => byId.set(String(position + 1), { ...record, id: String(position + 1) }));

  const warnings = [];
  const sys = {
    retrieveLocale: () => locale,
    retrieveItem: (id) => byId.get(String(id)) ?? null,
  };
  const engine = new CSL.Engine(sys, styleXml, lang);
  engine.setOutputFormat('text');
  engine.opt.development_extensions.wrap_url_and_doi = true;

  const ids = [...byId.keys()];
  engine.updateItems(ids);
  const result = engine.makeBibliography();
  if (result === false || result === null) throw new Error('the CSL style produced no bibliography');
  if (Array.isArray(result[2]) && result[2].length > 0) warnings.push(...result[2].map((entry) => String(entry)));

  const raw = Array.isArray(result[1]) ? result[1] : [];
  const entries = raw.map((text, position) => {
    const record = list[position] ?? {};
    return {
      index: position + 1,
      text: String(text).replace(/\s+/g, ' ').trim(),
      title: typeof record.title === 'string' ? record.title : '',
    };
  });
  if (keepOrder === true) {
    /* citeproc already sorts the way the style demands; keepOrder is a no-op
       kept in the signature so callers can share one options object. */
  }

  let citation = '';
  try {
    const cluster = engine.makeCitationCluster(list.map((_, position) => ({ id: String(position + 1) })));
    citation = String(cluster).replace(/\s+/g, ' ').trim();
  } catch (error) {
    warnings.push(`inline citation unavailable: ${error instanceof Error ? error.message : String(error)}`);
  }

  // Map the sorted bibliography back to its records, so a caller can cite a
  // subset by its printed entry number. citeproc reports the item ids in the
  // bibliography parameters; fall back to input order when it does not.
  const entryIds = Array.isArray(result[0]?.entry_ids) && result[0].entry_ids.length === list.length
    ? result[0].entry_ids.map((id) => String(id))
    : list.map((_, position) => String(position + 1));
  const orderedRecords = entryIds.map((id) => byId.get(id)).filter((record) => record !== undefined);

  return {
    styleId,
    entries,
    bibliography: entries.map((entry) => entry.text).join('\n'),
    citation,
    records: orderedRecords,
    kind: engine.bibliography?.independent?.sortedByNumber === true ? 'numeric' : 'author-date',
    warnings,
  };
}
