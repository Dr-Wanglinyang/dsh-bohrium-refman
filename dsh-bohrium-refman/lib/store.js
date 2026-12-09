/**
 * Named collections on disk.
 *
 * A collection is a named list of CSL records stored as JSON under
 * `~/.dsh/bohrium-refman/collections/`. Keeping it as plain files means the
 * same store moves to the Bohrium host unchanged, and a person can read or
 * edit a collection without the plugin.
 */

import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { hasContent, normalizeRecord } from './model.js';

/**
 * Root data directory. `DSH_BOHRIUM_REFMAN_DIR` overrides it so a test or a
 * host with a different layout can redirect the store; otherwise it lives under
 * the host's `$DSH_HOME`, falling back to `~/.dsh/bohrium-refman`.
 * @returns {string} an absolute directory path.
 */
export function dataDir() {
  const override = process.env.DSH_BOHRIUM_REFMAN_DIR;
  if (typeof override === 'string' && override.trim() !== '') return path.resolve(override);
  const dshHome = process.env.DSH_HOME;
  if (typeof dshHome === 'string' && dshHome.trim() !== '') return path.join(dshHome, 'bohrium-refman');
  return path.join(os.homedir(), '.dsh', 'bohrium-refman');
}

/** Directory holding one JSON file per collection. */
export function collectionsDir() {
  return path.join(dataDir(), 'collections');
}

/**
 * Turn a user-visible collection name into a safe file name.
 * @param {string} name the collection name.
 * @returns {string} a file-name-safe slug.
 */
export function slugOf(name) {
  const slug = String(name ?? '').trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 80);
  return slug === '' ? 'untitled' : slug;
}

/** Absolute path of one collection file. */
export function collectionPath(name) {
  return path.join(collectionsDir(), `${slugOf(name)}.json`);
}

/** Write a file atomically so a crash cannot leave a half-written collection. */
async function writeAtomic(file, contents) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, contents, 'utf8');
  await rename(temporary, file);
}

/**
 * Read one collection.
 * @param {string} name the collection name.
 * @returns {Promise<{ name: string, slug: string, updatedAt?: string, records: object[], file: string }>}
 */
export async function loadCollection(name) {
  const file = collectionPath(name);
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') throw new Error(`No collection named "${name}" (expected ${file})`);
    throw error;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Collection file is not valid JSON: ${file}`);
  }
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.records) ? parsed.records : [];
  return {
    name: typeof parsed?.name === 'string' ? parsed.name : slugOf(name),
    slug: slugOf(name),
    updatedAt: typeof parsed?.updatedAt === 'string' ? parsed.updatedAt : undefined,
    records: list.map((record) => normalizeRecord(record)),
    file,
  };
}

/**
 * Write a collection, replacing whatever was there.
 * @param {string} name the collection name.
 * @param {object[]} records the records to store.
 * @returns {Promise<{ name: string, slug: string, count: number, file: string, updatedAt: string }>}
 */
export async function saveCollection(name, records) {
  const list = (Array.isArray(records) ? records : []).map((record) => normalizeRecord(record));
  const file = collectionPath(name);
  const updatedAt = new Date().toISOString();
  const payload = {
    name: String(name ?? '').trim() || slugOf(name),
    updatedAt,
    count: list.length,
    records: list,
  };
  await writeAtomic(file, `${JSON.stringify(payload, null, 2)}\n`);
  return { name: payload.name, slug: slugOf(name), count: list.length, file, updatedAt };
}

/**
 * Merge records into a collection, skipping works already present.
 *
 * Sameness is decided by DOI, then PMID, then title, so re-running an import
 * does not duplicate entries.
 * @param {string} name the collection name.
 * @param {object[]} incoming records to add.
 * @returns {Promise<{ added: number, skipped: number, total: number, file: string, addedRecords: object[] }>}
 */
export async function appendToCollection(name, incoming) {
  const { sameRecord } = await import('./model.js');
  let existing = [];
  try {
    existing = (await loadCollection(name)).records;
  } catch (error) {
    if (!String(error?.message ?? '').startsWith('No collection named')) throw error;
  }
  const merged = [...existing];
  const addedRecords = [];
  let added = 0;
  for (const raw of Array.isArray(incoming) ? incoming : []) {
    const record = normalizeRecord(raw);
    if (!hasContent(record)) continue;
    if (merged.some((known) => sameRecord(known, record))) continue;
    merged.push(record);
    addedRecords.push(record);
    added += 1;
  }
  const saved = await saveCollection(name, merged);
  return { added, skipped: merged.length - existing.length - added, total: merged.length, file: saved.file, addedRecords };
}

/**
 * List every stored collection with its record count.
 * @returns {Promise<Array<{ name: string, slug: string, count: number, updatedAt?: string, bytes: number }>>}
 */
export async function listCollections() {
  const directory = collectionsDir();
  let entries = [];
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  const out = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json') || entry.name.endsWith('.tmp')) continue;
    const slug = entry.name.replace(/\.json$/, '');
    try {
      const parsed = JSON.parse(await readFile(path.join(directory, entry.name), 'utf8'));
      const records = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.records) ? parsed.records : [];
      out.push({
        name: typeof parsed?.name === 'string' && parsed.name !== '' ? parsed.name : slug,
        slug,
        count: records.length,
        updatedAt: typeof parsed?.updatedAt === 'string' ? parsed.updatedAt : undefined,
        bytes: Buffer.byteLength(JSON.stringify(parsed)),
      });
    } catch {
      out.push({ name: slug, slug, count: 0, updatedAt: undefined, bytes: 0 });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Delete one collection.
 * @param {string} name the collection name.
 * @returns {Promise<{ deleted: boolean, file: string }>}
 */
export async function deleteCollection(name) {
  const file = collectionPath(name);
  try {
    await rm(file);
    return { deleted: true, file };
  } catch (error) {
    if (error?.code === 'ENOENT') return { deleted: false, file };
    throw error;
  }
}

/**
 * Resolve a collection argument into records.
 *
 * Accepts a named collection, or inline records when the caller already has
 * them (a lookup result pasted back into the next tool call).
 * @param {{ collection?: string, records?: object[] }} input
 * @returns {Promise<{ records: object[], origin: string }>}
 */
export async function resolveRecords(input) {
  const inline = Array.isArray(input?.records) ? input.records.filter((record) => record !== null && typeof record === 'object') : [];
  // A placeholder row must not reach a collection either, or it would be
  // exported as a blank entry later.
  if (inline.length > 0) return { records: inline.map((record) => normalizeRecord(record)).filter((record) => hasContent(record)), origin: 'inline' };
  const name = input?.collection;
  if (typeof name === 'string' && name.trim() !== '') {
    const loaded = await loadCollection(name);
    return { records: loaded.records, origin: loaded.file };
  }
  throw new Error('Provide either `collection` (a saved collection name) or `records` (an array of CSL records).');
}
