/**
 * Bohrium RefMan — a reference manager agent for DSH (and, unchanged, for the
 * Bohrium host): authoritative-source metadata verification, one-click CSL
 * style reformatting, and metadata-only packs that Zotero and EndNote both
 * import directly.
 *
 * The whole capability lives in `lib/` as plain Node with no platform imports,
 * so the Bohrium integration reuses it as-is. This file is only the DSH
 * adapter: it registers eight agent tools and renders their results.
 *
 * Tools are registered as raw JSON-Schema definitions (`ctx.tools.register`)
 * rather than through `@deepseek-ai/dsh-tools`, because that package does not
 * resolve from a profile-installed bundle — the same constraint the modlens
 * plugin works around, and the same registration shape it uses.
 */

import path from 'node:path';

import { checkRecords } from './lib/check.js';
import { discoverLibraries, findLibrary, readLibrary } from './lib/enl.js';
import { fromBibtex, fromCslJson, fromEndnoteXml, fromRis } from './lib/formats.js';
import { cleanDoi, detectIdentifier, identifierFor, normalizeRecord, yearOf } from './lib/model.js';
import { buildPack, writePack } from './lib/pack.js';
import { dedupeRecords, detectReferences, parseReferences } from './lib/parse.js';
import { installRpc } from './lib/service.js';
import {
  fromArxiv, fromPubmedId, resolveDoiAcrossSources, searchCrossref, searchOpenAlex,
} from './lib/sources.js';
import { listZoteroCollections, readZoteroLibrary, zoteroStatus } from './lib/zotero.js';
import { dataDir, deleteCollection, listCollections, loadCollection, saveCollection, appendToCollection, resolveRecords } from './lib/store.js';
import { catalog, cslIndex, cslSlugForSelector, styleXml } from './lib/stylelib.js';
import { formatBibliography, formatCitation, listStyles } from './lib/styles.js';
import { discoverEnsStyles } from './lib/ens.js';
import { describeConflicts, mergeRecords, verifyRecords } from './lib/verify.js';

export const name = 'bohrium-refman';
export const inject = ['tools', 'webServer', 'jobs'];

/** Loose object shape used for CSL records in tool output schemas. */
const RECORD_ARRAY = { type: 'array', items: { type: 'object' } };

const LOOKUP_OUTPUT = {
  type: 'object',
  properties: {
    query: { type: 'string' },
    kind: { type: 'string', description: 'doi | pmid | arxiv | isbn | query' },
    recordCount: { type: 'number' },
    records: RECORD_ARRAY,
    sources: { type: 'array', items: { type: 'string' } },
    conflicts: { type: 'array', items: { type: 'object' } },
    conflictNotes: { type: 'array', items: { type: 'string' } },
    failures: { type: 'array', items: { type: 'object' } },
    missingFields: { type: 'array', items: { type: 'string' } },
    candidates: RECORD_ARRAY,
    saved: { type: 'object' },
    note: { type: 'string' },
  },
  required: ['query', 'kind', 'recordCount'],
};

const IMPORT_OUTPUT = {
  type: 'object',
  properties: {
    source: { type: 'string' },
    format: { type: 'string' },
    parsed: { type: 'number' },
    verified: { type: 'boolean' },
    records: RECORD_ARRAY,
    report: { type: 'array', items: { type: 'string' } },
    saved: { type: 'object' },
    skippedDuplicates: { type: 'number' },
  },
  required: ['format', 'parsed'],
};

const FORMAT_OUTPUT = {
  type: 'object',
  properties: {
    style: { type: 'string' },
    styleTitle: { type: 'string' },
    kind: { type: 'string' },
    count: { type: 'number' },
    bibliography: { type: 'string' },
    entries: { type: 'array', items: { type: 'object' } },
    inlineCitation: { type: 'string' },
    styles: { type: 'array', items: { type: 'object' } },
    engine: { type: 'object' },
    index: { type: 'object' },
  },
  required: ['style', 'count'],
};

const EXPORT_OUTPUT = {
  type: 'object',
  properties: {
    dir: { type: 'string' },
    zipPath: { type: 'string' },
    recordCount: { type: 'number' },
    style: { type: 'string' },
    styleTitle: { type: 'string' },
    files: { type: 'array', items: { type: 'object' } },
    stats: { type: 'object' },
    manifest: { type: 'string' },
    verified: { type: 'boolean' },
    verifiedCount: { type: 'number' },
    unresolved: { type: 'number' },
    unverifiable: { type: 'number' },
    corrections: { type: 'array', items: { type: 'object' } },
    report: { type: 'array', items: { type: 'string' } },
    note: { type: 'string' },
  },
  required: ['dir', 'recordCount'],
};

const COLLECTIONS_OUTPUT = {
  type: 'object',
  properties: {
    action: { type: 'string' },
    dataDir: { type: 'string' },
    collections: { type: 'array', items: { type: 'object' } },
    name: { type: 'string' },
    count: { type: 'number' },
    records: RECORD_ARRAY,
    deleted: { type: 'boolean' },
  },
  required: ['action'],
};

/** Shared parameters for "which records?" — a saved collection or inline records. */
const RECORD_SOURCE_PARAMS = {
  collection: {
    type: 'string',
    description: 'Name of a saved collection to act on. Give this or `records`, not both.',
  },
  records: {
    ...RECORD_ARRAY,
    description: 'CSL-JSON records to act on, when they are not stored in a collection yet (for example the `records` returned by `ref_lookup`).',
  },
};

/**
 * Register a tool, degrading loudly instead of taking the plugin down when the
 * registry rejects a definition (name collision or a preview-era API change).
 * @param {object} ctx the plugin context.
 * @param {object} definition the raw tool definition.
 */
function register(ctx, definition) {
  const install = () => {
    try {
      return ctx.tools.register(definition);
    } catch (error) {
      console.error(`[bohrium-refman] ${definition.name} registration skipped: ${error}`);
      return undefined;
    }
  };
  if (typeof ctx.effect === 'function') ctx.effect(install);
  else install();
}

export function apply(ctx) {
  register(ctx, lookupTool(ctx));
  register(ctx, importTool(ctx));
  register(ctx, libraryTool());
  register(ctx, parseTool());
  register(ctx, detectTool());
  register(ctx, checkTool(ctx));
  register(ctx, formatTool());
  register(ctx, exportTool());
  register(ctx, collectionsTool());
  installPanelChannel(ctx);
}

/**
 * Install the `/bohrium-refman` RPC channel the Web panel talks to.
 *
 * Purely additive: it exposes the same core functions the six tools already
 * call, and changes none of them. The channel is what lets the sidebar panel
 * work without the agent — the tools stay the agent's face, the channel is the
 * panel's. Registration is skipped (with one log line) when no Connection
 * carrier is present, so a headless composition is unaffected.
 *
 * @param {object} ctx Cordis context of this plugin entry.
 */
function installPanelChannel(ctx) {
  let dispose = null;
  const install = () => {
    if (dispose !== null) return;
    try {
      dispose = installRpc({ ctx });
    } catch (error) {
      console.error(`[bohrium-refman] panel channel skipped: ${error}`);
      dispose = null;
    }
  };

  if (typeof ctx.effect !== 'function') {
    install();
    return;
  }
  install();
  ctx.effect(
    () => () => {
      if (dispose !== null) {
        try { dispose(); } catch { /* already disposed */ }
        dispose = null;
      }
    },
    'bohrium-refman: panel channel',
  );
}

/* ------------------------------------------------------ ref_lookup ---- */

function lookupTool() {
  return {
    name: 'ref_lookup',
    description:
      'Resolve one work to verified metadata. Give a DOI, PubMed id, arXiv id, ISBN, or a title/author string; every authoritative source (Crossref, OpenAlex, doi.org, PubMed, arXiv) is queried and their answers are merged field by field, with disagreements reported rather than hidden. Use it before trusting any bibliographic detail, and before formatting or exporting. For a DOI or id it returns one merged record; for a free-text query it returns ranked candidates to choose from.',
    parameters: {
      type: 'object',
      properties: {
        identifier: {
          type: 'string',
          description: 'A DOI (10.xxxx/yyy or a doi.org URL), PubMed id, arXiv id, ISBN, or a free-text title/author string.',
        },
        collection: {
          type: 'string',
          description: 'Also append the resolved record(s) to this collection, creating it when absent.',
        },
        locale: {
          type: 'string',
          enum: ['en', 'zh'],
          description: 'Language for the human-readable report. Defaults to en.',
        },
      },
      required: ['identifier'],
    },
    output: {
      schema: LOOKUP_OUTPUT,
      render: (args, value) => [{ type: 'text', text: renderLookup(value, args?.locale === 'zh') }],
    },
    timeoutMs: 90_000,
    isConcurrencySafe: () => true,
    presentCall: (args) => ({
      card: 'generic',
      title: 'ref_lookup',
      kind: 'read',
      rawInput: args,
    }),
    async execute(args, exec) {
      const identifier = typeof args?.identifier === 'string' ? args.identifier.trim() : '';
      if (identifier === '') throw new Error('ref_lookup needs a non-empty `identifier`.');
      const signal = exec?.signal;
      const detected = detectIdentifier(identifier);
      const locale = args?.locale === 'zh' ? 'zh' : 'en';
      let result;

      if (detected.kind === 'query') {
        const [crossref, openalex] = await Promise.allSettled([
          searchCrossref(detected.value, { rows: 5, signal }),
          searchOpenAlex(detected.value, { rows: 5, signal }),
        ]);
        const byId = new Map();
        const failures = [];
        collectCandidates(byId, crossref, 'crossref', failures);
        collectCandidates(byId, openalex, 'openalex', failures);
        const candidates = [...byId.values()].slice(0, 8);
        result = {
          query: detected.value,
          kind: detected.kind,
          recordCount: 0,
          records: [],
          candidates,
          sources: [...new Set(candidates.flatMap((candidate) => candidate.sources ?? []))],
          conflicts: [],
          conflictNotes: [],
          failures,
          missingFields: [],
          note: candidates.length === 0
            ? 'No candidate found. Try the DOI, or a longer part of the exact title.'
            : 'Candidates only: no single record is verified for a free-text query. Re-run ref_lookup with a candidate DOI, or pass a chosen candidate to ref_format / ref_export as an inline record.',
        };
      } else {
        result = await resolveIdentifier(detected, { signal, locale });
      }

      const collection = typeof args?.collection === 'string' ? args.collection.trim() : '';
      if (collection !== '' && result.records.length > 0) {
        const saved = await appendToCollection(collection, result.records);
        result.saved = { collection, added: saved.added, total: saved.total, file: saved.file };
      }
      return result;
    },
  };
}

