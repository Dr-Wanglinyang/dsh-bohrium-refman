/**
 * Read an EndNote library.
 *
 * EndNote 21 has no COM interface (`EndNote.Application` is not registered),
 * but an `.enl` library *is* a SQLite database, and Node ships `node:sqlite`.
 * Reading it read-only never writes to, locks, or migrates the user's library,
 * so this is a real read of the live library rather than a file-level exchange.
 *
 * EndNote locks an `.enl` it currently has open, and the file lags behind
 * unsaved edits, so the library's own shadow database
 * (`<library>.Data/sdb/sdb.eni`) is read instead whenever it is the fresher of
 * the two. See {@link openLibrary}.
 *
 * Everything here is plain Node so the Bohrium host reuses it unchanged.
 */

import { copyFileSync, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { normalizeRecord, toCslType, cleanDoi, hasContent } from './model.js';

/**
 * EndNote reference type id → type name, from the table EndNote itself ships:
 * the installed `<EndNote>/XML Support/RefTypeTableEN9.xml` and the active
 * `%APPDATA%/EndNote/RefTypeTable.xml` agree on every id below, so these names
 * survive an upgrade of the type table.
 */
export const ENDNOTE_TYPE_NAME = new Map([
  [0, 'Journal Article'], [1, 'Book'], [2, 'Thesis'], [3, 'Conference Proceedings'],
  [4, 'Personal Communication'], [5, 'Newspaper Article'], [6, 'Computer Program'],
  [7, 'Book Section'], [8, 'Magazine Article'], [9, 'Edited Book'], [10, 'Report'],
  [11, 'Map'], [12, 'Audiovisual Material'], [13, 'Artwork'], [14, 'Unused 1'],
  [15, 'Patent'], [16, 'Web Page'], [17, 'Bill'], [18, 'Case'], [19, 'Hearing'],
  [20, 'Manuscript'], [21, 'Film or Broadcast'], [22, 'Statute'], [23, 'Unused 2'],
  [24, 'Unused 3'], [25, 'Figure'], [26, 'Chart or Table'], [27, 'Equation'],
  [28, 'Electronic Article'], [29, 'Electronic Book'], [30, 'Online Database'],
  [31, 'Generic'], [32, 'Government Document'], [33, 'Conference Paper'],
  [34, 'Online Multimedia'], [35, 'Classical Work'],
  [36, 'Legal Rule or Regulation'], [37, 'Unpublished Work'],
  [42, 'Aggregated Database'], [43, 'Blog'], [44, 'Catalog'], [45, 'Pamphlet'],
  [46, 'Serial'], [47, 'Standard'], [48, 'Dataset'], [49, 'Electronic Book Section'],
  [50, 'Music'], [51, 'Podcast'], [52, 'Press Release'], [53, 'Interview'],
  [54, 'Discussion Forum'], [55, 'Social Media'], [56, 'Television Episode'],
  [57, 'Multimedia Application'],
]);

/**
 * EndNote type name → CSL type. Names the generic CSL vocabulary has no term
 * for map to the closest CSL type rather than being dropped.
 */
const NAME_TO_CSL = new Map(Object.entries({
  'journal article': 'article-journal',
  'electronic article': 'article-journal',
  'newspaper article': 'article-newspaper',
  'magazine article': 'article-magazine',
  book: 'book',
  'electronic book': 'book',
  'edited book': 'book',
  'book section': 'chapter',
  'electronic book section': 'chapter',
  'conference proceedings': 'paper-conference',
  'conference paper': 'paper-conference',
  thesis: 'thesis',
  report: 'report',
  'web page': 'webpage',
  'electronic source': 'webpage',
  'online database': 'webpage',
  'aggregated database': 'webpage',
  'online multimedia': 'webpage',
  'computer program': 'software',
  'multimedia application': 'software',
  dataset: 'dataset',
  patent: 'patent',
  manuscript: 'manuscript',
  'unpublished work': 'manuscript',
  'government document': 'report',
  map: 'map',
  artwork: 'graphic',
  figure: 'figure',
  'chart or table': 'figure',
  'audiovisual material': 'motion_picture',
  'film or broadcast': 'motion_picture',
  'television episode': 'broadcast',
  podcast: 'broadcast',
  statute: 'legislation',
  bill: 'bill',
  case: 'legal_case',
  hearing: 'hearing',
  'legal rule or regulation': 'regulation',
  'personal communication': 'personal_communication',
  interview: 'interview',
  'press release': 'document',
  'discussion forum': 'post',
  'social media': 'post',
  blog: 'post-weblog',
  serial: 'periodical',
  standard: 'standard',
  pamphlet: 'pamphlet',
  catalog: 'book',
  'classical work': 'classic',
  music: 'song',
  equation: 'document',
  generic: 'document',
}));

/** Map an EndNote `reference_type` integer to a CSL type. */
export function endnoteTypeToCsl(number) {
  const name = ENDNOTE_TYPE_NAME.get(Number(number));
  if (name === undefined) return 'document';
  const direct = NAME_TO_CSL.get(name.toLowerCase());
  if (direct !== undefined) return direct;
  // Fall back through the shared mapper, then to a safe generic.
  const viaShared = toCslType(name);
  return viaShared === 'article-journal' ? 'document' : viaShared;
}

/** ISSN shape, e.g. `0168-1699`. */
const ISSN_PATTERN = /^\d{4}-\d{3}[\dXx]$/;
/** A real URL, as opposed to EndNote's internal `<Go to ISI>://…` markers. */
const REAL_URL = /^(?:https?|ftp):\/\//i;

/**
 * Directories an EndNote library plausibly lives in, most likely first.
 * @returns {string[]} existing directories.
 */
export function defaultEndNoteDirs() {
  const home = os.homedir();
  const candidates = [
    process.env.DSH_ENDNOTE_DIR,
    path.join(home, 'Documents'),
    path.join(home, 'Desktop'),
    path.join(home, 'OneDrive', 'Documents'),
    path.join(home, 'AppData', 'Roaming', 'EndNote'),
  ].filter((dir) => typeof dir === 'string' && dir !== '');
  return [...new Set(candidates)].filter((dir) => existsSync(dir));
}

/**
 * EndNote keeps a live copy of the library beside the `.enl`, under
 * `<library>.Data/sdb/sdb.eni`. It is the same schema — the same `refs` table —
 * and it matters for two reasons: EndNote holds an exclusive lock on an `.enl`
 * it has open (uncopyable, so a snapshot cannot rescue it either), and the
 * `.enl` is only flushed on save, so the shadow often holds records the `.enl`
 * does not yet have (observed: 143 records vs 28 in the same open library).
 * @param {string} file absolute path to the `.enl`.
 * @returns {string} the shadow database path, whether or not it exists.
 */
export function shadowFile(file) {
  const base = path.basename(file, path.extname(file));
  return path.join(path.dirname(file), `${base}.Data`, 'sdb', 'sdb.eni');
}

/** Count the live rows in an open database, which is also the schema check. */
function countRefs(db) {
  return Number(db.prepare('SELECT COUNT(*) AS total FROM refs WHERE IFNULL(trash_state, 0) = 0').get().total);
}

/**
 * Open one database file read-only and prove it really holds a `refs` table.
 * A wrong-schema file must be rejected here, not later, so it can lose to a
 * sibling candidate instead of failing the whole read.
 * @param {string} file
 * @returns {Promise<{ db: object, records: number, cleanup: () => void }>}
 */
async function openRefsDb(file) {
  const { DatabaseSync } = await import('node:sqlite');
  let db = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const records = countRefs(db);
    return {
      db,
      records,
      cleanup: () => {
        try {
          db.close();
        } catch {
          /* already closed */
        }
      },
    };
  } catch (error) {
    try {
      db?.close();
    } catch {
      /* nothing to close */
    }
    throw error;
  }
}

