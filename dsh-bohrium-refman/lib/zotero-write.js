/**
 * Write records back into Zotero over its local HTTP API.
 *
 * Reading is open; writing is not. Zotero's local API accepts a write only with a
 * local API key, and a key can only be minted by the user: `POST /api/local/authorize`
 * opens a native dialog in Zotero with "Allow", "Always Allow" and "Deny". The
 * "Always Allow" answer returns a key marked `remember: true`, which Zotero keeps in
 * `localAPIKeys.json` and honours indefinitely; "Allow" returns a single-use key
 * that Zotero deletes the first time it validates it. So the flow here is:
 *
 *   1. authorize() — ask Zotero for a key. The user clicks "Always Allow" once.
 *   2. store that key under the profile's data dir, so later runs need no dialog.
 *   3. write() — POST mapped items, reauthorizing only if the stored key is refused.
 *
 * The write itself is Zotero's own item JSON, not CSL: Zotero translates it. The
 * mapper below covers the fields this plugin's model carries; anything it cannot
 * place is dropped rather than guessed.
 *
 * Plain Node + `fetch`, so the Bohrium host reuses this unchanged.
 */

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { cleanDoi, familyOf, yearOf } from './model.js';
import { dataDir } from './store.js';
import { zoteroBaseUrl } from './zotero.js';

/** Local API version Zotero speaks; it rejects other versions. */
const LOCAL_API_VERSION = '3';

/** Zotero refuses a write of more than 50 objects at once. */
export const MAX_WRITE_ITEMS = 50;

/** CSL item type → Zotero item type. */
const ZOTERO_ITEM_TYPE = {
  'article-journal': 'journalArticle',
  'article-magazine': 'magazineArticle',
  'article-newspaper': 'newspaperArticle',
  'paper-conference': 'conferencePaper',
  book: 'book',
  chapter: 'bookSection',
  'edited-book': 'book',
  thesis: 'thesis',
  report: 'report',
  webpage: 'webpage',
  dataset: 'dataset',
  manuscript: 'manuscript',
  patent: 'patent',
  'post-weblog': 'blogPost',
  'article': 'journalArticle',
};

/**
 * Where the remembered key lives. One file per machine profile, beside the
 * collections, so it travels with the plugin's own data and nowhere else.
 * @returns {string}
 */
export function keyFile() {
  return path.join(dataDir(), 'zotero-key.json');
}

/**
 * The stored authorization, if any.
 * @returns {Promise<{ key: string, appName?: string, remember?: boolean, savedAt?: string } | undefined>}
 */
export async function readStoredKey() {
  try {
    const raw = await readFile(keyFile(), 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.key === 'string' && parsed.key !== '') return parsed;
  } catch {
    /* no key yet, or an unreadable file: treat as unattributed */
  }
  return undefined;
}

/**
 * Persist an authorization so later writes need no dialog. Only a `remember: true`
 * key is worth keeping; a single-use one would be refused on its next use.
 * @param {{ key: string, appName?: string, remember?: boolean }} auth
 * @returns {Promise<void>}
 */
export async function storeKey(auth) {
  await mkdir(dataDir(), { recursive: true });
  await writeFile(keyFile(), `${JSON.stringify({ ...auth, savedAt: new Date().toISOString() }, null, 2)}\n`, 'utf8');
}

/** Forget the stored key. */
export async function forgetKey() {
  await rm(keyFile(), { force: true });
}

/**
 * Read the server id Zotero stamps on every response. Writes require it in the
 * `Zotero-Server-ID` header; reads are the cheap way to learn it.
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<string | undefined>}
 */