/**
 * Resolve a detected identifier through the sources that apply to it.
 *
 * A DOI goes to the full multi-source set; a PMID or arXiv id has exactly one
 * authority, so cross-checking is not pretended where it cannot happen.
 * @param {{ kind: string, value: string }} detected the detected identifier.
 * @param {{ signal?: AbortSignal, locale?: string }} options
 * @returns {Promise<object>} the tool result body.
 */
async function resolveIdentifier(detected, options = {}) {
  const { signal } = options;
  if (detected.kind === 'doi') {
    const { records, failures } = await resolveDoiAcrossSources(detected.value, { signal });
    if (records.length === 0) {
      throw new Error(`No authoritative source resolved DOI ${detected.value}. Failures: ${failures.map((failure) => `${failure.source}: ${failure.message}`).join('; ')}`);
    }
    const merged = mergeRecords(records);
    return {
      query: detected.value,
      kind: detected.kind,
      recordCount: 1,
      records: [merged.record],
      sources: merged.sources,
      conflicts: merged.conflicts,
      conflictNotes: describeConflicts(merged.conflicts),
      failures,
      missingFields: merged.missing,
      provenance: merged.provenance,
      note: merged.sources.length > 1
        ? `${merged.sources.length} sources agreed; fields kept by source priority.`
        : 'Only one source answered; cross-checking was not possible.',
    };
  }

  const single = detected.kind === 'pmid'
    ? await fromPubmedId(detected.value, { signal })
    : detected.kind === 'arxiv'
      ? await fromArxiv(detected.value, { signal })
      : null;

  if (single === null) {
    throw new Error(`ISBN lookup is not supported yet: ${detected.value}. Supply a DOI or the exact title.`);
  }
  const merged = mergeRecords([single]);
  const doi = cleanDoi(single.DOI);
  return {
    query: detected.value,
    kind: detected.kind,
    recordCount: 1,
    records: [merged.record],
    sources: merged.sources,
    conflicts: [],
    conflictNotes: [],
    failures: [],
    missingFields: merged.missing,
    provenance: merged.provenance,
    note: doi === undefined
      ? 'Resolved from a single source; no DOI in the record, so nothing else could confirm it.'
      : `Resolved from a single source. DOI ${doi} is present — re-run ref_lookup with that DOI for a cross-checked record.`,
  };
}

/** Fold settled search results into one candidate map, keyed by identity. */
function collectCandidates(byId, settled, source, failures) {
  if (settled.status === 'rejected') {
    failures.push({ source, message: String(settled.reason?.message ?? settled.reason).slice(0, 200) });
    return;
  }
  for (const record of settled.value) {
    const key = identifierFor(record);
    const existing = byId.get(key);
    if (existing === undefined) byId.set(key, { ...record, sources: [record.source ?? source] });
    else existing.sources = [...new Set([...(existing.sources ?? []), record.source ?? source])];
  }
}

/* ----------------------------------------------------- ref_library ---- */

const LIBRARY_OUTPUT = {
  type: 'object',
  properties: {
    source: { type: 'string', description: 'zotero | endnote | both' },
    action: { type: 'string', description: 'status | list | read' },
    zotero: { type: 'object', description: 'Zotero reachability and capability.' },
    endnote: { type: 'object', description: 'EndNote search summary.' },
    libraries: { type: 'array', items: { type: 'object' } },
    collections: { type: 'array', items: { type: 'object' } },
    records: RECORD_ARRAY,
    total: { type: 'number' },
    returned: { type: 'number' },
    skipped: { type: 'number', description: 'Library rows that held no citation data (blank placeholders) and were left out.' },
    scope: { type: 'string' },
    saved: { type: 'object' },
    note: { type: 'string' },
  },
  required: ['source', 'action'],
};

function libraryTool() {
  return {
    name: 'ref_library',
    description:
      'Read references out of a local Zotero or EndNote library, without exporting a file first. `action: "status"` reports whether each program is running and reachable; `action: "list"` enumerates the EndNote `.enl` libraries on disk and the Zotero collections; `action: "read"` returns the records themselves as CSL-JSON, ready to pass to ref_format or ref_export (or to save into a collection with `into`). EndNote is read through its own SQLite library file, read-only and safe while EndNote runs; Zotero is read through its local HTTP API, which the user must enable in Settings > Advanced. Both are read-only: this tool never modifies, locks or migrates either library.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['status', 'list', 'read'],
          description: 'Defaults to `status`, the cheap check to run before reading anything.',
        },
        source: {
          type: 'string',
          enum: ['auto', 'zotero', 'endnote'],
          description: 'Which program to read. Defaults to `auto`: Zotero when `zoteroCollection` is given, EndNote when `endnoteLibrary` is given, otherwise both are reported.',
        },
        zoteroCollection: {
          type: 'string',
          description: 'Zotero collection name or key to read. Omit to read the whole library.',
        },
        endnoteLibrary: {
          type: 'string',
          description: 'EndNote library: an absolute path to a `.enl`, a file name, or a library name without the extension. Omit to use the library with the most records.',
        },
        query: {
          type: 'string',
          description: 'Only return records whose title, author, journal or DOI contains this text. EndNote matches by substring; Zotero uses its own search.',
        },
        into: {
          type: 'string',
          description: 'Also save the records read into this named collection, so they can be formatted or exported by name afterwards.',
        },
        limit: {
          type: 'number',
          description: 'Maximum records to return. Defaults to 500.',
        },
        includeTrashed: {
          type: 'boolean',
          description: 'EndNote only: include records in the trash. Defaults to false.',
        },
      },
      required: [],
    },
    output: {
      schema: LIBRARY_OUTPUT,
      render: (args, value) => [{ type: 'text', text: renderLibrary(value, args?.locale === 'zh') }],
    },
    timeoutMs: 120_000,
    isConcurrencySafe: () => true,
    presentCall: (args) => ({
      card: 'generic',
      title: 'ref_library',
      kind: 'read',
      rawInput: args,
    }),
    async execute(args, exec) {
      const signal = exec?.signal;
      const action = ['status', 'list', 'read'].includes(args?.action) ? args.action : 'status';
      const source = ['zotero', 'endnote'].includes(args?.source)
        ? args.source
        : typeof args?.zoteroCollection === 'string' && args.zoteroCollection.trim() !== ''
          ? 'zotero'
          : typeof args?.endnoteLibrary === 'string' && args.endnoteLibrary.trim() !== ''
            ? 'endnote'
            : 'auto';

      if (action === 'status') {
        const [zotero, endnote] = await Promise.all([
          zoteroStatus({ signal }),
          describeEndNote(),
        ]);
        return { source: 'both', action, zotero, endnote };
      }

      if (action === 'list') {
        const out = { source, action, libraries: [], collections: [] };
        if (source !== 'zotero') out.libraries = await discoverLibraries();
        if (source !== 'endnote') {
          const status = await zoteroStatus({ signal });
          out.zotero = status;
          if (status.available) out.collections = await listZoteroCollections({ signal });
        }
        if (source === 'auto') out.source = 'both';
        return out;
      }

      // action === 'read'
      let records;
      let total;
      let skipped = 0;
      let scope;
      if (source === 'endnote') {
        const library = await findLibrary(args?.endnoteLibrary, await discoverLibraries());
        if (library.readable !== true) throw new Error(`EndNote library ${library.name} could not be read: ${library.error ?? 'unknown error'}`);
        const read = await readLibrary(library.file, {
          limit: args?.limit,
          query: args?.query,
          includeTrashed: args?.includeTrashed === true,
        });
        records = read.records;
        total = read.total;
        skipped = read.skipped ?? 0;
        scope = `${library.name} (${library.file})`;
      } else {
        const read = await readZoteroLibrary({
          collection: args?.zoteroCollection,
          limit: args?.limit,
          query: args?.query,
          signal,
        });
        records = read.records;
        total = read.total;
        skipped = read.skipped ?? 0;
        scope = `Zotero, ${read.scope}`;
      }

      const result = { source, action, records, total, returned: records.length, skipped, scope };
      if (records.length === 0) {
        result.note = 'The library is reachable but this scope holds no records.';
      } else if (skipped > 0) {
        result.note = `${skipped} blank placeholder ${skipped === 1 ? 'entry' : 'entries'} carried no citation data and ${skipped === 1 ? 'was' : 'were'} skipped.`;
      }
      const into = typeof args?.into === 'string' ? args.into.trim() : '';
      if (into !== '' && records.length > 0) {
        const saved = await appendToCollection(into, records);
        result.saved = { collection: into, added: saved.added, total: saved.total, file: saved.file };
      }
      return result;
    },
  };
}