/**
 * Open one candidate file, falling back to a snapshot copy when it is locked at
 * that moment. The snapshot is deleted before returning, so nothing of the
 * user's data is left behind in temp.
 * @param {string} file
 * @returns {Promise<{ db: object, records: number, cleanup: () => void }>}
 */
async function openCandidate(file) {
  try {
    return await openRefsDb(file);
  } catch (error) {
    // A locked database is the one recoverable case: copy, read the copy.
    if (!/lock|busy|unable to open/i.test(String(error?.message))) throw error;
    const directory = mkdtempSync(path.join(os.tmpdir(), 'refman-enl-'));
    try {
      const snapshot = path.join(directory, 'snapshot.enl');
      copyFileSync(file, snapshot);
      const opened = await openRefsDb(snapshot);
      return {
        ...opened,
        cleanup: () => {
          opened.cleanup();
          rmSync(directory, { recursive: true, force: true });
        },
      };
    } catch (inner) {
      rmSync(directory, { recursive: true, force: true });
      throw inner;
    }
  }
}

/**
 * Open a library for reading, choosing between its `.enl` and its shadow.
 *
 * The fresher of the two wins (by file timestamp), because the shadow is only
 * written when EndNote has the library open and the `.enl` only when it saves.
 * A tie keeps the `.enl`, the canonical store. Whichever loses is closed
 * immediately so a single read never holds two handles.
 * @param {string} file absolute path to the `.enl`.
 * @returns {Promise<{ db: object, records: number, kind: 'library' | 'shadow', file: string, cleanup: () => void }>}
 */
