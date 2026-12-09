/**
 * Read a Zotero library over its local HTTP API.
 *
 * Zotero 7+ serves a local read API on `127.0.0.1:23119` when
 * "Allow other applications on this computer to communicate with Zotero" is
 * enabled (Settings > Advanced). That API returns canonical CSL-JSON, which is
 * this plugin's internal model, so a Zotero read needs no conversion at all.
 *
 * The library file itself (`zotero.sqlite`) is deliberately not touched: Zotero
 * holds an exclusive lock on it while running, and reading around the lock
 * would mean reading a database mid-transaction.
 *
 * Plain Node + `fetch`, so the Bohrium host reuses this unchanged.
 */

import { hasContent, normalizeRecord } from './model.js';

/** Default Zotero local API base, including the local user id. */
export const ZOTERO_BASE_URL = 'http://127.0.0.1:23119/api/users/0';

/** How many items to pull per request; Zotero caps this at 100. */
const PAGE_SIZE = 100;

/**
 * Base URL of the local API. `DSH_ZOTERO_API_URL` overrides it, which is how a
 * remote or differently-ported Zotero (or a test double) is addressed.
 * @returns {string}
 */
export function zoteroBaseUrl() {
  const override = process.env.DSH_ZOTERO_API_URL;
  if (typeof override === 'string' && override.trim() !== '') return override.trim().replace(/\/+$/, '');
  return ZOTERO_BASE_URL;
}

/**
 * One GET against the local API.
 * @param {string} url absolute URL.
 * @param {{ signal?: AbortSignal, accept?: string }} [options]
 * @returns {Promise<{ response: Response, headers: Headers }>}
 */