/** Cheap EndNote side of `status`: which libraries exist and how big they are. */
async function describeEndNote() {
  const libraries = await discoverLibraries();
  const readable = libraries.filter((library) => library.readable === true);
  return {
    available: readable.length > 0,
    libraries: libraries.length,
    readable: readable.length,
    records: readable.reduce((sum, library) => sum + library.records, 0),
    withDoi: readable.reduce((sum, library) => sum + (library.withDoi ?? 0), 0),
    largest: readable[0]?.name,
    note: readable.length === 0
      ? 'No readable EndNote library found. Pass `endnoteLibrary` with an absolute path.'
      : undefined,
  };
}

/* ------------------------------------------------------ ref_import ---- */

/** Read one reference file and return its records. */
function parseReferenceFile(text, file) {
  const extension = path.extname(file).toLowerCase();
  if (extension === '.ris') return { format: 'ris', records: fromRis(text) };
  if (extension === '.bib' || extension === '.bibtex') return { format: 'bibtex', records: fromBibtex(text) };
  if (extension === '.xml' || extension === '.enw') return { format: 'endnote-xml', records: fromEndnoteXml(text) };
  if (extension === '.json' || extension === '.csl') return { format: 'csl-json', records: fromCslJson(text) };
  // Unknown extension: sniff, because a renamed file is common in practice.
  if (text.trimStart().startsWith('TY  -')) return { format: 'ris', records: fromRis(text) };
  if (text.trimStart().startsWith('@')) return { format: 'bibtex', records: fromBibtex(text) };
  if (/<records[\s>]/.test(text) || /<record>/.test(text)) return { format: 'endnote-xml', records: fromEndnoteXml(text) };
  if (text.trimStart().startsWith('[') || text.trimStart().startsWith('{')) return { format: 'csl-json', records: fromCslJson(text) };
  return { format: 'unknown', records: [] };
}

function importTool() {
  return {
    name: 'ref_import',
    description:
      'Read references from a file and bring them into the workspace. Understands RIS, BibTeX, EndNote XML and CSL-JSON, so a library exported from Zotero or EndNote can be pulled in as-is. With `verify: true` each record that has a DOI is re-resolved from the authoritative sources and its fields are corrected and reported. Records can be saved into a named collection for later formatting and export.',
    parameters: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          description: 'Absolute path of the reference file to read. The format is taken from the extension and, when that is not conclusive, from the contents.',
        },
        verify: {
          type: 'boolean',
          description: 'Re-resolve every record that carries a DOI through the authoritative sources and correct its fields. Costs one lookup per DOI; defaults to false.',
        },
        collection: {
          type: 'string',
          description: 'Name of the collection to append the imported records to. The collection is created when it does not exist. Omit to keep the records as a returned result only.',
        },
        locale: {
          type: 'string',
          enum: ['en', 'zh'],
          description: 'Language for the human-readable report. Defaults to en.',
        },
      },
      required: ['file'],
    },
    output: {
      schema: IMPORT_OUTPUT,
      render: (args, value) => [{ type: 'text', text: renderImport(value, args?.locale === 'zh') }],
    },
    timeoutMs: 300_000,
    isConcurrencySafe: () => true,
    presentCall: (args) => ({
      card: 'generic',
      title: 'ref_import',
      kind: 'read',
      rawInput: args,
      ...(typeof args?.file === 'string' ? { locations: [{ path: args.file }] } : {}),
    }),
    async execute(args, exec) {
      const file = typeof args?.file === 'string' ? args.file.trim() : '';
      if (file === '') throw new Error('ref_import needs a non-empty `file` path.');
      const absolute = path.resolve(file);
      const text = await readTextFile(absolute);
      const { format, records } = parseReferenceFile(text, absolute);
      if (format === 'unknown') throw new Error(`Unrecognised reference format in ${absolute}. Supported: .ris, .bib, .xml (EndNote), .json (CSL-JSON).`);

      const normalized = records.map((record) => normalizeRecord(record));
      const report = [];
      let output = normalized;
      let verification;
      if (args?.verify === true) {
        verification = await verifyRecords(normalized, { signal: exec?.signal });
        output = verification.records;
        report.push(...verification.report);
      }
      const result = {
        source: absolute,
        format,
        parsed: normalized.length,
        verified: args?.verify === true,
        records: output,
        report,
      };
      if (verification !== undefined) {
        result.unverifiable = verification.unverifiable;
        result.unresolved = verification.unresolved;
      }

      const collection = typeof args?.collection === 'string' ? args.collection.trim() : '';
      if (collection !== '') {
        const saved = await appendToCollection(collection, output);
        result.saved = { collection, added: saved.added, total: saved.total, file: saved.file };
        result.skippedDuplicates = saved.skipped;
      }
      return result;
    },
  };
}

/** Read a text file, with an error that names the path. */
async function readTextFile(absolute) {
  const { readFile } = await import('node:fs/promises');
  try {
    return await readFile(absolute, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') throw new Error(`No such file: ${absolute}`);
    throw error;
  }
}

/* ------------------------------------------------------- ref_parse ---- */

const PARSE_OUTPUT = {
  type: 'object',
  properties: {
    parsed: { type: 'number', description: 'How many entries were split out of the text.' },
    deduped: { type: 'number', description: 'Entries collapsed as duplicates of an earlier one.' },
    recordCount: { type: 'number' },
    records: RECORD_ARRAY,
    report: { type: 'array', items: { type: 'string' } },
    saved: { type: 'object' },
    skippedDuplicates: { type: 'number' },
  },
  required: ['parsed', 'recordCount'],
};

function parseTool() {
  return {
    name: 'ref_parse',
    description:
      'Split a pasted reference list into individual entries and read each one into a structured record — the step that comes before checking or reformatting. Handles the shapes that actually appear in practice: a numbered or bulleted list, one entry per line, or blank-line-separated blocks, in APA, Vancouver, GB/T 7714 (with [J]/[M] type markers) or CNKI styles, including entries that wrap across lines. Missing fields are left out rather than guessed, and each record keeps its printed `raw` text so it can be shown beside the parse. Duplicate entries (same DOI, PMID, or title) are collapsed by default. The result is a CSL-JSON list ready for ref_check, ref_format, or ref_export.',
    parameters: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: 'The reference list to split, exactly as pasted. Numbering, bullets, blank lines and wrapped lines are all understood.',
        },
        dedupe: {
          type: 'boolean',
          description: 'Collapse entries that denote the same work (same DOI, PMID, or title), keeping the richest copy. Defaults to true.',
        },
        collection: {
          type: 'string',
          description: 'Also append the parsed records to this collection, creating it when absent. Give this or `records`, not both.',
        },
        locale: {
          type: 'string',
          enum: ['en', 'zh'],
          description: 'Language for the human-readable report and the saved-collection note. Defaults to en.',
        },
      },
      required: ['text'],
    },
    output: {
      schema: PARSE_OUTPUT,
      render: (args, value) => [{ type: 'text', text: renderParse(value, args?.locale === 'zh') }],
    },
    timeoutMs: 30_000,
    isConcurrencySafe: () => true,
    presentCall: (args) => ({
      card: 'generic',
      title: 'ref_parse',
      kind: 'read',
      rawInput: args,
    }),
    async execute(args) {
      const text = typeof args?.text === 'string' ? args.text : '';
      if (text.trim() === '') throw new Error('ref_parse needs a non-empty `text` holding the reference list.');
      const locale = args?.locale === 'zh' ? 'zh' : 'en';
      const records = parseReferences(text);
      return finishParse(records, { args, text, locale });
    },
  };
}

/**
 * Dedupe (when asked), run the checks that need no network, and optionally save.
 * Shared by `ref_parse` and `ref_check` so both report the same way.
 * @param {object[]} records records straight out of the parser.
 * @param {{ args: object, text: string, locale: string }} context
 */
async function finishParse(records, context) {
  const { args, locale } = context;
  const dedupe = args?.dedupe !== false;
  const collapsed = dedupe ? dedupeRecords(records) : { records, merged: 0 };
  const list = collapsed.records;
  const report = parseReport(records.length, list, collapsed.merged, locale);
  const result = {
    parsed: records.length,
    deduped: collapsed.merged,
    recordCount: list.length,
    records: list,
    report,
  };

  const collection = typeof args?.collection === 'string' ? args.collection.trim() : '';
  if (collection !== '') {
    const saved = await appendToCollection(collection, list);
    result.saved = { collection, added: saved.added, total: saved.total, file: saved.file };
    result.skippedDuplicates = saved.skipped;
  }
  return result;
}

