/**
 * EndNote `.ens` style metadata.
 *
 * An `.ens` file is a nested chunk store: `tag(2) flags(2) length(4)` big-endian
 * header, then `length - 8` bytes of body, with `FB FB` separators between
 * siblings. Text inside is UTF-16BE. The layout is EndNote's own and is not
 * documented, so the tags this module reads are the ones measured across the
 * 509 styles EndNote 21 ships:
 *
 * - `0x1010` style name (`Nature-20230801`),
 * - `0x1013` short title (`Nature Style Guide`),
 * - `0x1014` category (`Science`),
 * - `0x1015` author guidelines text,
 * - `0x1017` publisher (`Nature Publishing Group`).
 *
 * Only metadata is read. The formatting template inside is a private template
 * language with grouping conditions, punctuation suppression and rich text;
 * reproducing it faithfully is a reverse-engineering project of its own, so
 * rendering goes through a matching CSL style instead (see `lib/stylelib.js`)
 * and the panel states which CSL style was used.
 *
 * @module dsh-bohrium-refman/lib/ens
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Separator bytes between sibling chunks. */
const SEPARATOR = 0xfb;
/** Deepest nesting this reader descends into. */
const MAX_DEPTH = 6;

/** Metadata tags this reader understands. */
const TAGS = {
  name: 0x1010,
  shortTitle: 0x1013,
  category: 0x1014,
  guidelines: 0x1015,
  publisher: 0x1017,
};

/**
 * Decode UTF-16BE bytes into text, dropping control characters that EndNote
 * leaves in some titles (they render as tofu and break searching).
 * @param {Buffer} buffer
 * @returns {string}
 */
function decodeUtf16be(buffer) {
  if (buffer.length < 2) return '';
  const end = buffer.length % 2 === 0 ? buffer.length : buffer.length - 1;
  const parts = [];
  for (let i = 0; i < end; i += 2) {
    const code = buffer.readUInt16BE(i);
    if (code === 0) continue;
    if (code < 0x20) continue;
    if (code >= 0xd800 && code <= 0xdfff) continue;
    if (code === 0xfffd) continue;
    parts.push(String.fromCharCode(code));
  }
  return parts.join('').trim();
}

/**
 * Walk the chunk tree, collecting the first occurrence of every tag of
 * interest. Sibling chunks are separated by `FB FB` runs of unpredictable
 * length, so the separator is skipped rather than counted.
 *
 * @param {Buffer} buffer
 * @returns {Map<number, string>} tag → decoded text of the first body found.
 */
function collectMetadata(buffer) {
  const found = new Map();
  const wanted = new Set(Object.values(TAGS));

  /** @param {number} start @param {number} end @param {number} depth */
  const walk = (start, end, depth) => {
    let offset = start;
    let guard = 0;
    while (offset + 8 <= end && guard < 100_000) {
      guard += 1;
      const tag = buffer.readUInt16BE(offset);
      const size = buffer.readUInt32BE(offset + 4);
      // `size` counts the 8-byte header; anything else means a misaligned
      // position, and advancing one byte would resynchronise.
      if (size < 8 || offset + size > end) {
        offset += 1;
        continue;
      }
      const body = buffer.subarray(offset + 8, offset + size);
      if (wanted.has(tag) && !found.has(tag)) {
        const text = decodeUtf16be(body);
        if (text !== '') found.set(tag, text);
      }
      // A body may itself be a chunk sequence; those always start with a
      // structure tag (0x10xx or 0x20xx).
      if (depth < MAX_DEPTH && body.length >= 8) {
        const inner = body.readUInt16BE(0);
        if (inner >= 0x1000 && inner <= 0x2fff) walk(offset + 8, offset + size, depth + 1);
      }
      if (found.size === wanted.size) return;
      offset += size;
      while (offset + 1 < end && buffer[offset] === SEPARATOR && buffer[offset + 1] === SEPARATOR) offset += 2;
    }
  };

  // The file header is itself one chunk (`RSFTSTYL`), so start at 0.
  walk(0, buffer.length, 0);
  return found;
}

/**
 * Read one `.ens` style's metadata.
 * @param {string} file absolute path.
 * @returns {{
 *   file: string,
 *   slug: string,
 *   name: string,
 *   shortTitle: string,
 *   category: string,
 *   publisher: string,
 *   guidelines: string,
 *   bytes: number,
 * }}
 */