export async function openLibrary(file) {
  const shadow = shadowFile(file);
  const candidates = [{ file, kind: 'library' }];
  if (shadow.toLowerCase() !== file.toLowerCase() && existsSync(shadow)) {
    candidates.push({ file: shadow, kind: 'shadow' });
  }

  const usable = [];
  const failures = [];
  for (const candidate of candidates) {
    try {
      const opened = await openCandidate(candidate.file);
      usable.push({ ...opened, kind: candidate.kind, file: candidate.file, mtime: statSync(candidate.file).mtimeMs });
    } catch (error) {
      failures.push(`${path.basename(candidate.file)}: ${String(error?.message ?? error)}`);
    }
  }
  if (usable.length === 0) {
    throw new Error(`Cannot read ${path.basename(file)} — ${failures.join('; ') || 'no readable database found'}`);
  }

  usable.sort((a, b) => b.mtime - a.mtime || (a.kind === 'library' ? -1 : 1));
  const [chosen, ...rest] = usable;
  for (const other of rest) other.cleanup();
  return chosen;
}

/**
 * Whether a file is an EndNote library, and how many usable records it holds.
 * A non-SQLite or uninitialised `.enl` (EndNote leaves empty stubs around) is
 * reported as unreadable rather than thrown, because one bad file in
 * Documents must not hide the good ones.
 * @param {string} file
 * @returns {Promise<object>} a library descriptor.
 */
export async function describeLibrary(file) {
  const stats = existsSync(file) ? statSync(file) : null;
  const base = {
    name: path.basename(file),
    file,
    bytes: stats?.size ?? 0,
    modified: stats?.mtime.toISOString() ?? null,
  };
  let handle;
  try {
    handle = await openLibrary(file);
    return { ...base, ...describeOpen(handle) };
  } catch (error) {
    return { ...base, readable: false, records: 0, error: String(error?.message ?? error).slice(0, 200) };
  } finally {
    handle?.cleanup();
  }
}

/**
 * Summarise an open handle, naming which of the two stores answered so a caller
 * can tell "EndNote has this open and unsaved" from "this is the saved file".
 * @param {{ db: object, records: number, kind: string, file: string }} handle
 * @returns {object}
 */
function describeOpen(handle) {
  // Trashed rows must be excluded here too, or the DOI count can exceed the
  // record count it is meant to describe (observed: 19 of 10).
  const doi = handle.db.prepare(
    "SELECT COUNT(*) AS total FROM refs WHERE IFNULL(trash_state, 0) = 0 AND electronic_resource_number LIKE '10.%'",
  ).get();
  const types = handle.db.prepare(
    'SELECT reference_type AS n, COUNT(*) AS c FROM refs WHERE IFNULL(trash_state, 0) = 0 GROUP BY reference_type ORDER BY c DESC',
  ).all();
  const total = Number(handle.db.prepare('SELECT COUNT(*) AS total FROM refs').get().total);
  return {
    readable: true,
    source: handle.kind,
    sourceFile: handle.file,
    records: handle.records,
    trashed: total - handle.records,
    withDoi: Number(doi.total),
    types: types.map((entry) => ({
      type: ENDNOTE_TYPE_NAME.get(Number(entry.n)) ?? `Unknown (${entry.n})`,
      count: Number(entry.c),
    })),
  };
}

/**
 * Find every EndNote library under the given directories.
 * @param {{ dirs?: string[] }} [options]
 * @returns {Promise<object[]>} descriptors, readable ones first by record count.
 */
export async function discoverLibraries(options = {}) {
  const dirs = Array.isArray(options.dirs) && options.dirs.length > 0 ? options.dirs : defaultEndNoteDirs();
  const seen = new Set();
  const files = [];
  for (const dir of dirs) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.enl')) continue;
      const file = path.join(dir, entry.name);
      if (seen.has(file.toLowerCase())) continue;
      seen.add(file.toLowerCase());
      files.push(file);
    }
  }
  const described = [];
  for (const file of files) {
    try {
      described.push(await describeLibrary(file));
    } catch (error) {
      described.push({
        name: path.basename(file),
        file,
        readable: false,
        records: 0,
        error: String(error?.message ?? error).slice(0, 200),
      });
    }
  }
  return described.sort((a, b) => Number(b.readable) - Number(a.readable) || b.records - a.records || a.name.localeCompare(b.name));
}