/** Describe a parse: what was read, what could not be read, what was folded. */
function parseReport(entries, records, merged, locale) {
  const report = [];
  const zh = locale === 'zh';
  report.push(zh
    ? `从文本中切出 ${entries} 条，去重后 ${records.length} 条。`
    : `Split ${entries} ${entries === 1 ? 'entry' : 'entries'} from the text; ${records.length} after deduplication.`);
  if (merged > 0) {
    report.push(zh
      ? `合并了 ${merged} 条重复条目（同一 DOI、PMID 或标题）。`
      : `${merged} duplicate ${merged === 1 ? 'entry was' : 'entries were'} merged (same DOI, PMID, or title).`);
  }
  const noTitle = records.filter((record) => typeof record.title !== 'string' || record.title.trim() === '').length;
  const noYear = records.filter((record) => yearOf(record) === undefined).length;
  const withDoi = records.filter((record) => cleanDoi(record.DOI) !== undefined).length;
  report.push(zh
    ? `字段覆盖：${records.length - noTitle}/${records.length} 条有标题，${records.length - noYear}/${records.length} 条有年份，${withDoi} 条带 DOI。`
    : `Field coverage: ${records.length - noTitle}/${records.length} have a title, ${records.length - noYear}/${records.length} a year, ${withDoi} a DOI.`);
  if (noTitle > 0 || noYear > 0) {
    report.push(zh
      ? '缺字段的条目按原文保留（`raw` 字段），未做猜测；交给 ref_check 可用权威源补全。'
      : 'Entries with missing fields are kept as printed (see each record’s `raw`); nothing is guessed. Run ref_check to fill them from the authoritative sources.');
  }
  return report;
}

/* ------------------------------------------------------ ref_detect ---- */

const DETECT_OUTPUT = {
  type: 'object',
  properties: {
    detected: { type: 'boolean', description: 'Whether a bibliography was located inside a larger document, rather than the text already being a bare list.' },
    referenceText: { type: 'string', description: 'The extracted reference list, when detection trimmed surrounding prose.' },
    parsed: { type: 'number' },
    deduped: { type: 'number' },
    recordCount: { type: 'number' },
    records: RECORD_ARRAY,
    report: { type: 'array', items: { type: 'string' } },
    saved: { type: 'object' },
    skippedDuplicates: { type: 'number' },
  },
  required: ['recordCount'],
};

/**
 * The "auto-detect" half of the plugin: find the reference list inside a whole
 * document and read it into records. A generated or pasted manuscript goes in,
 * the bibliography is located, and the entries are saved into a collection so
 * the sidebar verify list fills itself for the user to confirm.
 */
function detectTool() {
  return {
    name: 'ref_detect',
    description:
      'Find the reference list inside a whole document and read it into records, ready for the panel’s verify list. Give a document (prose plus a `参考文献` / `References` / `Bibliography` section) in `text`, or a `file` path to read; the bibliography is located, split, and optionally saved into a collection so the sidebar “核验列表” fills itself for the user to confirm. A bare reference list is returned as-is. Nothing is looked up — that is ref_check.',
    parameters: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: 'The whole document whose reference list to detect, exactly as written or pasted. Give this or `file`.',
        },
        file: {
          type: 'string',
          description: 'Absolute path of a document (`.md`, `.txt`) to read and detect from. Give this or `text`.',
        },
        dedupe: {
          type: 'boolean',
          description: 'Collapse entries that denote the same work (same DOI, PMID, or title). Defaults to true.',
        },
        collection: {
          type: 'string',
          description: 'Also append the detected records to this collection, creating it when absent. This is what makes the sidebar verify list fill itself.',
        },
        locale: {
          type: 'string',
          enum: ['en', 'zh'],
          description: 'Language for the human-readable report. Defaults to en.',
        },
      },
      required: [],
    },
    output: {
      schema: DETECT_OUTPUT,
      render: (args, value) => [{ type: 'text', text: renderDetect(value, args?.locale === 'zh') }],
    },
    timeoutMs: 30_000,
    isConcurrencySafe: () => true,
    presentCall: (args) => ({
      card: 'generic',
      title: 'ref_detect',
      kind: 'read',
      rawInput: args,
      ...(typeof args?.file === 'string' ? { locations: [{ path: args.file }] } : {}),
    }),
    async execute(args) {
      const locale = args?.locale === 'zh' ? 'zh' : 'en';
      let sourceText = typeof args?.text === 'string' ? args.text : '';
      if (sourceText.trim() === '' && typeof args?.file === 'string' && args.file.trim() !== '') {
        sourceText = await readTextFile(path.resolve(args.file.trim()));
      }
      if (sourceText.trim() === '') {
        throw new Error('ref_detect needs a document: pass `text` (the whole document) or `file` (a path to read).');
      }
      const referenceText = detectReferences(sourceText);
      const records = parseReferences(referenceText);
      const collapsed = args?.dedupe !== false ? dedupeRecords(records) : { records, merged: 0 };
      const list = collapsed.records;
      const trimmed = referenceText.trim() !== sourceText.trim();
      const result = {
        detected: trimmed,
        ...(trimmed ? { referenceText } : {}),
        parsed: records.length,
        deduped: collapsed.merged,
        recordCount: list.length,
        records: list,
        report: parseReport(records.length, list, collapsed.merged, locale),
      };
      const collection = typeof args?.collection === 'string' ? args.collection.trim() : '';
      if (collection !== '') {
        const saved = await appendToCollection(collection, list);
        result.saved = { collection, added: saved.added, total: saved.total, file: saved.file };
        result.skippedDuplicates = saved.skipped;
      }
      return result;
    },
  };
}

/** One-line human summary of a detection, in the report's language. */
function renderDetect(value, zh) {
  const n = value?.recordCount ?? 0;
  if (zh) {
    const head = value?.detected === true
      ? `已从文档中定位到参考文献列表，切出 ${value?.parsed ?? 0} 条，去重后 ${n} 条。`
      : `文本已是参考文献列表，切出 ${value?.parsed ?? 0} 条，去重后 ${n} 条。`;
    const tail = value?.saved?.collection
      ? `已保存到集合「${value.saved.collection}」，侧栏「核验列表」会据此自动填好待核验条目。`
      : '未保存到集合；如需侧栏自动填充，请带上 collection。';
    return `${head}\n${tail}`;
  }
  const head = value?.detected === true
    ? `Located the bibliography in the document and split ${value?.parsed ?? 0} entries; ${n} after deduplication.`
    : `The text is already a bare list: split ${value?.parsed ?? 0} entries; ${n} after deduplication.`;
  const tail = value?.saved?.collection
    ? `Saved to collection "${value.saved.collection}" — the sidebar verify list fills itself from it.`
    : 'Not saved to a collection; pass `collection` for the sidebar verify list to fill itself.';
  return `${head}\n${tail}`;
}

/* ------------------------------------------------------- ref_check ---- */

const CHECK_OUTPUT = {
  type: 'object',
  properties: {
    parsed: { type: 'number' },
    deduped: { type: 'number' },
    recordCount: { type: 'number' },
    records: RECORD_ARRAY,
    outcomes: { type: 'array', items: { type: 'object' } },
    summary: { type: 'object' },
    report: { type: 'array', items: { type: 'string' } },
    saved: { type: 'object' },
    skippedDuplicates: { type: 'number' },
  },
  required: ['recordCount', 'summary'],
};