async function request(url, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      headers: { accept: options.accept ?? 'application/json' },
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
  } catch (error) {
    // The overwhelmingly common failure is "nothing is listening", so name the
    // fix rather than relaying a bare ECONNREFUSED.
    throw new Error(`Cannot reach the Zotero local API at ${url} (${String(error?.message ?? error)}). Start Zotero, then enable Settings > Advanced > "Allow other applications on this computer to communicate with Zotero".`);
  }
  if (response.status === 403) {
    const body = await response.text().catch(() => '');
    if (/not enabled/i.test(body)) {
      throw new Error(`Zotero refused the request: the local API is not enabled. Turn on Settings > Advanced > "Allow other applications on this computer to communicate with Zotero", then restart Zotero. (${body.trim().slice(0, 120)})`);
    }
    throw new Error(`Zotero refused the request (HTTP 403): ${body.trim().slice(0, 200)}`);
  }
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Zotero local API returned HTTP ${response.status} for ${url}: ${body.trim().slice(0, 200)}`);
  }
  return response;
}

/**
 * Is a Zotero instance reachable, and is its data API open?
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<object>} a status descriptor; never throws for "not running".
 */
export async function zoteroStatus(options = {}) {
  const base = zoteroBaseUrl();
  const origin = base.replace(/\/api\/.*$/, '');
  let version;
  try {
    const ping = await fetch(`${origin}/connector/ping`, { ...(options.signal === undefined ? {} : { signal: options.signal }) });
    version = ping.headers.get('x-zotero-version') ?? undefined;
  } catch {
    return { running: false, base, available: false, note: `Nothing answered at ${origin}. Start Zotero to read its library.` };
  }
  try {
    const response = await request(`${base}/items/top?format=csljson&limit=1`, { signal: options.signal });
    const total = Number(response.headers.get('total-results') ?? '0');
    return { running: true, available: true, base, version, items: total };
  } catch (error) {
    return { running: true, available: false, base, version, error: String(error?.message ?? error) };
  }
}

/**
 * List the library's collections.
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<object[]>} `{ key, name, items, parent }` entries.
 */
export async function listZoteroCollections(options = {}) {
  const response = await request(`${zoteroBaseUrl()}/collections?format=json&limit=100`, { signal: options.signal });
  const raw = await response.json();
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const entry of list) {
    const data = entry?.data ?? {};
    const key = entry?.key ?? data.key;
    let items;
    try {
      // `Total-Results` on the collection's item list is the only cheap count
      // Zotero exposes; the collection object itself carries no count.
      const probe = await request(`${zoteroBaseUrl()}/collections/${key}/items/top?format=csljson&limit=1`, { signal: options.signal });
      items = Number(probe.headers.get('total-results') ?? '0');
    } catch {
      items = undefined;
    }
    out.push({
      key,
      name: typeof data.name === 'string' ? data.name : '(unnamed)',
      items,
      parent: data.parentCollection === false || data.parentCollection === undefined ? undefined : data.parentCollection,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The item key, which Zotero exposes differently per format: `format=json`
 * carries a top-level `key`, but `format=csljson` carries only a
 * `zotero.org/users/<id>/items/<KEY>` id, so the key has to come out of the URI.
 * @param {object} entry one item as returned by the local API.
 * @returns {string | undefined}
 */
function itemKey(entry) {
  if (typeof entry?.key === 'string' && entry.key !== '') return entry.key;
  const id = typeof entry?.id === 'string' ? entry.id : '';
  const match = id.match(/\/items\/([A-Z0-9]{8})(?:$|[/?#])/);
  return match === null ? undefined : match[1];
}

/**
 * Read items as CSL records, following Zotero's pagination.
 *
 * Zotero returns CSL-JSON with an `id` that is a `zotero.org` URI, which is a
 * stable identity — it is rewritten to a local `zotero:<key>` form so a record
 * imported from Zotero and one resolved from Crossref can be told apart, while
 * the DOI still makes them deduplicate against each other.
 * @param {{ collection?: string, all?: boolean, limit?: number, query?: string, signal?: AbortSignal }} [options]
 * @returns {Promise<{ records: object[], total: number, returned: number, skipped: number, scope: string }>}
 */
export async function readZoteroLibrary(options = {}) {
  const base = zoteroBaseUrl();
  const collection = typeof options.collection === 'string' ? options.collection.trim() : '';
  let path;
  if (collection !== '') {
    const key = await resolveCollectionKey(collection, options);
    path = `/collections/${key}/items/top`;
  } else {
    path = '/items/top';
  }
  const search = new URLSearchParams({ format: 'csljson', limit: String(PAGE_SIZE) });
  const query = typeof options.query === 'string' ? options.query.trim() : '';
  if (query !== '') search.set('q', query);

  const wanted = Number.isFinite(Number(options.limit)) && Number(options.limit) > 0 ? Number(options.limit) : Infinity;
  const records = [];
  let total = 0;
  let skipped = 0;
  for (let start = 0; records.length < wanted; start += PAGE_SIZE) {
    if (options.signal?.aborted) break;
    search.set('start', String(start));
    const response = await request(`${base}${path}?${search.toString()}`, { signal: options.signal });
    if (start === 0) total = Number(response.headers.get('total-results') ?? '0');
    const page = await response.json();
    const list = Array.isArray(page) ? page : [];
    for (const entry of list) {
      if (records.length >= wanted) break;
      const record = normalizeRecord(entry);
      // A Zotero item that was created but never filled in carries no citation
      // data; letting it through would put a blank entry in the pack.
      if (!hasContent(record)) {
        skipped += 1;
        continue;
      }
      const key = itemKey(entry);
      if (key !== undefined) record.id = `zotero:${key}`;
      records.push(record);
    }
    if (list.length < PAGE_SIZE) break;
  }
  return {
    records,
    total: Number.isFinite(total) ? total : records.length,
    returned: records.length,
    skipped,
    scope: collection === '' ? 'whole library' : `collection "${collection}"`,
  };
}

/**
 * Accept a collection key or a collection name. Zotero's API needs the key, but
 * a person knows the name, so names are resolved through the collection list.
 * @param {string} want a key or a name.
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<string>} the collection key.
 */
export async function resolveCollectionKey(want, options = {}) {
  const text = String(want ?? '').trim();
  if (/^[A-Z0-9]{8}$/.test(text)) {
    const response = await request(`${zoteroBaseUrl()}/collections/${text}?format=json`, { signal: options.signal });
    const entry = await response.json();
    if (entry?.key !== undefined) return entry.key;
  }
  const collections = await listZoteroCollections(options);
  const lower = text.toLowerCase();
  const exact = collections.find((collection) => collection.name.toLowerCase() === lower);
  if (exact !== undefined) return exact.key;
  const partial = collections.filter((collection) => collection.name.toLowerCase().includes(lower));
  if (partial.length === 1) return partial[0].key;
  if (partial.length > 1) {
    throw new Error(`Collection name "${want}" is ambiguous in Zotero: ${partial.map((collection) => collection.name).join(', ')}. Use the collection key.`);
  }
  throw new Error(`No Zotero collection matches "${want}". Available: ${collections.map((collection) => collection.name).join(', ') || '(none)'}`);
}