/**
 * Resolve a user-supplied library reference — a full path, a file name, or a
 * bare library name without the extension — against the discovered libraries.
 * @param {string} want
 * @param {object[]} [libraries] descriptors from {@link discoverLibraries}.
 * @returns {Promise<object>} the matching descriptor.
 */
export async function findLibrary(want, libraries) {
  const list = libraries ?? (await discoverLibraries());
  const text = String(want ?? '').trim();
  if (text === '') {
    const best = list.find((library) => library.readable && library.records > 0);
    if (best === undefined) {
      throw new Error(`No readable EndNote library with records found. Searched: ${defaultEndNoteDirs().join(', ') || '(no standard directory exists)'}`);
    }
    return best;
  }
  if (existsSync(text)) {
    const found = list.find((library) => library.file.toLowerCase() === path.resolve(text).toLowerCase());
    return found ?? (await describeLibrary(path.resolve(text)));
  }
  const needle = path.basename(text).toLowerCase().replace(/\.enl$/, '');
  // An exact name must beat a longer one that merely contains it: without this
  // "My EndNote Library111" silently resolved to "My EndNote Library1111",
  // reading a different library than the one asked for.
  const nameOf = (library) => path.basename(library.file, '.enl').toLowerCase();
  const exact = list.filter((library) => nameOf(library) === needle);
  if (exact.length > 0) return exact.find((library) => library.readable) ?? exact[0];
  const matches = list.filter((library) => nameOf(library).includes(needle));
  if (matches.length === 0) {
    throw new Error(`No EndNote library matches "${want}". Available: ${list.map((library) => library.name).join(', ') || '(none)'}`);
  }
  if (matches.length > 1) {
    const readable = matches.filter((library) => library.readable);
    if (readable.length > 1) {
      throw new Error(`EndNote library name "${want}" is ambiguous: ${matches.map((library) => library.name).join(', ')}. Give the full name.`);
    }
    return readable[0] ?? matches[0];
  }
  return matches[0];
}

/**
 * Map one EndNote `refs` row onto a CSL record.
 *
 * Field placement is EndNote's own convention, verified against real libraries:
 * the DOI lives in `electronic_resource_number`, the journal in
 * `secondary_title`, and the `isbn` column doubles as the ISSN column for
 * journal articles (`0168-1699`), so the value's shape decides which field it
 * becomes — trusting the column name alone would file every journal ISSN as an
 * ISBN.
 * @param {object} row a row from `refs`.
 * @returns {object} a CSL record.
 */
export function rowToCsl(row) {
  const raw = {
    type: endnoteTypeToCsl(row.reference_type),
    title: row.title,
    'container-title': row.secondary_title || row.alternate_title || undefined,
    volume: row.volume || undefined,
    issue: row.number || undefined,
    page: row.pages || undefined,
    publisher: row.publisher || undefined,
    'publisher-place': row.place_published || undefined,
    edition: row.edition || undefined,
    abstract: row.abstract || undefined,
    language: row.language || undefined,
    URL: typeof row.url === 'string' && REAL_URL.test(row.url.trim()) ? row.url.trim() : undefined,
    author: splitAuthors(row.author),
    editor: splitAuthors(row.secondary_author),
  };

  const doi = cleanDoi(row.electronic_resource_number);
  if (doi !== undefined) raw.DOI = doi;

  const series = typeof row.isbn === 'string' ? row.isbn.trim() : '';
  if (series !== '') {
    if (ISSN_PATTERN.test(series)) raw.ISSN = series;
    else raw.ISBN = series;
  }

  const accession = typeof row.accession_number === 'string' ? row.accession_number.trim() : '';
  // EndNote stores a bare number as the PubMed id; `WOS:…` is a Web of Science
  // accession, which is not a CSL identifier and must not be passed off as one.
  if (/^\d{6,9}$/.test(accession)) raw.PMID = accession;

  const keyword = typeof row.keywords === 'string' ? row.keywords : '';
  if (keyword.trim() !== '') raw.keyword = keyword.split(/[;；\r\n]+/).map((word) => word.trim()).filter((word) => word !== '');

  const year = Number.parseInt(String(row.year ?? ''), 10);
  const dateText = typeof row.date === 'string' ? row.date : '';
  const dateParts = parseEndNoteDate(dateText, Number.isFinite(year) ? year : undefined);
  if (dateParts !== undefined) raw.issued = dateParts;

  return normalizeRecord(raw);
}

/**
 * Split EndNote's `\r`-joined author string into CSL author objects.
 * Each entry is `Family, Given` for Western names and a bare full name for
 * CJK names, which `makeAuthor` already handles both of.
 * @param {unknown} value the raw column value.
 * @returns {Array<{ family?: string, given?: string, literal?: string }>}
 */