function checkTool(ctx) {
  return {
    name: 'ref_check',
    description:
      'Check a reference list against the authoritative sources and report what each entry really is. Give the pasted list in `text` (or already-parsed `records`); each entry is resolved by its DOI, and an entry printed without one is searched by title. Four outcomes are kept apart on purpose, because collapsing them is how a fabricated reference gets silently swapped for a real one: `verified` (DOI resolved), `dead-doi` (a DOI that resolves nowhere — the signature of a made-up citation, kept exactly as printed and flagged), `matched` (no DOI, but a near-identical title was found, so the record gains the DOI and the source’s fields, with the match score reported), and `unmatched` (nothing close enough; kept as printed, never guessed). No entry is ever dropped. Results can go straight into a collection for formatting and export.',
    parameters: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: 'The reference list to check, exactly as pasted. Give this or `records`.',
        },
        records: {
          ...RECORD_ARRAY,
          description: 'Already-parsed CSL-JSON records to check instead of `text` (for example the `records` returned by ref_parse or ref_lookup).',
        },
        collection: {
          type: 'string',
          description: 'Name of the collection to append the checked records to, created when absent. Use it to carry the checked list on to ref_format or ref_export by name.',
        },
        limit: {
          type: 'number',
          description: 'Ceiling on how many DOI-less entries are title-searched, since that is the expensive part. Defaults to 25; entries past the cap are counted and reported, never hidden.',
        },
        checkTitleMatches: {
          type: 'boolean',
          description: 'Search for a matching title when an entry prints no DOI. Defaults to true; set to false for a DOI-only run with no title searching.',
        },
        dedupe: {
          type: 'boolean',
          description: 'Collapse entries that denote the same work before checking, so a repeated reference is not looked up twice. Defaults to true, and matching is by DOI, PMID, or title.',
        },
        locale: {
          type: 'string',
          enum: ['en', 'zh'],
          description: 'Language for the human-readable report. Defaults to en.',
        },
        background: {
          type: 'boolean',
          description: 'Run the check as a background job and report back to the session when it finishes, instead of blocking this turn. Use it for long lists. Defaults to false.',
        },
      },
      required: [],
    },
    output: {
      schema: CHECK_OUTPUT,
      render: (args, value) => [{ type: 'text', text: renderCheck(value, args?.locale === 'zh') }],
    },
    timeoutMs: 600_000,
    isConcurrencySafe: () => true,
    presentCall: (args) => ({
      card: 'generic',
      title: 'ref_check',
      kind: 'read',
      rawInput: args,
    }),
    async execute(args, exec) {
      const locale = args?.locale === 'zh' ? 'zh' : 'en';
      const text = typeof args?.text === 'string' ? args.text.trim() : '';
      const inline = Array.isArray(args?.records) ? args.records : [];
      if (text === '' && inline.length === 0) {
        throw new Error('ref_check needs a reference list: pass `text` (the pasted list) or `records` (already-parsed CSL-JSON).');
      }

      const records = inline.length > 0 ? inline.map((record) => normalizeRecord(record)) : parseReferences(text);
      const dedupe = args?.dedupe !== false;
      const collapsed = dedupe ? dedupeRecords(records) : { records, merged: 0 };
      const list = collapsed.records;

      const runCheck = async () => {
        const checked = await checkRecords(list, {
          signal: exec?.signal,
          limit: args?.limit,
          checkTitleMatches: args?.checkTitleMatches !== false,
        });
        const report = [
          ...(text === '' ? [] : parseReport(records.length, list, collapsed.merged, locale)),
          ...checked.report,
        ];
        const result = {
          parsed: records.length,
          deduped: collapsed.merged,
          recordCount: checked.records.length,
          records: checked.records,
          outcomes: checked.outcomes,
          summary: checked.summary,
          report,
        };
        const collection = typeof args?.collection === 'string' ? args.collection.trim() : '';
        if (collection !== '') {
          const saved = await appendToCollection(collection, checked.records);
          result.saved = { collection, added: saved.added, total: saved.total, file: saved.file };
          result.skippedDuplicates = saved.skipped;
        }
        return result;
      };

      if (args?.background === true && exec?.agent !== undefined) {
        const jobs = jobsOf(ctx);
        if (jobs !== null && typeof jobs.start === 'function') {
          return jobs.start({
            kind: 'bohrium-refman-check',
            label: `核验 ${list.length} 条参考文献`,
            owner: exec.agent.id,
            toolCall: { callId: exec.callId, rootCallId: exec.rootCallId },
            run(job) {
              const { promise: done, resolve } = Promise.withResolvers();
              let settled = false;
              const finish = (status, result) => {
                if (settled) return;
                settled = true;
                resolve({ status, result });
              };
              job.append(`开始核验 ${list.length} 条参考文献…\n`);
              runCheck()
                .then((value) => {
                  const summary = value?.summary;
                  const line = summary
                    ? `核验完成：${summary.total} 条，verified ${summary.verified}，matched ${summary.matched}，dead-doi ${summary.deadDoi}，unmatched ${summary.unmatched}。`
                    : '核验完成。';
                  job.append(line);
                  finish('completed', value);
                })
                .catch((error) => {
                  job.append(`核验失败：${error instanceof Error ? error.message : String(error)}`);
                  finish('failed', { error: error instanceof Error ? error.message : String(error) });
                });
              return { done, cancel() { finish('killed', undefined); } };
            },
          });
        }
      }

      return runCheck();
    },
  };
}

/** Resolve the jobs service without hard-failing when it is absent. */
function jobsOf(ctx) {
  if (ctx === null || ctx === undefined) return null;
  try {
    const viaGet = typeof ctx.get === 'function' ? ctx.get('jobs') : undefined;
    if (viaGet !== null && viaGet !== undefined) return viaGet;
  } catch {
    /* absent in some compositions */
  }
  try {
    if (ctx.jobs !== null && ctx.jobs !== undefined) return ctx.jobs;
  } catch {
    /* ignore */
  }
  return null;
}

/* ------------------------------------------------------ ref_format ---- */

function formatTool() {
  return {
    name: 'ref_format',
    description:
      'Rewrite a reference list in a target citation style. Give a built-in style by name (Vancouver, APA, IEEE, Nature, Chicago, Harvard, MLA, GB/T 7714-2015) or any CSL style as `csl:<slug>` — the official repository holds over ten thousand journals, and the EndNote styles installed on this machine are mapped onto them — and the whole list is reordered and re-rendered at once. Numeric styles number in citation order, author-date styles sort by author and year. Also returns a matching inline citation, and a custom `template` can match a journal’s house format instead. With `action: "list"` it reports the styles available to this machine, searchable by journal name.',
    parameters: {
      type: 'object',
      properties: {
        style: {
          type: 'string',
          description: 'Target style: a built-in id (`apa`, `ieee`, `nature`, `gb-t-7714-2015`) or a CSL slug prefixed `csl:` (`csl:nature`, `csl:american-chemical-society`). Defaults to `vancouver`. `action: "list"` reports this machine’s styles and each row’s `value` is exactly the string to pass here; a row whose `value` is empty cannot be rendered and must not be passed.',
        },
        ...RECORD_SOURCE_PARAMS,
        template: {
          type: 'string',
          description: 'Custom entry template using {author}, {year}, {title}, {journal}, {volume}, {issue}, {pages}, {doi}, {n} placeholders. When set it replaces the built-in style rendering.',
        },
        action: {
          type: 'string',
          enum: ['format', 'list'],
          description: '`list` reports the styles available instead of formatting: the built-in set, this machine’s EndNote `.ens` styles with the CSL style each maps onto, local CSL files and the official CSL repository. Combine it with `query` to search by journal name. Defaults to `format`.',
        },
        query: {
          type: 'string',
          description: 'With `action: "list"`, only styles whose journal name, publisher or slug contains this text.',
        },
        limit: {
          type: 'number',
          description: 'With `action: "list"`, how many styles to return. Defaults to 60.',
        },
        preview: {
          type: 'number',
          description: 'How many rendered entries to return in full. Defaults to 20; the bibliography string always holds all of them.',
        },
      },
      required: [],
    },
    output: {
      schema: FORMAT_OUTPUT,
      render: (args, value) => [{ type: 'text', text: renderFormat(value, args?.locale === 'zh') }],
    },
    timeoutMs: 60_000,
    isConcurrencySafe: () => true,
    presentCall: (args) => ({
      card: 'generic',
      title: 'ref_format',
      kind: 'read',
      rawInput: args,
    }),
    async execute(args, exec) {
      if (args?.action === 'list' || args?.action === 'search') {
        const query = typeof args?.query === 'string' ? args.query.trim() : '';
        const ens = discoverEnsStyles();
        const index = await cslIndex({ signal: exec?.signal });
        const rows = catalog({
          query,
          limit: Number.isFinite(Number(args?.limit)) ? Math.max(1, Number(args.limit)) : 60,
          ensStyles: ens.styles,
          cslEntries: index.entries,
        });
        return {
          action: 'list',
          style: 'list',
          count: rows.length,
          styles: rows,
          engine: { available: index.entries.length > 0 || ens.styles.length > 0 },
          index: { source: index.source, fetchedAt: index.fetchedAt, count: index.entries.length },
          bibliography: '',
          entries: [],
          inlineCitation: '',
        };
      }
      const { records } = await resolveRecordArg(args, 'format');
      const csl = await resolveCsl(args?.style, { signal: exec?.signal });
      const bibliography = formatBibliography(records, { style: args?.style, template: args?.template, csl });
      const inlineCitation = bibliography.citation;
      const preview = Number.isFinite(Number(args?.preview)) ? Math.max(1, Number(args.preview)) : 20;
      return {
        style: bibliography.style,
        styleTitle: bibliography.styleTitle,
        kind: bibliography.kind,
        count: bibliography.entries.length,
        bibliography: bibliography.bibliography,
        entries: bibliography.entries.slice(0, preview),
        inlineCitation,
      };
    },
  };
}

/* ------------------------------------------------------ ref_export ---- */