export async function serverId(options = {}) {
  try {
    const response = await fetch(`${zoteroBaseUrl()}/items/top?format=json&limit=1`, {
      headers: { accept: 'application/json' },
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    const id = response.headers.get('zotero-server-id');
    return typeof id === 'string' && id !== '' ? id : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Ask Zotero for a local API key. This is the one step a person must complete:
 * Zotero raises a modal dialog and blocks the HTTP response until it is answered.
 * @param {{ appName?: string, signal?: AbortSignal }} [options]
 * @returns {Promise<{ key: string, remember: boolean, appName: string }>}
 */
export async function authorize(options = {}) {
  const appName = typeof options.appName === 'string' && options.appName.trim() !== ''
    ? options.appName.trim()
    : 'Bohrium Reference Manager';
  /* Zotero 7 answers a request without the server id with HTTP 428 instead of
     showing the dialog. It stamps the id on every read, so read it first — the
     person's click is what the dialog waits for, not this. */
  const sid = options.serverId !== undefined ? options.serverId : await serverId(options);
  const headers = {
    'content-type': 'application/json',
    'Zotero-API-Version': LOCAL_API_VERSION,
  };
  if (typeof sid === 'string' && sid !== '') headers['Zotero-Server-ID'] = sid;

  let response;
  try {
    response = await fetch(`${zoteroBaseUrl().replace(/\/api\/.*$/, '')}/api/local/authorize`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ appName }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
  } catch (error) {
    throw new Error(`Zotero did not answer the authorization request (${String(error?.message ?? error)}). Is Zotero running?`);
  }
  if (response.status === 428 || response.status === 412) {
    const error = new Error('Zotero refused the authorization request over the server id. Make sure Zotero is running, then retry.');
    error.code = 'server-id';
    throw error;
  }
  if (response.status === 403) {
    throw new Error('The authorization dialog was denied in Zotero. Nothing was written.');
  }
  if (response.status === 429) {
    throw new Error('Zotero is rate-limiting authorization requests; wait a minute and try again.');
  }
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Zotero refused the authorization request (HTTP ${response.status}): ${body.trim().slice(0, 200)}`);
  }
  const payload = await response.json().catch(() => undefined);
  if (!payload || typeof payload.key !== 'string' || payload.key === '') {
    throw new Error('Zotero returned no API key.');
  }
  return { key: payload.key, remember: payload.remember === true, appName };
}

/**
 * Map one CSL record to a Zotero item. Fields the model does not carry are
 * simply absent; Zotero treats absent fields as empty.
 * @param {object} record a CSL-JSON record.
 * @returns {object} a Zotero write item.
 */
export function toZoteroItem(record) {
  const cslType = typeof record?.type === 'string' ? record.type : '';
  const itemType = ZOTERO_ITEM_TYPE[cslType] ?? 'journalArticle';
  const item = { itemType };

  const title = typeof record?.title === 'string' ? record.title.trim() : '';
  if (title !== '') item.title = title;

  const container = record?.['container-title'];
  if (typeof container === 'string' && container !== '') {
    if (itemType === 'journalArticle' || itemType === 'magazineArticle') item.publicationTitle = container;
    else if (itemType === 'conferencePaper') item.proceedingsTitle = container;
    else if (itemType === 'newspaperArticle') item.publicationTitle = container;
    else item.publicationTitle = container;
  }
  if (typeof record?.['collection-title'] === 'string' && record['collection-title'] !== '') {
    item.seriesTitle = record['collection-title'];
  }

  const creators = [];
  const authors = Array.isArray(record?.author) ? record.author : [];
  for (const author of authors) {
    if (author === null || typeof author !== 'object') continue;
    if (typeof author.literal === 'string' && author.literal !== '') {
      creators.push({ creatorType: 'author', name: author.literal });
      continue;
    }
    const family = familyOf(author);
    const given = typeof author.given === 'string' ? author.given.trim() : '';
    if (family === '' && given === '') continue;
    // Zotero wants `name` for a single-field creator, `firstName`/`lastName` for two.
    if (family === '') creators.push({ creatorType: 'author', name: given });
    else creators.push({ creatorType: 'author', firstName: given, lastName: family });
  }
  if (creators.length > 0) item.creators = creators;

  for (const key of ['volume', 'issue', 'edition', 'publisher', 'place', 'language']) {
    const value = record?.[key];
    if (typeof value === 'string' && value.trim() !== '') item[key] = value.trim();
  }
  /* CSL says `page`; Zotero says `pages`. Reading the wrong name silently drops
     the page range, which is how a written item ends up without one. */
  if (typeof record?.page === 'string' && record.page.trim() !== '') item.pages = record.page.trim();
  if (Array.isArray(record?.ISBN) && record.ISBN[0]) item.ISBN = String(record.ISBN[0]);
  if (Array.isArray(record?.ISSN) && record.ISSN[0]) item.ISSN = String(record.ISSN[0]);

  const year = yearOf(record);
  const issued = record?.issued?.['date-parts']?.[0];
  if (year !== undefined) item.date = Array.isArray(issued) && issued.length > 1 ? `${year}-${String(issued[1]).padStart(2, '0')}` : String(year);

  const doi = cleanDoi(record?.DOI);
  if (doi !== undefined) item.DOI = doi;
  if (typeof record?.URL === 'string' && record.URL !== '') item.url = record.URL;
  if (typeof record?.abstract === 'string' && record.abstract !== '') item.abstractNote = record.abstract;
  if (typeof record?.note === 'string' && record.note !== '') item.extra = record.note;
  if (typeof record?.['number'] === 'string' && record.number !== '') item.number = record.number;

  return item;
}

/**
 * One write request. Adds the headers Zotero requires and translates its own
 * error responses into messages a person can act on.
 * @param {string} key local API key.
 * @param {object[]} items Zotero write items.
 * @param {{ collection?: string, signal?: AbortSignal }} [options]
 * @returns {Promise<{ successful: object, failed: object }>}
 */
async function writeBatch(key, items, options = {}) {
  const sid = await serverId(options);
  const headers = {
    'content-type': 'application/json',
    'Zotero-API-Version': LOCAL_API_VERSION,
    'Zotero-API-Key': key,
  };
  if (sid !== undefined) headers['Zotero-Server-ID'] = sid;

  let response;
  try {
    response = await fetch(`${zoteroBaseUrl()}/items`, {
      method: 'POST',
      headers,
      body: JSON.stringify(items),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
  } catch (error) {
    throw new Error(`Could not reach Zotero to write (${String(error?.message ?? error)}).`);
  }

  if (response.status === 401) {
    const error = new Error('Zotero refused the API key (401). It was single-use, or it has been revoked — authorize again.');
    error.code = 'reauthorize';
    throw error;
  }
  if (response.status === 428 || response.status === 412) {
    const error = new Error('Zotero rejected the write: the server id did not match. Restart Zotero and retry.');
    error.code = 'server-id';
    throw error;
  }
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Zotero rejected the write (HTTP ${response.status}): ${body.trim().slice(0, 300)}`);
  }
  const result = await response.json().catch(() => ({}));
  const successful = result?.successful ?? result?.success ?? {};
  const failed = result?.failed ?? result?.failure ?? {};
  return { successful, failed };
}

/**
 * Write records into Zotero, re-authorizing once if the stored key no longer works.
 *
 * @param {object[]} records CSL records to write.
 * @param {{
 *   key?: string,          // use this key instead of the stored one, and store it
 *   remember?: boolean,    // keep the provided key for later runs
 *   collection?: string,   // Zotero collection key to file the items into
 *   signal?: AbortSignal,
 * }} [options]
 * @returns {Promise<{
 *   written: number, failed: number, itemKeys: string[], collection: string,
 *   remembered: boolean, authorizeRequired: boolean, failedDetail: object[],
 * }>}
 */
export async function writeRecords(records, options = {}) {
  const list = (Array.isArray(records) ? records : []).filter((record) => record !== null && typeof record === 'object');
  if (list.length === 0) throw new Error('Nothing to write: no records were given.');
  if (list.length > MAX_WRITE_ITEMS) {
    throw new Error(`Zotero accepts at most ${MAX_WRITE_ITEMS} items per write; ${list.length} were given.`);
  }

  let key = typeof options.key === 'string' && options.key !== '' ? options.key : undefined;
  let remembered = false;
  let authorizeRequired = false;

  if (key === undefined) {
    const stored = await readStoredKey();
    key = stored?.key;
    remembered = stored?.remember === true;
  } else if (options.remember !== false) {
    await storeKey({ key, appName: options.appName, remember: true });
    remembered = true;
  }

  if (key === undefined) {
    authorizeRequired = true;
    throw Object.assign(
      new Error('Zotero needs a one-time authorization before anything can be written. Approve the dialog in Zotero, choosing "Always Allow" so later writes do not ask again.'),
      { code: 'authorize-required' },
    );
  }

  const items = list.map(toZoteroItem);
  if (typeof options.collection === 'string' && options.collection !== '') {
    for (const item of items) item.collections = [options.collection];
  }

  let result;
  try {
    result = await writeBatch(key, items, options);
  } catch (error) {
    // A stored key can be refused; forget it so the next attempt reauthorizes
    // rather than replaying a dead key forever.
    if (error?.code === 'reauthorize' && options.key === undefined) {
      await forgetKey();
      authorizeRequired = true;
    }
    throw error;
  }

  const itemKeys = Object.values(result.successful ?? {}).map((entry) => entry?.key ?? entry?.data?.key).filter((value) => typeof value === 'string');
  const failedDetail = Object.entries(result.failed ?? {}).map(([index, entry]) => ({
    index: Number(index),
    message: entry?.message ?? String(entry),
  }));

  return {
    written: itemKeys.length,
    failed: failedDetail.length,
    itemKeys,
    collection: typeof options.collection === 'string' ? options.collection : '',
    remembered,
    authorizeRequired: false,
    failedDetail,
  };
}

/** The status of the write path, without touching the network. */
export async function writeStatus() {
  const stored = await readStoredKey();
  return {
    authorized: stored !== undefined,
    remembered: stored?.remember === true,
    appName: stored?.appName,
    savedAt: stored?.savedAt,
  };
}
