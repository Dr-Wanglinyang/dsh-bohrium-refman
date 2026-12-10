/**
 * The `/bohrium-refman` RPC endpoint table.
 *
 * This is the only DSH-facing part of the Web panel: it speaks the Connection
 * RPC wire envelope and forwards to the same `lib/` core the six agent tools
 * already use. Nothing here re-implements a capability — every endpoint calls
 * the existing core function, so the panel and the tools can never disagree.
 *
 * Wire rules (matching every other DSH RPC channel):
 *
 * - success → `{ ok: true, value }`;
 * - failure → `{ ok: false, error: { code, message, details } }`;
 * - the handler never throws and never rejects;
 * - an unknown endpoint → `code: 'bad-request'`.
 *
 * Scope note, deliberately narrow. Both local applications are read-only to
 * this plugin: Zotero exposes a read API only, and EndNote has no local API at
 * all, so its `.enl` file is opened read-only. There is no endpoint that writes
 * back into either library, and none that claims bidirectional sync.
 *
 * @module dsh-bohrium-refman/lib/service
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { checkRecords } from './check.js';
import { engineStatus } from './citeproc.js';
import { discoverLibraries, findLibrary, readLibrary } from './enl.js';
import { discoverEnsStyles, findEnsStyle } from './ens.js';
import { fromBibtex, fromCslJson, fromEndnoteXml, fromRis } from './formats.js';
import { cleanDoi, detectIdentifier, hasContent, normalizeRecord } from './model.js';
import { buildPack, writePack } from './pack.js';
import { dedupeRecords, detectReferences, parseReferences } from './parse.js';
import {
  appendToCollection, dataDir, deleteCollection, listCollections, loadCollection, resolveRecords,
} from './store.js';
import {
  fromArxiv, fromPubmedId, resolveDoiAcrossSources, searchCrossref, searchOpenAlex,
} from './sources.js';
import { formatBibliography, formatCitation, listStyles } from './styles.js';
import { catalog, cslIndex, cslSlugForSelector, endnoteWebStyles, localCslStyles, matchEnsToCsl, styleXml } from './stylelib.js';
import { mergeRecords, verifyRecords } from './verify.js';
import { listZoteroCollections, readZoteroLibrary, zoteroStatus } from './zotero.js';
import {
  authorize as zoteroAuthorize, forgetKey as zoteroForgetKey, storeKey as zoteroStoreKey,
  writeRecords as zoteroWriteRecords, writeStatus as zoteroWriteStatus,
} from './zotero-write.js';

/** The single channel this plugin owns. */
export const CHANNEL = '/bohrium-refman';

/** Largest record array the panel may hand back in one call. */
const MAX_INLINE_RECORDS = 2_000;

/**
 * Build an Error carrying an RPC error code, so the dispatcher maps it onto the
 * failure envelope instead of degrading it to `internal`.
 *
 * @param {'bad-request'|'unsupported'|'not-found'|'internal'} code
 * @param {string} message
 * @param {object} [details]
 * @returns {Error & { code: string, details: object }}
 */
function rpcError(code, message, details) {
  const error = new Error(message);
  error.code = code;
  error.details = details !== null && typeof details === 'object' ? details : {};
  return error;
}

/** A logger that cannot throw, so logging never breaks an endpoint. */
function safeLogger(logger) {
  const call = (level) => (...args) => {
    try {
      const fn = logger?.[level];
      if (typeof fn === 'function') fn(...args);
    } catch {
      /* never let logging fail an RPC call */
    }
  };
  return { debug: call('debug'), info: call('info'), warn: call('warn'), error: call('error') };
}

/** Coerce an unknown payload into a plain object. */
function payloadOf(payload) {
  return payload !== null && typeof payload === 'object' ? payload : {};
}

/** A trimmed string field, or `fallback` when absent or blank. */
function text(value, fallback = '') {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
}