function exportTool() {
  return {
    name: 'ref_export',
    description:
      'Write a metadata-only reference pack that both Zotero and EndNote open directly: a folder holding the same list as CSL-JSON, RIS, BibTeX, EndNote XML, CSV and a rendered bibliography, plus a manifest and a README, and a ZIP of the whole folder. No PDFs are included by design, so the pack stays small and never duplicates attachments the two applications already manage. Use it to hand a finished, style-consistent bibliography to a collaborator or a journal.',
    parameters: {
      type: 'object',
      properties: {
        ...RECORD_SOURCE_PARAMS,
        outputDir: {
          type: 'string',
          description: 'Directory to write the pack into. Defaults to a folder named after the pack under <data dir>/exports.',
        },
        name: {
          type: 'string',
          description: 'Pack name, used for the folder, the ZIP file name and the README heading. Defaults to the collection name or `references`.',
        },
        style: {
          type: 'string',
          description: 'Citation style for the rendered bibliography inside the pack: a built-in id (`vancouver`, `apa`) or a CSL slug prefixed `csl:`. `action: "list"` on `ref_format` gives each style’s `value`, which is exactly the string to pass here. Defaults to `vancouver`.',
        },
        template: {
          type: 'string',
          description: 'Custom entry template for the rendered bibliography, when no built-in style fits.',
        },
        locale: {
          type: 'string',
          enum: ['en', 'zh'],
          description: 'Language of the pack README, the CSV headers and the rendered list. Leave it out and it follows the records themselves, so a Chinese reference list gets Chinese instructions.',
        },
        zip: {
          type: 'boolean',
          description: 'Also write a ZIP of the folder beside it. Defaults to true.',
        },
        verify: {
          type: 'boolean',
          description: 'Re-resolve every DOI-bearing record against the authoritative sources and export the corrected metadata. Defaults to true — a pack is a deliverable, so its metadata is checked before it leaves. Costs one lookup per distinct DOI; set to false to export exactly what is in the collection.',
        },
      },
      required: [],
    },
    output: {
      schema: EXPORT_OUTPUT,
      render: (args, value) => [{ type: 'text', text: renderExport(value, args?.locale === 'zh') }],
    },
    timeoutMs: 300_000,
    isConcurrencySafe: () => true,
    presentCall: (args) => ({
      card: 'generic',
      title: 'ref_export',
      kind: 'write',
      rawInput: args,
    }),
    async execute(args, exec) {
      const resolved = await resolveRecordArg(args, 'export');
      const name = typeof args?.name === 'string' && args.name.trim() !== ''
        ? args.name.trim()
        : typeof args?.collection === 'string' && args.collection.trim() !== ''
          ? args.collection.trim()
          : 'references';
      const outputDir = typeof args?.outputDir === 'string' && args.outputDir.trim() !== ''
        ? path.resolve(args.outputDir)
        : path.join(dataDir(), 'exports', safeFolder(name));

      // Verification is on by default: the pack is what other people receive,
      // so the metadata is checked against the sources before it is written.
      const verify = args?.verify !== false;
      let records = resolved.records;
      let verification;
      if (verify) {
        verification = await verifyRecords(records, { signal: exec?.signal });
        records = verification.records;
      }

      const packVerification = verification === undefined ? undefined : {
        verified: true,
        verifiedCount: verification.verified,
        unresolved: verification.unresolved,
        unverifiable: verification.unverifiable,
        corrections: verification.corrections,
      };
      // The pack's own prose follows the records: pass no locale and a Chinese
      // list gets a Chinese README. There is no translation anywhere.
      const locale = args?.locale === 'zh' || args?.locale === 'en'
        ? args.locale
        : (recordsAreChinese(records) ? 'zh' : 'en');
      const csl = await resolveCsl(args?.style, { signal: exec?.signal });
      const written = await writePack({
        records,
        name,
        style: args?.style,
        template: args?.template,
        locale,
        csl,
        outputDir,
        zip: args?.zip !== false,
        verification: packVerification,
      });
      const built = buildPack({ records, name, style: args?.style, template: args?.template, locale, csl, verification: packVerification });
      const result = {
        dir: written.dir,
        zipPath: written.zipPath,
        recordCount: written.recordCount,
        style: written.style,
        styleTitle: written.styleTitle,
        files: written.files,
        stats: { ...written.stats, origin: resolved.origin },
        manifest: built.files.find((file) => file.name === 'MANIFEST.json')?.data ?? '',
        verified: verify,
        note: `Metadata only, ${written.recordCount} records. Import refs.ris (or refs.endnote.xml) into either application.`,
      };
      if (verification !== undefined) {
        result.report = verification.report;
        result.verifiedCount = verification.verified;
        result.unresolved = verification.unresolved;
        result.unverifiable = verification.unverifiable;
        result.corrections = verification.corrections;
      } else {
        result.report = ['Verification skipped (`verify: false`) — the pack holds exactly the stored metadata.'];
      }
      return result;
    },
  };
}

/** Folder-safe pack name for the default output directory. */
function safeFolder(name) {
  const cleaned = String(name ?? '').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-').replace(/^[.-]+|[.-]+$/g, '');
  return cleaned === '' ? 'references' : cleaned.slice(0, 60);
}

/**
 * Whether a record list reads as Chinese, decided from the records themselves.
 *
 * A pack's README, CSV headers and rendered list are written in the records' own
 * language, and export takes no language switch: a list whose titles or journal
 * names are mostly CJK gets Chinese instructions. Nothing is translated either
 * way, so there is nothing to choose.
 */
function recordsAreChinese(records) {
  const list = Array.isArray(records) ? records : [];
  let chinese = 0;
  let judged = 0;
  for (const record of list) {
    const sample = [record?.title, record?.['container-title']]
      .filter((value) => typeof value === 'string' && value.trim() !== '')
      .join(' ');
    if (sample === '') continue;
    judged += 1;
    if (/[\u3400-\u9fff]/.test(sample)) chinese += 1;
  }
  return judged > 0 && chinese * 2 > judged;
}

/**
 * Resolve `collection` / `records`, and when neither yields anything, say which
 * collections do exist so the next call can be right instead of guessing.
 */
async function resolveRecordArg(args, verb) {
  const resolved = await resolveRecords({
    collection: typeof args?.collection === 'string' ? args.collection.trim() : '',
    records: Array.isArray(args?.records) ? args.records : [],
  });
  if (resolved.records.length === 0) {
    const available = (await listCollections()).map((collection) => `"${collection.name}" (${collection.count})`);
    throw new Error(`Nothing to ${verb}: the source has no records. ${available.length === 0
      ? 'No collection is stored yet — resolve references with ref_lookup first.'
      : `Available collections: ${available.join(', ')}.`}`);
  }
  return resolved;
}

/**
 * Resolve a style argument into a renderable CSL bag.
 *
 * A built-in style id stays on the offline formatter and yields `undefined`; a
 * `csl:<slug>` id (or any id that is not built in) is fetched as CSL through the
 * official repository or the local cache, so `ref_format` can render any of the
 * styles the panel offers. Callers pass the result as `csl` to
 * `formatBibliography`, `buildPack` and `writePack`.
 */
async function resolveCsl(style, options = {}) {
  const want = typeof style === 'string' ? style.trim() : '';
  if (want === '' || listStyles().some((entry) => entry.id === want)) return undefined;
  // `ens:<slug>` names an EndNote file, not a CSL style: it renders with the CSL
  // style that file matched. Kept working so a `value` copied from an older style
  // list still formats instead of failing with a bare 404.
  const legacy = cslSlugForSelector(want);
  const slug = legacy !== '' ? legacy : (want.startsWith('csl:') ? want.slice(4) : want);
  return styleXml(slug, options);
}

/* ------------------------------------------------- ref_collections ---- */

function collectionsTool() {
  return {
    name: 'ref_collections',
    description:
      'Manage the named reference collections stored on this machine: list them with their record counts, load one to see its records, or delete one. A collection persists references between turns so a list resolved once can be formatted and exported later by name. Deleting is destructive and irreversible — it removes the stored file — so confirm with the user before calling `action: "delete"`.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'load', 'delete'],
          description: 'Defaults to `list`.',
        },
        name: {
          type: 'string',
          description: 'Collection name. Required for `load` and `delete`.',
        },
      },
      required: [],
    },
    output: {
      schema: COLLECTIONS_OUTPUT,
      render: (args, value) => [{ type: 'text', text: renderCollections(value, args?.locale === 'zh') }],
    },
    timeoutMs: 30_000,
    isConcurrencySafe: () => true,
    presentCall: (args) => ({
      card: 'generic',
      title: 'ref_collections',
      kind: args?.action === 'delete' ? 'write' : 'read',
      rawInput: args,
    }),
    async execute(args) {
      const action = args?.action ?? 'list';
      const directory = dataDir();
      if (action === 'list') {
        const collections = await listCollections();
        return { action, dataDir: directory, collections };
      }
      const collectionName = typeof args?.name === 'string' ? args.name.trim() : '';
      if (collectionName === '') throw new Error(`ref_collections "${action}" needs a collection \`name\`.`);
      if (action === 'delete') {
        const { deleted, file } = await deleteCollection(collectionName);
        return { action, dataDir: directory, name: collectionName, deleted, file };
      }
      const loaded = await loadCollection(collectionName);
      return {
        action,
        dataDir: directory,
        name: loaded.name,
        count: loaded.records.length,
        records: loaded.records,
        file: loaded.file,
        updatedAt: loaded.updatedAt,
      };
    },
  };
}

/* ---------------------------------------------------------- render ---- */

/** Pick a localized string: `zh` is a boolean taken from the `locale` argument. */
function L(zh, en, cn) {
  return zh ? cn : en;
}

/** Compact one-line metadata summary of a record. */
function brief(record) {
  const authors = (record.author ?? [])
    .map((person) => person.family ?? person.literal ?? '')
    .filter((person) => person !== '')
    .slice(0, 3)
    .join(', ');
  const year = yearOf(record);
  return [
    record.title ?? '(untitled)',
    authors === '' ? '' : authors,
    year === undefined ? '' : String(year),
    record['container-title'] ?? '',
    record.DOI === undefined ? '' : `doi:${record.DOI}`,
  ].filter((part) => part !== '').join(' · ');
}