function splitAuthors(value) {
  if (typeof value !== 'string') return [];
  return value
    .split(/[\r\n]+/)
    .map((name) => name.trim())
    .filter((name) => name !== '' && name !== '.')
    .map((name) => {
      const comma = name.indexOf(',');
      if (comma >= 0) {
        const family = name.slice(0, comma).trim();
        const given = name.slice(comma + 1).trim();
        return given === '' ? { family } : { family, given };
      }
      return { literal: name };
    });
}

/** Month names EndNote writes into the free `date` field. */
const MONTHS = new Map(['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
  .map((name, index) => [name, index + 1]));

/**
 * Read EndNote's `date` column, which holds anything from `May` to
 * `2024/05/17` — and, when it holds a full date, its own year beats the
 * separate `year` column.
 * @param {string} text the raw `date` value.
 * @param {number | undefined} fallbackYear the `year` column.
 * @returns {object | undefined} a CSL date object.
 */
function parseEndNoteDate(text, fallbackYear) {
  const value = text.trim();
  if (value === '') return fallbackYear === undefined ? undefined : dateOf(fallbackYear);
  const full = value.match(/(\d{4})[/-](\d{1,2})(?:[/-](\d{1,2}))?/);
  if (full !== null) return dateOf(Number(full[1]), Number(full[2]), full[3] === undefined ? undefined : Number(full[3]));
  const month = MONTHS.get(value.slice(0, 3).toLowerCase());
  if (month !== undefined && fallbackYear !== undefined) return dateOf(fallbackYear, month);
  if (fallbackYear !== undefined) return dateOf(fallbackYear);
  const stray = value.match(/\b(\d{4})\b/);
  return stray === null ? undefined : dateOf(Number(stray[1]));
}

/** Build a CSL `issued` object from calendar parts. */
function dateOf(year, month, day) {
  return { 'date-parts': [[year, ...(month === undefined ? [] : [month]), ...(day === undefined ? [] : [day])]] };
}

/**
 * Read records out of one EndNote library.
 * @param {string} file absolute path to the `.enl`.
 * @param {{ limit?: number, offset?: number, ids?: number[], includeTrashed?: boolean, query?: string }} [options]
 * @returns {Promise<{ records: object[], total: number, returned: number, skipped: number, library: object }>}
 */
export async function readLibrary(file, options = {}) {
  const handle = await openLibrary(file);
  try {
    const stats = existsSync(file) ? statSync(file) : null;
    const descriptor = {
      name: path.basename(file),
      file,
      bytes: stats?.size ?? 0,
      modified: stats?.mtime.toISOString() ?? null,
      ...describeOpen(handle),
    };
    const includeTrashed = options.includeTrashed === true;
    const where = [];
    const params = [];
    if (!includeTrashed) where.push('IFNULL(trash_state, 0) = 0');
    if (Array.isArray(options.ids) && options.ids.length > 0) {
      where.push(`id IN (${options.ids.map(() => '?').join(',')})`);
      params.push(...options.ids);
    }
    const query = typeof options.query === 'string' ? options.query.trim() : '';
    if (query !== '') {
      // Substring match over the fields a person would search by; EndNote's own
      // collations are unavailable to us, so this is a plain LIKE scan.
      where.push('(title LIKE ? OR author LIKE ? OR secondary_title LIKE ? OR electronic_resource_number LIKE ?)');
      const like = `%${query}%`;
      params.push(like, like, like, like);
    }
    const clause = where.length === 0 ? '' : ` WHERE ${where.join(' AND ')}`;
    const total = Number(handle.db.prepare(`SELECT COUNT(*) AS c FROM refs${clause}`).get(...params).c);
    const limit = Number.isFinite(Number(options.limit)) && Number(options.limit) > 0 ? Math.min(Number(options.limit), 5000) : 500;
    const offset = Number.isFinite(Number(options.offset)) && Number(options.offset) > 0 ? Number(options.offset) : 0;
    const rows = handle.db.prepare(
      `SELECT * FROM refs${clause} ORDER BY id LIMIT ? OFFSET ?`,
    ).all(...params, limit, offset);
    // EndNote keeps blank placeholder rows too; see `hasContent`.
    const mapped = rows.map((row) => ({ ...rowToCsl(row), id: `endnote:${path.basename(file, '.enl')}:${row.id}` }));
    const records = mapped.filter((record) => hasContent(record));
    return { records, total, returned: records.length, skipped: mapped.length - records.length, library: descriptor };
  } finally {
    handle.cleanup();
  }
}