/** A positive integer field, or `fallback`. */
function count(value, fallback) {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/**
 * Resolve records from a payload that may carry a stored collection, inline
 * records, or both. Inline records win when present, so the panel can preview an
 * unsaved list without writing it first.
 *
 * @param {object} payload
 * @returns {Promise<{ records: object[], origin: object }>}
 */
async function recordsOf(payload) {
  const inline = Array.isArray(payload.records) ? payload.records.slice(0, MAX_INLINE_RECORDS) : [];
  if (inline.length > 0) {
    const records = inline.map(normalizeRecord).filter(hasContent);
    if (records.length === 0) {
      throw rpcError('bad-request', 'the supplied records carry no citation data', { field: 'records' });
    }
    return { records, origin: { kind: 'inline', count: records.length } };
  }
  const collection = text(payload.collection);
  if (collection === '') {
    throw rpcError('bad-request', 'give either a "collection" or an array of "records"', { field: 'collection' });
  }
  let resolved;
  try {
    resolved = await resolveRecords({ collection, records: [] });
  } catch (error) {
    // `loadCollection` throws when the name is unknown; the panel needs a
    // not-found it can render, not a generic internal failure.
    throw rpcError('not-found', `no collection named "${collection}"`, { collection });
  }
  if (resolved.records.length === 0) {
    throw rpcError('not-found', `collection "${collection}" is empty`, { collection });
  }
  return { records: resolved.records, origin: { kind: 'collection', collection, count: resolved.records.length } };
}

/** The year of a CSL record, or `''`. */
function yearOfRecord(record) {
  const parts = record?.issued?.['date-parts'];
  const first = Array.isArray(parts) ? parts[0] : undefined;
  const year = Array.isArray(first) ? first[0] : undefined;
  return year === undefined || year === null ? '' : String(year);
}

/** A compact per-record line for the panel's record lists. */
function briefRecord(record) {
  const authors = Array.isArray(record.author) ? record.author : [];
  const first = authors[0];
  let author = '';
  if (first !== undefined && first !== null && typeof first === 'object') {
    const literal = text(first.literal);
    author = literal !== '' ? literal : `${text(first.family)} ${text(first.given)}`.trim();
  }
  return {
    id: text(record.id),
    title: text(record.title, '(untitled)'),
    author: authors.length > 1 && author !== '' ? `${author} et al.` : author,
    container: text(record['container-title']),
    year: yearOfRecord(record),
    doi: cleanDoi(record.DOI),
    type: text(record.type, 'article-journal'),
    citation: citationLine(record),
  };
}

/**
 * A one-line, model-readable citation for a record, for the `@` draft-reference
 * menu and its serialization. Kept deliberately plain so a citation inserted
 * into the composer reads naturally to the agent.
 * @param {object} record CSL record.
 * @returns {string}
 */
function citationLine(record) {
  const authors = (Array.isArray(record.author) ? record.author : [])
    .map((person) => {
      const literal = text(person?.literal);
      if (literal !== '') return literal;
      const family = text(person?.family);
      const given = text(person?.given);
      return given === '' ? family : `${family} ${given}`;
    })
    .filter((name) => name !== '');
  const year = yearOfRecord(record);
  const title = text(record.title);
  const container = text(record['container-title']);
  const doi = cleanDoi(record.DOI);

  const parts = [];
  if (authors.length > 0) parts.push(authors.length > 3 ? `${authors[0]} et al.` : authors.join(', '));
  parts.push(year === '' ? '(n.d.)' : `(${year})`);
  if (title !== '') parts.push(`${title}.`);
  if (container !== '') parts.push(`${container}.`);
  if (doi !== undefined) parts.push(`doi:${doi}`);
  return parts.join(' ');
}

/** Whether a record's searchable fields contain a lower-cased query. */
function matchesQuery(record, needle) {
  if (needle === '') return true;
  const authors = Array.isArray(record.author) ? record.author : [];
  const hay = [
    record.title,
    record['container-title'],
    record.DOI,
    record.id,
    ...authors.map((person) => `${person?.family ?? ''} ${person?.given ?? ''} ${person?.literal ?? ''}`),
  ]
    .filter((value) => typeof value === 'string' && value.trim() !== '')
    .join('\n')
    .toLowerCase();
  return hay.includes(needle);
}

/**
 * Resolve a CSL slug into the `{ xml, title, slug }` bag `formatBibliography`
 * and `writePack` both take. Returns `undefined` for the built-in style ids, so
 * a caller that passes `style: 'apa'` still renders through the built-in path.
 *
 * @param {string} slug
 * @param {{ signal?: AbortSignal, refresh?: boolean }} [options]
 * @returns {Promise<{ xml: string, title: string, slug: string, parent?: string } | undefined>}
 */
async function cslFor(slug, options = {}) {
  const want = text(slug);
  if (want === '') return undefined;
  if (!want.startsWith('csl:') && listStyles().some((style) => style.id === want)) return undefined;
  // A panel that loaded before the catalog published `value` still sends the
  // EndNote selector `ens:<slug>`, which names no style file. Resolve it to the
  // CSL style it matched rather than failing a call that used to work.
  const legacy = cslSlugForSelector(want);
  const bare = legacy !== ''
    ? legacy
    : (want.startsWith('csl:') ? want.slice(4) : want);
  try {
    return await styleXml(bare, options);
  } catch (error) {
    // A style that cannot be fetched is a user-visible choice problem, not an
    // internal fault: report it as not-found so the panel can say which slug.
    throw rpcError('not-found', `style "${bare}" is not available: ${error instanceof Error ? error.message : String(error)}`, { slug: bare });
  }
}

/**
 * Whether a record list reads as Chinese, decided from the records themselves.
 *
 * The pack's README and CSV headers are written in the records' own language —
 * a Chinese bibliography gets Chinese instructions — so the export panel
 * carries no language switch. A record counts as Chinese when its title or any
 * container title holds CJK, and the majority decides.
 *
 * @param {object[]} records
 * @returns {boolean}
 */
function recordsAreChinese(records) {
  const list = Array.isArray(records) ? records : [];
  if (list.length === 0) return false;
  let chinese = 0;
  let judged = 0;
  for (const record of list) {
    const title = text(record?.title);
    const container = text(record?.['container-title']);
    const sample = `${title} ${container}`;
    if (sample.trim() === '') continue;
    judged += 1;
    if (/[\u3400-\u9fff]/.test(sample)) chinese += 1;
  }
  return judged > 0 && chinese * 2 > judged;
}

/**
 * The endpoint table. Each entry receives the parsed payload and a context bag
 * `{ signal }`, and returns the value that goes on the wire.
 *
 * @param {{ log: ReturnType<typeof safeLogger> }} deps
 * @returns {Record<string, (payload: object, ctx: { signal?: AbortSignal }) => Promise<object>>}
 */
function createEndpoints({ log }) {
  return {
    /* ---------------------------------------------------------- shared ---- */

    /** Cheap probe: is the host half alive, and what can it do? */
    async ping() {
      return {
        ok: true,
        channel: CHANNEL,
        dataDir: dataDir(),
        capabilities: {
          format: true,
          lookup: true,
          export: true,
          parse: true,
          check: true,
          detect: true,
          styles: {
            builtin: true,
            endnote: true,
            csl: true,
            engine: engineStatus().available,
          },
          zotero: { read: true, write: true },
          endnote: { read: true, write: false },
        },
      };
    },

    /**
     * The citation-style catalog: built-ins, EndNote `.ens` files on this
     * machine, local CSL files and the official CSL repository, merged and
     * filtered by one search string. Offline the index falls back to its cache
     * and the catalog still returns whatever is local.
     */
    async styles(payload, ctx) {
      const query = text(payload.query);
      const limit = count(payload.limit, 300);
      const refresh = payload.refresh === true;
      const sources = Array.isArray(payload.sources) && payload.sources.length > 0
        ? payload.sources.map((source) => text(source)).filter((source) => source !== '')
        : undefined;
      const ens = discoverEnsStyles();
      const index = await cslIndex({ signal: ctx?.signal, refresh });
      // EndNote's online style finder, fetched alongside the CSL index so a
      // journal search reaches both repositories in one round trip.
      const web = query === ''
        ? { entries: [], source: 'none', fetchedAt: null }
        : await endnoteWebStyles({ signal: ctx?.signal, refresh });
      const rows = catalog({
        query,
        sources,
        limit,
        ensStyles: ens.styles,
        ensWebStyles: web.entries,
        cslEntries: index.entries,
      });
      return {
        styles: listStyles(),
        catalog: rows,
        total: rows.length,
        engine: engineStatus(),
        index: { source: index.source, fetchedAt: index.fetchedAt, count: index.entries.length, error: index.error },
        endnote: { count: ens.styles.length, dirs: ens.dirs },
        endnoteWeb: { source: web.source, fetchedAt: web.fetchedAt, count: web.entries.length, error: web.error },
        query,
      };
    },

    /**
     * Rebuild the style index from the official repository. Slow and online
     * only, so it is a separate explicit action rather than part of `styles`.
     */
    async stylesRefresh(payload, ctx) {
      const index = await cslIndex({ signal: ctx?.signal, refresh: true });
      if (index.source !== 'network' && index.entries.length === 0) {
        throw rpcError('internal', `could not load the CSL index: ${index.error ?? 'unknown error'}`);
      }
      return { index: { source: index.source, fetchedAt: index.fetchedAt, count: index.entries.length, error: index.error } };
    },

    /** One style's metadata and whether it is renderable, for the picker. */
    async styleInfo(payload, ctx) {
      const slug = text(payload.slug);
      if (slug === '') throw rpcError('bad-request', 'missing "slug"', { field: 'slug' });
      const builtin = listStyles().find((style) => style.id === slug || style.id === slug.replace(/^csl:/, ''));
      if (builtin !== undefined && !slug.startsWith('csl:')) {
        return { slug, title: builtin.title, parent: '', renderable: true, source: 'builtin' };
      }
      try {
        const style = await cslFor(slug, { signal: ctx?.signal });
        return {
          slug,
          title: style?.title ?? '',
          parent: style?.parent ?? '',
          renderable: style !== undefined,
          source: style?.parent === undefined ? 'csl' : 'csl (dependent)',
        };
      } catch (error) {
        return {
          slug,
          title: '',
          parent: '',
          renderable: false,
          source: 'csl',
          error: error instanceof Error ? error.message : String(error),
        };
      }
    },

    /**
     * What one EndNote `.ens` file can be turned into. The panel asks this when
     * a style is picked, because 64 of this machine's 518 styles have no CSL
     * counterpart at all and saying so is the point.
     */
    async ensStyleInfo(payload, ctx) {
      const want = text(payload.name) || text(payload.slug);
      if (want === '') throw rpcError('bad-request', 'missing "name"', { field: 'name' });
      const found = findEnsStyle(want, discoverEnsStyles().styles);
      if (found === undefined) throw rpcError('not-found', `no EndNote style named "${want}"`, { field: 'name' });
      const index = await cslIndex({ signal: ctx?.signal });
      const match = matchEnsToCsl(found, index.entries);
      const local = localCslStyles().find((style) => style.slug === found.slug);
      const slug = match?.entry?.slug ?? local?.slug ?? '';
      return {
        name: found.name,
        slug: found.slug,
        shortTitle: found.shortTitle,
        category: found.category,
        publisher: found.publisher,
        file: found.file,
        csl: slug,
        value: slug === '' ? '' : `csl:${slug}`,
        cslTitle: match?.entry?.title ?? local?.title ?? '',
        score: match?.score ?? (local === undefined ? 0 : 1),
        matchedBy: match?.matchedBy ?? (local === undefined ? '' : 'local CSL file'),
        renderable: slug !== '',
        note: slug === ''
          ? 'no CSL counterpart: this style cannot be rendered, so pick another style or write a custom template'
          : (match !== undefined && match.score < 0.85 ? 'approximate CSL counterpart' : ''),
      };
    },

    /** Named reference collections stored on this machine. */
    async collections() {
      return { collections: await listCollections(), dataDir: dataDir() };
    },

    /** Load one collection's records for the panel's list. */
    async collection(payload) {
      const name = text(payload.name);
      if (name === '') throw rpcError('bad-request', 'missing "name"', { field: 'name' });
      let loaded;
      try {
        loaded = await loadCollection(name);
      } catch (error) {
        throw rpcError('not-found', `no collection named "${name}"`, { collection: name });
      }
      const records = loaded.records ?? [];
      return {
        name: loaded.name ?? name,
        updatedAt: loaded.updatedAt,
        count: records.length,
        records: records.map(briefRecord),
      };
    },

    /**
     * Search every stored collection for records matching a query. This is the
     * local half of the `@` draft-reference menu: fast, no network, and it never
     * invents a record — a match is something the user already stored.
     */
    async search(payload) {
      const query = text(payload.query).trim();
      const limit = count(payload.limit, 8);
      if (query === '') return { query: '', count: 0, records: [] };
      const needle = query.toLowerCase();
      const collections = await listCollections();
      const matches = [];
      const seen = new Set();
      for (const collection of collections) {
        let loaded;
        try {
          loaded = await loadCollection(collection.name);
        } catch {
          continue;
        }
        for (const record of loaded.records ?? []) {
          if (!matchesQuery(record, needle)) continue;
          const key = cleanDoi(record.DOI) ?? record.title ?? record.id;
          if (key !== undefined && seen.has(key)) continue;
          seen.add(key);
          matches.push({ ...briefRecord(record), collection: collection.name, citation: citationLine(record) });
          if (matches.length >= limit) return { query, count: matches.length, records: matches };
        }
      }
      return { query, count: matches.length, records: matches };
    },

    /**
     * Free-text bibliographic search across Crossref and OpenAlex, for the
     * "search online" action of the `@` menu. Returns candidates and the best
     * candidate's citation; the heavy part runs only on an explicit pick, never
     * on keystroke.
     */
    async searchOnline(payload, ctx) {
      const query = text(payload.query).trim();
      if (query === '') throw rpcError('bad-request', 'missing "query"', { field: 'query' });
      const signal = ctx?.signal;
      const [crossref, openalex] = await Promise.allSettled([
        searchCrossref(query, { rows: 3, signal }),
        searchOpenAlex(query, { rows: 3, signal }),
      ]);
      const byId = new Map();
      const failures = [];
      for (const [settled, source] of [[crossref, 'crossref'], [openalex, 'openalex']]) {
        if (settled.status === 'rejected') {
          failures.push({ source, message: String(settled.reason?.message ?? settled.reason).slice(0, 120) });
          continue;
        }
        for (const record of settled.value) {
          const key = cleanDoi(record.DOI) ?? record.id ?? record.title;
          if (key === undefined || byId.has(key)) continue;
          byId.set(key, { ...record, sources: [record.source ?? source] });
        }
      }
      const candidates = [...byId.values()].slice(0, 5);
      return {
        query,
        count: candidates.length,
        candidates: candidates.map((record) => ({ ...briefRecord(record), citation: citationLine(record) })),
        citation: candidates.length > 0 ? citationLine(candidates[0]) : '',
        failures,
        note: candidates.length === 0 ? 'no online match found' : 'top candidate only; verify with ref_lookup',
      };
    },

    /** Reformat a list into a target style — the format module's one action. */
    async format(payload, ctx) {
      const { records, origin } = await recordsOf(payload);
      const style = text(payload.style, 'vancouver');
      const template = text(payload.template);
      // A `csl:` slug (or any non-built-in id) is fetched as CSL and rendered by
      // the engine; a built-in id stays on the offline formatter.
      const csl = await cslFor(style, { signal: ctx?.signal });
      const bibliography = formatBibliography(records, {
        style,
        template: template === '' ? undefined : template,
        csl,
      });
      const preview = count(payload.preview, 20);
      return {
        style: bibliography.style,
        styleTitle: bibliography.styleTitle,
        kind: bibliography.kind,
        count: bibliography.entries.length,
        bibliography: bibliography.bibliography,
        entries: bibliography.entries.slice(0, preview),
        records: (bibliography.records ?? records).map(briefRecord),
        inlineCitation: bibliography.citation,
        warnings: bibliography.warnings,
        origin,
      };
    },

    /**
     * Render the inline citation for a chosen subset of a collection — the
     * format module's "pick entries, cite them together" action. Numeric styles
     * cite the printed entry numbers, author-date styles cite the entries' own
     * author and year.
     */
    async citation(payload, ctx) {
      const { records } = await recordsOf(payload);
      const style = text(payload.style, 'vancouver');
      const template = text(payload.template);
      const indices = Array.isArray(payload.indices)
        ? payload.indices.map((value) => Number(value)).filter((n) => Number.isInteger(n) && n > 0)
        : [];
      if (indices.length === 0) throw rpcError('bad-request', 'give "indices" to cite', { field: 'indices' });
      const csl = await cslFor(style, { signal: ctx?.signal });
      const bibliography = formatBibliography(records, {
        style,
        template: template === '' ? undefined : template,
        csl,
      });
      const ordered = Array.isArray(bibliography.records) && bibliography.records.length === bibliography.entries.length
        ? bibliography.records
        : records;
      const selected = indices.map((index) => ordered[index - 1]).filter((record) => record !== undefined);
      const inlineCitation = csl === undefined
        ? formatCitation(selected, { style, numbers: bibliography.kind === 'numeric' ? indices : undefined })
        : formatBibliography(selected, { style, template: template === '' ? undefined : template, csl }).citation;
      return {
        style: bibliography.style,
        kind: bibliography.kind,
        indices: indices.slice().sort((a, b) => a - b),
        count: selected.length,
        inlineCitation,
      };
    },

    /* ---------------------------------------------------------- lookup ---- */

    /**
     * Resolve one identifier against the authoritative sources and read back a
     * compact record. Uses the same core resolvers as the `ref_lookup` tool; the
     * panel only needs the summary, so nothing here rebuilds the tool's report.
     */
    async lookup(payload, ctx) {
      const identifier = text(payload.identifier);
      if (identifier === '') throw rpcError('bad-request', 'missing "identifier"', { field: 'identifier' });
      const detected = detectIdentifier(identifier);
      const signal = ctx?.signal;

      const finish = async (record, kind, sources, conflicts, missing) => {
        const out = {
          identifier: detected.value,
          kind,
          count: 1,
          records: [briefRecord(record)],
          citation: citationLine(record),
          sources,
          conflicts,
          missing,
        };
        const into = text(payload.into);
        if (into !== '') {
          const saved = await appendToCollection(into, [record]);
          out.saved = { collection: into, added: saved.added, total: saved.total, skipped: saved.skipped };
        }
        return out;
      };

      if (detected.kind === 'doi') {
        const { records, failures } = await resolveDoiAcrossSources(detected.value, { signal });
        if (records.length === 0) {
          throw rpcError('not-found', `no authoritative source resolved DOI ${detected.value}`, { failures });
        }
        const merged = mergeRecords(records);
        return finish(merged.record, detected.kind, merged.sources, merged.conflicts.length, merged.missing);
      }

      const single = detected.kind === 'pmid'
        ? await fromPubmedId(detected.value, { signal })
        : detected.kind === 'arxiv'
          ? await fromArxiv(detected.value, { signal })
          : null;
      if (single === null) {
        throw rpcError('unsupported', `identifier kind "${detected.kind}" is not resolvable here; supply a DOI, PMID or arXiv id`, {
          kind: detected.kind,
        });
      }
      const merged = mergeRecords([single]);
      return finish(merged.record, detected.kind, merged.sources, 0, merged.missing);
    },

    /* ----------------------------------------------------- parse / check ---- */

    /**
     * Split a pasted reference list into records, without touching the network.
     * This is the first half of the panel's "check a list" tab: the text goes in,
     * a countable list comes back, and the user sees what was read before
     * anything is looked up. A whole document is fine too — the reference list
     * is located and split, so a manuscript pasted straight in needs no manual
     * extraction.
     */
    async parse(payload) {
      const text_ = text(payload.text);
      if (text_.trim() === '') throw rpcError('bad-request', 'missing "text"', { field: 'text' });
      const referenceText = detectReferences(text_);
      const records = parseReferences(referenceText);
      const collapsed = payload.dedupe === false ? { records, merged: 0 } : dedupeRecords(records);
      const list = collapsed.records;
      const noTitle = list.filter((record) => typeof record.title !== 'string' || record.title.trim() === '').length;
      const noYear = list.filter((record) => yearOfRecord(record) === undefined).length;
      const withDoi = list.filter((record) => cleanDoi(record.DOI) !== undefined).length;
      const detected = referenceText.trim() !== text_.trim();
      return {
        parsed: records.length,
        deduped: collapsed.merged,
        count: list.length,
        withDoi,
        withoutTitle: noTitle,
        withoutYear: noYear,
        detected,
        ...(detected ? { referenceText } : {}),
        records: list.map(briefRecord),
      };
    },

    /**
     * Find and read the reference list out of a whole document, and save it into
     * a collection so the check page fills itself. This is the panel's
     * auto-detection: a generated or pasted manuscript goes in, the bibliography
     * is located and split, and the entries land in the list the user confirms.
     * Nothing is looked up yet — verifying still waits for the button.
     */
    async detect(payload) {
      const text_ = text(payload.text);
      if (text_.trim() === '') throw rpcError('bad-request', 'missing "text"', { field: 'text' });
      const referenceText = detectReferences(text_);
      const records = parseReferences(referenceText);
      const collapsed = payload.dedupe === false ? { records, merged: 0 } : dedupeRecords(records);
      const list = collapsed.records;
      const out = {
        detected: referenceText.trim() !== text_.trim(),
        referenceText,
        parsed: records.length,
        deduped: collapsed.merged,
        count: list.length,
        records: list.map(briefRecord),
      };
      const into = text(payload.into);
      if (into !== '' && list.length > 0) {
        const saved = await appendToCollection(into, list);
        out.saved = { collection: into, added: saved.added, total: saved.total, skipped: saved.skipped };
      }
      return out;
    },

    /**
     * Check a pasted list against the authoritative sources. The outcomes and the
     * summary are the point — the panel shows one verdict per entry, and the
     * `dead-doi` count is the fabrication signal.
     */
    async check(payload, ctx) {
      const text_ = text(payload.text);
      const inline = Array.isArray(payload.records) ? payload.records : [];
      if (text_.trim() === '' && inline.length === 0) {
        throw rpcError('bad-request', 'give "text" or "records" to check', { field: 'text' });
      }
      const referenceText = text_.trim() === '' ? '' : detectReferences(text_);
      const records = inline.length > 0
        ? inline.map((record) => normalizeRecord(record))
        : parseReferences(referenceText);
      const collapsed = payload.dedupe === false ? { records, merged: 0 } : dedupeRecords(records);
      const checked = await checkRecords(collapsed.records, {
        signal: ctx?.signal,
        limit: payload.limit === undefined ? undefined : count(payload.limit, 25),
        checkTitleMatches: payload.checkTitleMatches !== false,
      });
      const out = {
        parsed: records.length,
        deduped: collapsed.merged,
        count: checked.records.length,
        detected: referenceText.trim() !== text_.trim(),
        summary: checked.summary,
        report: checked.report,
        outcomes: checked.outcomes.map((outcome) => ({
          ...outcome,
          title: outcome.title === undefined ? undefined : String(outcome.title).slice(0, 120),
        })),
        records: checked.records.map(briefRecord),
      };
      const into = text(payload.into);
      if (into !== '' && checked.records.length > 0) {
        const saved = await appendToCollection(into, checked.records);
        out.saved = { collection: into, added: saved.added, total: saved.total, skipped: saved.skipped };
      }
      return out;
    },

    /* ---------------------------------------------------- import text ---- */

    /**
     * Parse raw reference-file text — a `.bib`/`.ris`/`.enw`/`.csl` file the
     * file previewer just opened — into records, and optionally save them. This
     * is the same sniffing the `ref_import` tool uses, exposed over the channel
     * so the previewer never re-implements it.
     */
    async importText(payload) {
      const content = text(payload.text);
      if (content.trim() === '') throw rpcError('bad-request', 'missing "text"', { field: 'text' });
      const name = text(payload.name);
      const parsed = sniffReferenceText(content, name);
      if (parsed.format === 'unknown') {
        throw rpcError('unsupported', 'unrecognised reference format; supported: .ris, .bib, .xml (EndNote), .json (CSL-JSON).', { name });
      }
      const records = parsed.records.map((record) => normalizeRecord(record)).filter((record) => hasContent(record));
      const out = {
        format: parsed.format,
        name,
        count: records.length,
        records: records.map(briefRecord),
      };
      const into = text(payload.into);
      if (into !== '' && records.length > 0) {
        const saved = await appendToCollection(into, records);
        out.saved = { collection: into, added: saved.added, total: saved.total, skipped: saved.skipped };
      }
      return out;
    },

    /* ---------------------------------------------------------- zotero ---- */

    /**
     * Zotero's reachability. Documents the one prerequisite the plugin cannot
     * satisfy itself: the user must enable the local API in Settings > Advanced.
     */
    async zoteroStatus(payload, ctx) {
      const status = await zoteroStatus({ signal: ctx?.signal });
      const write = await zoteroWriteStatus();
      return {
        ...status,
        canRead: status.available === true,
        canWrite: status.available === true && write.authorized,
        authorized: write.authorized,
        remembered: write.remembered,
        appName: write.appName,
        writeNote: write.authorized
          ? 'A Zotero authorization is stored; records can be written back.'
          : 'Writing needs a one-time Zotero authorization — approve the dialog once with "Always Allow".',
      };
    },

    /** Mint a local API key. Only the user can answer Zotero's dialog. */
    async zoteroAuthorize(payload, ctx) {
      let auth;
      try {
        auth = await zoteroAuthorize({ appName: text(payload.appName) || undefined, signal: ctx?.signal });
      } catch (error) {
        if (error?.code === 'server-id') throw rpcError('bad-request', error.message, { remedy: 'retry' });
        throw rpcError('internal', error instanceof Error ? error.message : String(error));
      }
      if (auth.remember) await zoteroStoreKey({ key: auth.key, appName: auth.appName, remember: true });
      return {
        authorized: true,
        remembered: auth.remember,
        note: auth.remember
          ? 'Zotero will keep this authorization, so later writes need no dialog.'
          : 'Zotero granted a single-use key: the next write will ask again. Choose "Always Allow" to avoid that.',
      };
    },

    /** Forget the stored Zotero authorization. */
    async zoteroForget() {
      await zoteroForgetKey();
      return { authorized: false };
    },

    /** Write a collection (or inline records) into the user's Zotero library. */
    async zoteroWrite(payload, ctx) {
      const { records: source } = await recordsOf(payload);
      if (source.length === 0) throw rpcError('bad-request', 'nothing to write: no records resolved from the request', { field: 'collection' });
      try {
        const written = await zoteroWriteRecords(source, {
          key: text(payload.key) || undefined,
          collection: text(payload.targetCollection) || undefined,
          signal: ctx?.signal,
        });
        return {
          ...written,
          total: source.length,
          origin: payload.collection !== undefined ? { collection: text(payload.collection) } : undefined,
          note: `${written.written} of ${source.length} records written to Zotero.`,
        };
      } catch (error) {
        if (error?.code === 'authorize-required') {
          throw rpcError('unsupported', error.message, { remedy: 'zoteroAuthorize' });
        }
        if (error?.code === 'reauthorize') {
          throw rpcError('unsupported', error.message, { remedy: 'zoteroAuthorize' });
        }
        throw rpcError('internal', error instanceof Error ? error.message : String(error));
      }
    },

    /** Zotero collections, each with its item count. */
    async zoteroCollections(payload, ctx) {
      const status = await zoteroStatus({ signal: ctx?.signal });
      if (status.available !== true) {
        throw rpcError('unsupported', status.error ?? status.note ?? 'Zotero is not reachable', { remedy: 'enableLocalApi' });
      }
      return { collections: await listZoteroCollections({ signal: ctx?.signal }) };
    },

    /** Read Zotero records, optionally into a refman collection. */
    async zoteroRead(payload, ctx) {
      const read = await readZoteroLibrary({
        collection: text(payload.collection),
        query: text(payload.query),
        limit: count(payload.limit, 500),
        signal: ctx?.signal,
      });
      const out = {
        scope: `Zotero, ${read.scope}`,
        total: read.total,
        returned: read.records.length,
        skipped: read.skipped ?? 0,
        records: read.records.map(briefRecord),
      };
      const into = text(payload.into);
      if (into !== '' && read.records.length > 0) {
        const saved = await appendToCollection(into, read.records);
        out.saved = { collection: into, added: saved.added, total: saved.total };
      }
      return out;
    },

    /* --------------------------------------------------------- endnote ---- */

    /** EndNote libraries on disk, with record counts and read status. */
    async endnoteLibraries() {
      const libraries = await discoverLibraries();
      return { libraries };
    },

    /** Read one EndNote library, optionally into a refman collection. */
    async endnoteRead(payload) {
      const library = await findLibrary(text(payload.library), await discoverLibraries());
      if (library.readable !== true) {
        throw rpcError('unsupported', `EndNote library ${library.name} could not be read: ${library.error ?? 'unknown error'}`, {
          library: library.name,
        });
      }
      const read = await readLibrary(library.file, {
        limit: count(payload.limit, 500),
        query: text(payload.query),
        includeTrashed: payload.includeTrashed === true,
      });
      const out = {
        library: library.name,
        source: library.source,
        total: read.total,
        returned: read.records.length,
        skipped: read.skipped ?? 0,
        records: read.records.map(briefRecord),
      };
      const into = text(payload.into);
      if (into !== '' && read.records.length > 0) {
        const saved = await appendToCollection(into, read.records);
        out.saved = { collection: into, added: saved.added, total: saved.total };
      }
      return out;
    },

    /* ------------------------------------------------------ sync status ---- */

    /**
     * The sync-status module. Reports what each side can actually do — this is a
     * status readout, not a two-way sync: neither library is ever written to.
     */
    async syncStatus(payload, ctx) {
      const [zotero, libraries] = await Promise.all([
        zoteroStatus({ signal: ctx?.signal }),
        discoverLibraries(),
      ]);
      const write = await zoteroWriteStatus();
      const readable = libraries.filter((library) => library.readable === true);
      const stored = await listCollections();
      return {
        direction: write.authorized ? 'read and write (Zotero)' : 'read-only (until Zotero is authorized)',
        note: 'Zotero can be written back to once you approve one authorization. EndNote is read from disk and written to via an exported pack.',
        zotero: {
          running: zotero.running === true,
          available: zotero.available === true,
          version: zotero.version,
          items: zotero.items,
          error: zotero.error,
          readable: zotero.available === true,
          writable: write.authorized,
          authorized: write.authorized,
          remedy: zotero.available === true ? undefined : 'Enable the local API in Zotero: Settings > Advanced.',
        },
        endnote: {
          installed: libraries.length > 0,
          libraries: libraries.length,
          readable: readable.length,
          records: readable.reduce((sum, library) => sum + library.records, 0),
          withDoi: readable.reduce((sum, library) => sum + (library.withDoi ?? 0), 0),
          lockedFallback: readable.filter((library) => library.source === 'shadow').length,
        },
        local: { collections: stored.length, dataDir: dataDir() },
      };
    },

    /* ---------------------------------------------------------- folder ---- */

    /**
     * List a directory's subdirectories for the export folder picker. An empty
     * path lists the machine's drives (Windows) or the filesystem root, so the
     * picker starts somewhere real and the user navigates down from there.
     */
    /**
     * List a directory's subdirectories for the export folder picker. An empty
     * path lists the machine's drives (Windows) or the filesystem root, so the
     * picker starts somewhere real and the user navigates down from there. Each
     * entry carries a modification time so the picker can render a date column.
     */
    async listDirectory(payload) {
      const raw = text(payload.path);
      if (raw === '') {
        if (process.platform === 'win32') {
          return { path: '', parent: '', roots: true, dirs: listWindowsDrives() };
        }
        return { path: '/', parent: '', roots: true, dirs: [{ name: '/', path: '/', modified: '' }] };
      }
      const resolved = path.resolve(raw);
      let entries;
      try {
        entries = await fs.promises.readdir(resolved, { withFileTypes: true });
      } catch (error) {
        throw rpcError('not-found', `cannot read "${resolved}": ${error instanceof Error ? error.message : String(error)}`, { path: resolved });
      }
      const subdirs = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'));
      const dirs = await Promise.all(subdirs.map(async (entry) => {
        const full = path.join(resolved, entry.name);
        let modified = '';
        try {
          modified = (await fs.promises.stat(full)).mtime.toISOString();
        } catch {
          /* unreadable entry: leave the date blank */
        }
        return { name: entry.name, path: full, modified };
      }));
      dirs.sort((a, b) => a.name.localeCompare(b.name));
      const parentRaw = path.dirname(resolved);
      return { path: resolved, parent: parentRaw === resolved ? '' : parentRaw, roots: false, dirs };
    },

    /**
     * The user's common folders (Desktop, Documents, Downloads, …), resolved
     * against the home directory with both the English and Chinese shell names
     * tried, so the picker's navigation pane can offer them wherever they live.
     */
    async homeDirectories() {
      return { home: os.homedir(), locations: userLocations() };
    },

    /* ---------------------------------------------------------- export ---- */

    /** Write a metadata-only pack and report what landed. */
    async export(payload, ctx) {
      const { records: source, origin } = await recordsOf(payload);
      const name = text(payload.name, origin.collection ?? 'references');
      const style = text(payload.style, 'vancouver');
      // The pack's own prose follows the records: a list of Chinese references
      // gets Chinese instructions. Nothing is translated, so there is no switch.
      const locale = payload.locale === 'zh' || payload.locale === 'en'
        ? payload.locale
        : (recordsAreChinese(source) ? 'zh' : 'en');
      const outputDir = text(payload.outputDir) === ''
        ? path.join(dataDir(), 'exports', safeFolder(name))
        : path.resolve(text(payload.outputDir));

      const verify = payload.verify !== false;
      let records = source;
      let verification;
      if (verify) {
        verification = await verifyRecords(records, { signal: ctx?.signal });
        records = verification.records;
      }
      const packVerification = verification === undefined ? undefined : {
        verified: true,
        verifiedCount: verification.verified,
        unresolved: verification.unresolved,
        unverifiable: verification.unverifiable,
        corrections: verification.corrections,
      };

      const csl = await cslFor(style, { signal: ctx?.signal });
      const packInput = {
        records,
        name,
        style,
        locale,
        csl,
        outputDir,
      };
      const written = await writePack({
        ...packInput,
        zip: payload.zip !== false,
        verification: packVerification,
      });
      const built = buildPack({ ...packInput, verification: packVerification });
      return {
        dir: written.dir,
        zipPath: written.zipPath,
        recordCount: written.recordCount,
        style: written.style,
        styleTitle: written.styleTitle,
        styleSlug: csl?.slug ?? '',
        files: written.files.map((file) => ({ name: file.name, bytes: file.bytes })),
        stats: written.stats,
        manifest: built.files.find((file) => file.name === 'MANIFEST.json')?.data ?? '',
        verified: verify,
        verifiedCount: verification?.verified ?? 0,
        unresolved: verification?.unresolved ?? 0,
        unverifiable: verification?.unverifiable ?? 0,
        corrections: verification?.corrections ?? [],
        origin,
        note: `Metadata only, ${written.recordCount} records. Import refs.ris or refs.endnote.xml into either application.`,
      };
    },

    /* ------------------------------------------------------ collections ---- */

    /** Delete one stored collection. */
    async remove(payload) {
      const name = text(payload.name);
      if (name === '') throw rpcError('bad-request', 'missing "name"', { field: 'name' });
      const removed = await deleteCollection(name);
      if (removed.deleted !== true) throw rpcError('not-found', `no collection named "${name}"`, { collection: name });
      return { removed: true, name };
    },
  };
}

/** Sniff a reference file's format from its extension, then its contents. */
function sniffReferenceText(content, name) {
  const ext = typeof name === 'string' ? path.extname(name).toLowerCase() : '';
  if (ext === '.ris') return { format: 'ris', records: fromRis(content) };
  if (ext === '.bib' || ext === '.bibtex') return { format: 'bibtex', records: fromBibtex(content) };
  if (ext === '.xml' || ext === '.enw') return { format: 'endnote-xml', records: fromEndnoteXml(content) };
  if (ext === '.json' || ext === '.csl') return { format: 'csl-json', records: fromCslJson(content) };
  const head = content.trimStart();
  if (head.startsWith('TY  -')) return { format: 'ris', records: fromRis(content) };
  if (head.startsWith('@')) return { format: 'bibtex', records: fromBibtex(content) };
  if (/<records[\s>]/.test(content) || /<record>/.test(content)) return { format: 'endnote-xml', records: fromEndnoteXml(content) };
  if (head.startsWith('[') || head.startsWith('{')) return { format: 'csl-json', records: fromCslJson(content) };
  return { format: 'unknown', records: [] };
}

/** Folder-safe pack name, mirroring the tool's own rule. */
function safeFolder(name) {
  const cleaned = String(name ?? '').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-').replace(/^[.-]+|[.-]+$/g, '');
  return cleaned === '' ? 'references' : cleaned.slice(0, 60);
}

/**
 * Enumerate readable Windows drive roots (C:\ .. Z:\) by probing each with a
 * read. A missing or unreadable drive throws and is skipped, so only drives the
 * user can actually browse into are offered.
 */
function listWindowsDrives() {
  const drives = [];
  for (let code = 67; code <= 90; code += 1) {
    const root = `${String.fromCharCode(code)}:\\`;
    try {
      fs.readdirSync(root);
      drives.push({ name: root, path: root, modified: '' });
    } catch {
      /* missing, empty or unreadable drive */
    }
  }
  return drives;
}

/**
 * The home directory's well-known subfolders, whichever shell name they carry.
 * A folder that does not exist (e.g. OneDrive moved Documents) is omitted, so
 * the picker never offers a location it cannot open.
 */
function userLocations() {
  const home = os.homedir();
  const kinds = [
    ['desktop', 'Desktop', '桌面'],
    ['documents', 'Documents', '文档'],
    ['downloads', 'Downloads', '下载'],
    ['pictures', 'Pictures', '图片'],
    ['videos', 'Videos', '视频'],
    ['music', 'Music', '音乐'],
  ];
  const locations = [];
  for (const [key, en, zh] of kinds) {
    const english = path.join(home, en);
    const chinese = path.join(home, zh);
    if (fs.existsSync(english)) locations.push({ key, path: english });
    else if (fs.existsSync(chinese)) locations.push({ key, path: chinese });
  }
  return locations;
}

/**
 * Install the `/bohrium-refman` channel.
 *
 * Both carriers are installed when available, because they are independent and
 * the browser picks whichever it has: the Host Connection channel (which
 * authenticates the browser for us) and a `webServer` prefix route. Registering
 * only the Connection channel is what left the panel talking to the static
 * handler — in this profile the browser's Connection client falls back to an
 * HTTP POST on the channel path, and the shipped plugins all answer that with a
 * prefix route. Returns an idempotent disposer, or `null` when no carrier is
 * available at all.
 *
 * @param {{ ctx: object, log?: object }} options
 * @returns {(() => void) | null}
 */
export function installRpc({ ctx, log: injected } = {}) {
  if (ctx === null || ctx === undefined) return null;
  const log = injected ?? safeLogger(ctx?.logger);
  const endpoints = createEndpoints({ log });

  /** The channel handler: dispatch, wrap, never throw. */
  async function handler(endpoint, payload, signal, peer) {
    try {
      const run = typeof endpoint === 'string' && Object.prototype.hasOwnProperty.call(endpoints, endpoint)
        ? endpoints[endpoint]
        : undefined;
      if (run === undefined) {
        throw rpcError('bad-request', `unknown endpoint ${JSON.stringify(endpoint)}`, {
          endpoint: typeof endpoint === 'string' ? endpoint : null,
        });
      }
      const value = await run(payloadOf(payload), { signal, peer });
      return { ok: true, value: value ?? {} };
    } catch (error) {
      const code = typeof error?.code === 'string' ? error.code : 'internal';
      if (code === 'bad-request' || code === 'unsupported' || code === 'not-found') {
        return {
          ok: false,
          error: {
            code,
            message: String(error?.message ?? 'bad request'),
            details: error?.details ?? {},
          },
        };
      }
      log.warn(`[bohrium-refman] rpc ${String(endpoint)} failed`, error);
      return {
        ok: false,
        error: {
          code: 'internal',
          message: error instanceof Error ? error.message : String(error),
          details: {},
        },
      };
    }
  }

  const disposers = [];

  const connection = resolveConnection(ctx);
  if (connection !== null && typeof connection.rpc?.handle === 'function') {
    try {
      const disposeConnection = connection.rpc.handle(CHANNEL, handler);
      if (typeof disposeConnection === 'function') disposers.push(disposeConnection);
    } catch (error) {
      log.warn('[bohrium-refman] connection RPC registration failed; relying on the webServer route', error);
    }
  }

  // Always keep the prefix route as the browser's guaranteed carrier: the
  // Connection client in this profile resolves unknown channels over HTTP.
  const fallback = installWebRoute(ctx, handler, log);
  if (fallback !== null) disposers.push(fallback);
  else if (disposers.length === 0) {
    log.warn('[bohrium-refman] no host carrier available; /bohrium-refman RPC not registered');
    return null;
  }

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    for (const dispose of disposers) {
      try {
        dispose();
      } catch (error) {
        log.warn('[bohrium-refman] RPC dispose failed', error);
      }
    }
  };
}