/** Render the lookup result as text for the model. */
function renderLookup(value, zh) {
  const lines = [];
  if (value.recordCount > 0) {
    lines.push(L(zh,
      `Resolved ${value.recordCount} record from: ${(value.sources ?? []).join(', ') || 'unknown'}.`,
      `已解析 ${value.recordCount} 条记录，数据源：${(value.sources ?? []).join(', ') || '未知'}。`));
    for (const record of value.records ?? []) lines.push(`- ${brief(record)}`);
    if ((value.conflictNotes ?? []).length > 0) {
      lines.push(L(zh, 'Field disagreements:', '字段分歧：'));
      for (const note of value.conflictNotes) lines.push(`- ${note}`);
    }
    if ((value.failures ?? []).length > 0) {
      lines.push(L(zh,
        `Sources that did not answer: ${value.failures.map((failure) => `${failure.source} (${failure.message})`).join('; ')}`,
        `未应答的数据源：${value.failures.map((failure) => `${failure.source} (${failure.message})`).join('; ')}`));
    }
    if (value.note !== undefined) lines.push(value.note);
    if (value.saved !== undefined) {
      lines.push(L(zh,
        `Saved to collection "${value.saved.collection}": ${value.saved.added} added, ${value.saved.total} total. Pass collection: "${value.saved.collection}" to ref_format / ref_export.`,
        `已存入集合「${value.saved.collection}」：新增 ${value.saved.added} 条，共 ${value.saved.total} 条。后续用 collection: "${value.saved.collection}" 传给 ref_format / ref_export。`));
    } else {
      lines.push('', L(zh, 'Full records (pass to ref_format or ref_export as `records`):', '完整记录（可作为 `records` 传给 ref_format / ref_export）：'));
      lines.push(JSON.stringify(value.records, null, 2));
    }
    return lines.join('\n');
  }
  lines.push(L(zh,
    `Free-text query "${value.query}" returned ${(value.candidates ?? []).length} candidates.`,
    `自由文本「${value.query}」返回 ${(value.candidates ?? []).length} 个候选。`));
  for (const [index, candidate] of (value.candidates ?? []).entries()) {
    lines.push(`${index + 1}. ${brief(candidate)}`);
  }
  if ((value.failures ?? []).length > 0) {
    lines.push(L(zh,
      `Sources that did not answer: ${value.failures.map((failure) => `${failure.source} (${failure.message})`).join('; ')}`,
      `未应答的数据源：${value.failures.map((failure) => `${failure.source} (${failure.message})`).join('; ')}`));
  }
  if (value.note !== undefined) lines.push(value.note);
  lines.push('', L(zh, 'Candidates:', '候选列表：'));
  lines.push(JSON.stringify(value.candidates ?? [], null, 2));
  return lines.join('\n');
}

/** Render the import result as text for the model. */
function renderImport(value, zh) {
  const lines = [L(zh,
    `Imported ${value.parsed} records from ${value.source} (${value.format}).`,
    `从 ${value.source} 导入了 ${value.parsed} 条记录（${value.format}）。`)];
  for (const line of value.report ?? []) lines.push(`- ${line}`);
  if (value.saved !== undefined) {
    lines.push(L(zh,
      `Saved to collection "${value.saved.collection}": ${value.saved.added} added, ${value.skippedDuplicates ?? 0} already present, ${value.saved.total} total.`,
      `已存入集合「${value.saved.collection}」：新增 ${value.saved.added} 条，${value.skippedDuplicates ?? 0} 条已存在，共 ${value.saved.total} 条。`));
  }
  for (const record of (value.records ?? []).slice(0, 50)) lines.push(`- ${brief(record)}`);
  if ((value.records ?? []).length > 50) lines.push(L(zh,
    `… and ${value.records.length - 50} more (full list in the returned records).`,
    `… 以及另外 ${value.records.length - 50} 条（完整列表在返回的 records 中）。`));
  return lines.join('\n');
}

/** Render the parse result as text for the model. */
function renderParse(value, zh) {
  const lines = [L(zh,
    `Parsed ${value.parsed} ${value.parsed === 1 ? 'entry' : 'entries'}; ${value.recordCount} records${value.deduped > 0 ? ` (${value.deduped} merged as duplicates)` : ''}.`,
    `切出 ${value.parsed} 条；去重后 ${value.recordCount} 条${value.deduped > 0 ? `（其中 ${value.deduped} 条为重复合并）` : ''}。`)];
  for (const line of value.report ?? []) lines.push(`- ${line}`);
  if (value.saved !== undefined) {
    lines.push(L(zh,
      `Saved to collection "${value.saved.collection}": ${value.saved.added} added, ${value.skippedDuplicates ?? 0} already present, ${value.saved.total} total. Pass collection: "${value.saved.collection}" to ref_check / ref_format / ref_export.`,
      `已存入集合「${value.saved.collection}」：新增 ${value.saved.added} 条，${value.skippedDuplicates ?? 0} 条已存在，共 ${value.saved.total} 条。后续用 collection: "${value.saved.collection}" 传给 ref_check / ref_format / ref_export。`));
  } else {
    for (const [index, record] of (value.records ?? []).slice(0, 50).entries()) {
      lines.push(`${index + 1}. ${brief(record)}`);
    }
    if ((value.records ?? []).length > 50) lines.push(L(zh,
      `… and ${value.records.length - 50} more (full list in the returned records).`,
      `… 以及另外 ${value.records.length - 50} 条（完整列表在返回的 records 中）。`));
    lines.push('', L(zh, 'Parsed records (pass to ref_check, ref_format, or ref_export):', '解析出的记录（可传给 ref_check / ref_format / ref_export）：'));
    lines.push(JSON.stringify(value.records ?? [], null, 2));
  }
  return lines.join('\n');
}

/** Render the check result as text for the model. */
function renderCheck(value, zh) {
  const summary = value.summary ?? {};
  const total = summary.total ?? value.recordCount;
  const lines = [
    L(zh,
      `Checked ${total} ${total === 1 ? 'entry' : 'entries'}: `
      + `${summary.verified ?? 0} verified by DOI, ${summary.matched ?? 0} matched by title, `
      + `${summary.deadDoi ?? 0} with a DOI that resolves nowhere, ${summary.unmatched ?? 0} unmatched.`,
      `核验 ${total} 条：`
      + `${summary.verified ?? 0} 条 DOI 已核实，${summary.matched ?? 0} 条按标题命中，`
      + `${summary.deadDoi ?? 0} 条 DOI 查无此文，${summary.unmatched ?? 0} 条未匹配。`),
  ];
  for (const line of value.report ?? []) lines.push(`- ${line}`);

  const label = {
    verified: 'VERIFIED',
    matched: 'MATCHED ',
    'dead-doi': 'DEAD-DOI',
    unmatched: 'UNMATCHED',
  };
  lines.push('', L(zh, 'Per entry:', '逐条：'));
  for (const outcome of value.outcomes ?? []) {
    const number = typeof outcome.index === 'number' ? outcome.index + 1 : (outcome.index ?? '?');
    const parts = [
      `${number}. [${label[outcome.status] ?? outcome.status}]`,
      outcome.title === undefined ? '' : String(outcome.title).slice(0, 80),
      outcome.DOI === undefined ? '' : `doi:${outcome.DOI}`,
      outcome.score === undefined ? '' : `score ${outcome.score}`,
      outcome.note ?? '',
    ].filter((part) => part !== '');
    lines.push(parts.join(' · '));
    if ((outcome.corrections ?? []).length > 0) lines.push(L(zh,
      `   source disagreed on: ${outcome.corrections.join(', ')}`,
      `   数据源对以下字段有分歧：${outcome.corrections.join(', ')}`));
  }

  if (value.saved !== undefined) {
    lines.push('', L(zh,
      `Saved to collection "${value.saved.collection}": ${value.saved.added} added, ${value.skippedDuplicates ?? 0} already present, ${value.saved.total} total. Pass collection: "${value.saved.collection}" to ref_format / ref_export.`,
      `已存入集合「${value.saved.collection}」：新增 ${value.saved.added} 条，${value.skippedDuplicates ?? 0} 条已存在，共 ${value.saved.total} 条。后续用 collection: "${value.saved.collection}" 传给 ref_format / ref_export。`));
  }
  const dead = (value.outcomes ?? []).filter((outcome) => outcome.status === 'dead-doi');
  if (dead.length > 0) {
    lines.push('', L(zh,
      `${dead.length} ${dead.length === 1 ? 'entry carries' : 'entries carry'} a DOI that resolves nowhere — treat ${dead.length === 1 ? 'it' : 'them'} as unverified. The printed text is in each record’s \`raw\`.`,
      `${dead.length} 条 DOI 查无此文——视为未核实。原文保留在各记录的 \`raw\` 字段中。`));
  }
  if (value.saved === undefined) {
    lines.push('', L(zh, 'Checked records (pass to ref_format or ref_export):', '核验后的记录（可传给 ref_format / ref_export）：'));
    lines.push(JSON.stringify(value.records ?? [], null, 2));
  }
  return lines.join('\n');
}