export function readEns(file) {
  const buffer = readFileSync(file);
  const meta = collectMetadata(buffer);
  const base = path.basename(file, path.extname(file)).trim();
  return {
    file,
    slug: base,
    // 5 of the 509 shipped styles carry no name chunk and their file name is
    // the only label available, so falling back keeps full coverage.
    name: meta.get(TAGS.name) ?? base,
    shortTitle: meta.get(TAGS.shortTitle) ?? '',
    category: meta.get(TAGS.category) ?? '',
    publisher: meta.get(TAGS.publisher) ?? '',
    guidelines: (meta.get(TAGS.guidelines) ?? meta.get(TAGS.shortTitle) ?? '').slice(0, 400),
    bytes: buffer.length,
  };
}

/**
 * Directories EndNote keeps styles in, most specific first.
 * @returns {string[]}
 */
export function defaultEnsDirs() {
  const home = os.homedir();
  const configured = process.env.DSH_ENDNOTE_STYLE_DIR;
  const list = [];
  if (typeof configured === 'string' && configured.trim() !== '') list.push(configured.trim());
  if (process.env.APPDATA !== undefined) list.push(path.join(process.env.APPDATA, 'EndNote'));
  if (process.env['ProgramFiles(x86)'] !== undefined) {
    list.push(path.join(process.env['ProgramFiles(x86)'], 'EndNote 21', 'Styles'));
  }
  if (process.env.ProgramFiles !== undefined) {
    list.push(path.join(process.env.ProgramFiles, 'EndNote 21', 'Styles'));
  }
  list.push(path.join(home, 'Documents', 'EndNote', 'Styles'));
  list.push(path.join(home, 'Documents', 'EndNote'));
  return [...new Set(list)];
}

/**
 * Every `.ens` on this machine.
 *
 * The directory listing is cached for the life of the process because the
 * installed styles never change while the panel is open, and each file is read
 * once — 509 files is ~12 MB, well worth memoising.
 *
 * @param {{ dirs?: string[], refresh?: boolean }} [options]
 * @returns {{
 *   styles: Array<ReturnType<typeof readEns>>,
 *   dirs: Array<{ dir: string, found: number, error?: string }>,
 * }}
 */
export function discoverEnsStyles(options = {}) {
  const { dirs = defaultEnsDirs(), refresh = false } = options;
  const cacheKey = dirs.join('|');
  if (!refresh && ensCache !== undefined && ensCache.key === cacheKey) return ensCache.value;

  const styles = [];
  const seen = new Set();
  const report = [];
  for (const dir of dirs) {
    let names;
    try {
      names = readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      report.push({ dir, found: 0, error: error instanceof Error ? error.message : String(error) });
      continue;
    }
    let found = 0;
    for (const entry of names) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.ens')) continue;
      const file = path.join(dir, entry.name);
      if (seen.has(file.toLowerCase())) continue;
      seen.add(file.toLowerCase());
      try {
        styles.push(readEns(file));
        found += 1;
      } catch {
        /* one unreadable style must not hide the other 508 */
      }
    }
    report.push({ dir, found });
  }
  styles.sort((a, b) => a.name.localeCompare(b.name));
  const value = { styles, dirs: report };
  ensCache = { key: cacheKey, value };
  return value;
}

/** @type {{ key: string, value: ReturnType<typeof discoverEnsStyles> } | undefined} */
let ensCache;

/**
 * Look one style up by file name, style name or short title.
 * @param {string} want
 * @param {Array<ReturnType<typeof readEns>>} [styles]
 * @returns {ReturnType<typeof readEns> | undefined}
 */
export function findEnsStyle(want, styles) {
  const query = String(want ?? '').trim().toLowerCase();
  if (query === '') return undefined;
  const list = styles ?? discoverEnsStyles().styles;
  const exact = list.find((style) => style.slug.toLowerCase() === query || style.name.toLowerCase() === query);
  if (exact !== undefined) return exact;
  const short = list.find((style) => style.shortTitle.toLowerCase() === query);
  if (short !== undefined) return short;
  return list.find((style) => style.name.toLowerCase().includes(query) || style.slug.toLowerCase().includes(query));
}

/**
 * Whether a path is a readable file, used to keep directory reports honest.
 * @param {string} file
 * @returns {boolean}
 */
export function isFile(file) {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

export { TAGS as ENS_TAGS };