/**
 * Fallback carrier: a `webServer` prefix route speaking the same wire envelope.
 *
 * The Connection channel is preferred because it authenticates the browser for
 * us, but in this profile it is not always the live carrier — the shipped
 * plugins answer on their own prefix route, so a plugin without this fallback
 * leaves its panel talking to the static handler, which rejects `POST` with 405.
 * The route therefore performs its own trust check: loopback `Host`, a
 * same-origin `Origin` when present, and no cross-site fetch metadata.
 *
 * @param {object} ctx Cordis context.
 * @param {(endpoint: string, payload: unknown, signal?: AbortSignal, peer?: object) => Promise<object>} handler
 * @param {ReturnType<typeof safeLogger>} log
 * @returns {(() => void) | null} Disposer, or `null` when no web server exists.
 */
function installWebRoute(ctx, handler, log) {
  const webServer = softService(ctx, 'webServer');
  if (webServer === null || typeof webServer.register !== 'function') return null;

  const route = {
    kind: 'prefix',
    path: CHANNEL,
    async handler(request, response) {
      try {
        if (request.method !== 'POST') {
          response.writeHead(405, { 'content-type': 'text/plain' });
          response.end('method not allowed');
          return;
        }
        if (!isTrustedLocalRequest(request, webServer)) {
          response.writeHead(403, { 'content-type': 'text/plain' });
          response.end('forbidden');
          return;
        }
        const contentType = String(request.headers?.['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase();
        if (contentType !== 'application/json') {
          response.writeHead(415, { 'content-type': 'text/plain' });
          response.end('content type must be application/json');
          return;
        }
        const body = await readJsonBody(request);
        if (body === null || typeof body !== 'object' || body.type !== 'client-request' || typeof body.method !== 'string') {
          response.writeHead(400, { 'content-type': 'text/plain' });
          response.end('invalid envelope');
          return;
        }
        const prefix = `${CHANNEL}/`;
        const pathname = String(request.url ?? '').split('?', 1)[0];
        if (!pathname.startsWith(prefix)) {
          response.writeHead(404, { 'content-type': 'text/plain' });
          response.end('not found');
          return;
        }
        let endpoint;
        try {
          endpoint = decodeURIComponent(pathname.slice(prefix.length));
        } catch {
          response.writeHead(400, { 'content-type': 'text/plain' });
          response.end('bad endpoint');
          return;
        }
        if (endpoint.length === 0 || endpoint.includes('/') || endpoint === '.' || endpoint === '..') {
          response.writeHead(404, { 'content-type': 'text/plain' });
          response.end('not found');
          return;
        }
        const result = await handler(endpoint, body.payload, undefined, undefined);
        response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        response.end(JSON.stringify({ type: 'server-response', rpcId: body.rpcId, result }));
      } catch (error) {
        log.warn('[bohrium-refman] web RPC route failed', error);
        if (!response.headersSent) {
          response.writeHead(500, { 'content-type': 'text/plain' });
        }
        response.end('internal error');
      }
    },
  };

  try {
    return webServer.register(route);
  } catch (error) {
    log.warn('[bohrium-refman] webServer route registration failed', error);
    return null;
  }
}

/** Resolve one optional service by name. */
function softService(ctx, name) {
  if (ctx === null || ctx === undefined) return null;
  try {
    const found = typeof ctx.get === 'function' ? ctx.get(name) : undefined;
    if (found !== null && found !== undefined) return found;
  } catch {
    /* absent services throw on access in some compositions */
  }
  try {
    const viaProperty = ctx[name];
    if (viaProperty !== null && viaProperty !== undefined) return viaProperty;
  } catch {
    /* ignore */
  }
  return null;
}

/** Collect a JSON request body with a hard size cap. */
async function readJsonBody(request, limitBytes = 1_048_576) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    total += buffer.length;
    if (total > limitBytes) return null;
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * DNS-rebinding and cross-site defences for the fallback route.
 *
 * A loopback `Host` that is either the bind literal or any loopback address, an
 * `Origin` that names the same authority, and no `sec-fetch-site: cross-site`.
 */
function isTrustedLocalRequest(request, webServer) {
  const headers = request.headers ?? {};
  const rawHost = String(headers.host ?? '');
  if (rawHost.length === 0) return false;
  const hostname = stripPort(rawHost);
  if (!isLoopbackName(hostname)) {
    let bindHost;
    try {
      bindHost = webServer.host;
    } catch {
      bindHost = undefined;
    }
    if (typeof bindHost !== 'string' || normalizeHost(bindHost) !== normalizeHost(hostname)) return false;
  }
  const site = String(headers['sec-fetch-site'] ?? '').toLowerCase();
  if (site === 'cross-site') return false;
  const origin = headers.origin;
  if (typeof origin === 'string' && origin.length > 0) {
    try {
      const parsed = new URL(origin);
      if (normalizeHost(parsed.host) !== normalizeHost(rawHost)) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function stripPort(host) {
  if (host.startsWith('[')) {
    const end = host.indexOf(']');
    return end === -1 ? host : host.slice(0, end + 1);
  }
  const colon = host.indexOf(':');
  return colon === -1 ? host : host.slice(0, colon);
}

function normalizeHost(value) {
  return String(value).trim().toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '');
}

function isLoopbackName(hostname) {
  const name = normalizeHost(hostname);
  if (name === 'localhost' || name === '::1') return true;
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(name)) return true;
  return /^::ffff:127\./.test(name);
}

/** Resolve the Connection service without hard-failing on a missing one. */
function resolveConnection(ctx) {
  try {
    const viaGet = typeof ctx.get === 'function' ? ctx.get('connection') : undefined;
    if (viaGet !== null && viaGet !== undefined) return viaGet;
  } catch {
    /* ctx.get may throw outside an active scope */
  }
  try {
    const viaProperty = ctx.connection;
    if (viaProperty !== null && viaProperty !== undefined) return viaProperty;
  } catch {
    /* service accessors may throw when the service is absent */
  }
  return null;
}