/** Render the format result as text for the model. */
function renderFormat(value, zh) {
  if (value.action === 'list' || value.style === 'list') {
    // The passable string is `value`, not `id`: an EndNote row renders with the
    // CSL style it matched, and a row with no match has no value at all.
    const lines = [L(zh, 'Available styles (pass the quoted value to `ref_format`):', '可用样式（把带引号的 value 传给 `ref_format`）：')];
    for (const style of value.styles ?? []) {
      const tag = style.source === 'ens' ? `EndNote: ${style.endnote}` : style.kind || style.source;
      lines.push(style.value === ''
        ? L(zh,
          `- (not renderable) ${style.title} — ${tag}; no CSL counterpart, use another style or a custom template`,
          `- (不可渲染) ${style.title} — ${tag}；无 CSL 对应，请换样式或用自定义模板`)
        : L(zh,
          `- "${style.value}" — ${style.title} (${tag})${style.source === 'ens' && style.score < 0.85 ? `; approximate match, ${Math.round(style.score * 100)}%` : ''}`,
          `- "${style.value}" — ${style.title} (${tag})${style.source === 'ens' && style.score < 0.85 ? `；近似匹配 ${Math.round(style.score * 100)}%` : ''}`));
    }
    return lines.join('\n');
  }
  const lines = [
    L(zh,
      `${value.styleTitle} (${value.style}), ${value.count} entries, rendered ${value.kind === 'numeric' ? 'in citation order' : 'sorted by author and year'}.`,
      `${value.styleTitle} (${value.style})，共 ${value.count} 条，按${value.kind === 'numeric' ? '引用顺序编号' : '作者和年份排序'}。`),
    L(zh, `Inline citation example: ${value.inlineCitation}`, `文内引用示例：${value.inlineCitation}`),
    '',
    value.bibliography,
  ];
  if (value.count > (value.entries ?? []).length) {
    lines.push('', L(zh, `(bibliography shows all ${value.count} entries)`, `（书目表包含全部 ${value.count} 条）`));
  }
  return lines.join('\n');
}

/** Render the export result as text for the model. */
function renderExport(value, zh) {
  const lines = [
    L(zh,
      `Pack written: ${value.recordCount} records, style ${value.styleTitle} (${value.style}).`,
      `文献包已写入：${value.recordCount} 条记录，样式 ${value.styleTitle} (${value.style})。`),
    `${L(zh, 'Folder', '文件夹')}: ${value.dir}`,
    value.zipPath === undefined ? L(zh, 'No ZIP written.', '未生成 ZIP。') : `${L(zh, 'ZIP', 'ZIP')}: ${value.zipPath}`,
  ];
  if (value.verified !== false && value.report !== undefined) {
    lines.push('', L(zh, 'Verification against authoritative sources:', '权威源核验：'));
    for (const line of value.report) lines.push(`- ${line}`);
    if ((value.corrections ?? []).length > 0) {
      lines.push(L(zh,
        `Corrected fields in ${value.corrections.length} record${value.corrections.length === 1 ? '' : 's'}:`,
        `更正了 ${value.corrections.length} 条记录的字段：`));
      for (const correction of value.corrections) {
        lines.push(`- ${correction.DOI}: ${correction.fields.join(', ')}`);
      }
    }
  } else if (value.report !== undefined) {
    lines.push('', L(zh, `Verification: ${value.report[0] ?? 'skipped'}`, `核验：${value.report[0] ?? '已跳过'}`));
  }
  lines.push(
    '',
    L(zh, 'Files:', '文件：'),
    ...(value.files ?? []).map((file) => `- ${file.name} (${file.bytes} bytes)`),
    '',
    L(zh,
      `Zotero: File → Import → ${value.dir}\\refs.ris`,
      `Zotero：文件 → 导入 → ${value.dir}\\refs.ris`),
    L(zh,
      `EndNote: File → Import → EndNote XML → ${value.dir}\\refs.endnote.xml`,
      `EndNote：文件 → 导入 → EndNote XML → ${value.dir}\\refs.endnote.xml`),
  );
  return lines.join('\n');
}

/** Render a library status result as text for the model. */
function renderLibraryStatus(value, zh) {
  const lines = [L(zh, `Library status — source: ${value.source}.`, `文库状态 — 来源：${value.source}。`)];
  for (const [label, status] of [['Zotero', value.zotero], ['EndNote', value.endnote]]) {
    if (status === undefined) continue;
    if (status.running === false) lines.push(L(zh, `- ${label}: not running or not reachable. ${status.note ?? ''}`.trimEnd(), `- ${label}：未运行或不可达。${status.note ?? ''}`.trimEnd()));
    else if (status.error !== undefined) lines.push(L(zh, `- ${label}: running, but the request was refused — ${status.error}`, `- ${label}：在运行，但请求被拒绝 — ${status.error}`));
    else if (status.available === false) lines.push(L(zh, `- ${label}: no readable library found. ${status.note ?? ''}`.trimEnd(), `- ${label}：未找到可读文库。${status.note ?? ''}`.trimEnd()));
    else if (label === 'Zotero') lines.push(L(zh, `- Zotero: ready (v${status.version ?? '?'}), ${status.items} top-level items.`, `- Zotero：就绪（v${status.version ?? '?'}），${status.items} 个顶层条目。`));
    else lines.push(L(zh, `- EndNote: ${status.readable}/${status.libraries} libraries readable, ${status.records} records (${status.withDoi} with a DOI). Largest: ${status.largest ?? '(none)'}`, `- EndNote：${status.readable}/${status.libraries} 个文库可读，${status.records} 条记录（${status.withDoi} 条带 DOI）。最大：${status.largest ?? '(无)'}`));
  }
  return lines.join('\n');
}

/** Render a library read result as text for the model. */
function renderLibrary(value, zh) {
  if (value.action === 'status') return renderLibraryStatus(value, zh);
  const lines = [];
  if (value.action === 'list') {
    if ((value.libraries ?? []).length > 0) {
      lines.push(L(zh, `EndNote libraries (${value.libraries.length}):`, `EndNote 文库（${value.libraries.length}）：`));
      for (const library of value.libraries) {
        lines.push(library.readable === true
          ? L(zh,
            `- ${library.name}: ${library.records} records, ${library.withDoi ?? 0} with a DOI, in ${library.file}`,
            `- ${library.name}：${library.records} 条记录，${library.withDoi ?? 0} 条带 DOI，位于 ${library.file}`)
          : L(zh,
            `- ${library.name}: not readable (${library.error ?? 'unknown'}) — ${library.file}`,
            `- ${library.name}：不可读（${library.error ?? '未知'}）— ${library.file}`));
      }
    }
    if (value.zotero !== undefined) {
      lines.push(value.zotero.available === true
        ? L(zh, `Zotero collections (${(value.collections ?? []).length}):`, `Zotero 分类（${(value.collections ?? []).length}）：`)
        : L(zh, `Zotero: ${value.zotero.error ?? value.zotero.note ?? 'not available'}`, `Zotero：${value.zotero.error ?? value.zotero.note ?? '不可用'}`));
      for (const collection of value.collections ?? []) {
        lines.push(`- ${collection.name}${collection.items === undefined ? '' : ` (${collection.items} items)`} — key ${collection.key}`);
      }
    }
    return lines.join('\n');
  }
  lines.push(L(zh, `Read ${value.returned} of ${value.total} records from ${value.scope}.`, `从 ${value.scope} 读取 ${value.returned}/${value.total} 条记录。`));
  for (const record of (value.records ?? []).slice(0, 50)) lines.push(`- ${brief(record)}`);
  if (value.returned > 50) lines.push(L(zh, `… and ${value.returned - 50} more (full list in the returned records).`, `… 以及另外 ${value.returned - 50} 条（完整列表在返回的 records 中）。`));
  if (value.saved !== undefined) lines.push(L(zh,
    `Saved to collection "${value.saved.collection}": ${value.saved.added} added, ${value.saved.total} total. Pass collection: "${value.saved.collection}" to ref_format / ref_export.`,
    `已存入集合「${value.saved.collection}」：新增 ${value.saved.added} 条，共 ${value.saved.total} 条。后续用 collection: "${value.saved.collection}" 传给 ref_format / ref_export。`));
  if (value.note !== undefined) lines.push(value.note);
  if ((value.records ?? []).length > 0 && value.saved === undefined) {
    lines.push('', L(zh, 'Records (pass to ref_format or ref_export as `records`):', '记录（可作为 `records` 传给 ref_format / ref_export）：'));
    lines.push(JSON.stringify(value.records, null, 2));
  }
  return lines.join('\n');
}

/** Render the collection result as text for the model. */
function renderCollections(value, zh) {
  if (value.action === 'list') {
    const lines = [L(zh, `Collections in ${value.dataDir}: ${(value.collections ?? []).length}`, `集合（位于 ${value.dataDir}）：${(value.collections ?? []).length} 个`)];
    for (const collection of value.collections ?? []) {
      lines.push(`- ${collection.name} (${collection.count} ${L(zh, 'records', '条')}${collection.updatedAt === undefined ? '' : `, ${L(zh, 'updated', '更新于')} ${collection.updatedAt}`})`);
    }
    if ((value.collections ?? []).length === 0) lines.push(L(zh, '(none yet — `ref_lookup` or `ref_import` with a `collection` creates one)', '（暂无 — 用 `ref_lookup` 或 `ref_import` 并传 `collection` 即可创建）'));
    return lines.join('\n');
  }
  if (value.action === 'delete') {
    return value.deleted
      ? L(zh, `Deleted collection "${value.name}" (${value.file}).`, `已删除集合「${value.name}」（${value.file}）。`)
      : L(zh, `No collection named "${value.name}" to delete.`, `没有名为「${value.name}」的集合可删除。`);
  }
  const lines = [L(zh, `Collection "${value.name}": ${value.count} records (${value.file}).`, `集合「${value.name}」：${value.count} 条记录（${value.file}）。`)];
  for (const record of (value.records ?? []).slice(0, 50)) lines.push(`- ${brief(record)}`);
  if ((value.records ?? []).length > 50) lines.push(L(zh, `… and ${value.records.length - 50} more.`, `… 以及另外 ${value.records.length - 50} 条。`));
  return lines.join('\n');
}

export { saveCollection, buildPack, writePack };
