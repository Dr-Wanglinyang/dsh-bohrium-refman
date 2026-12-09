/**
 * Authoritative metadata sources.
 *
 * Every provider here is a publisher/registry-grade source rather than a
 * scrape: doi.org content negotiation (Crossref or DataCite, whichever
 * registered the DOI), the Crossref REST API, OpenAlex, PubMed E-utilities
 * and the arXiv API. Nothing in this module guesses bibliographic facts.
 */

import { cleanDoi, normalizeRecord, toCslType } from './model.js';

/** Contact address sent to the polite APIs; Crossref and OpenAlex both ask for one. */
export const DEFAULT_MAILTO = 'bohrium-refman@users.noreply.github.com';

const USER_AGENT = `bohrium-refman/0.1 (+https://bohrium.dp.tech; mailto:${DEFAULT_MAILTO})`;

/**
 * Fetch a URL and decode its body as text.
 * @param {string} url absolute URL.
 * @param {{ accept?: string, timeoutMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<string>} the body text.
 */
export async function fetchText(url, options = {}) {
  const { accept = '*/*', timeoutMs = 20_000, signal } = options;
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
  const response = await fetch(url, {
    signal: combined,
    headers: { 'user-agent': USER_AGENT, accept },
    redirect: 'follow',
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`HTTP ${response.status} for ${url}${detail === '' ? '' : `: ${detail.slice(0, 200)}`}`);
  }
  return response.text();
}

/**
 * Fetch a URL and parse its body as JSON.
 * @param {string} url absolute URL.
 * @param {{ accept?: string, timeoutMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<any>} the parsed body.
 */
export async function fetchJson(url, options = {}) {
  const text = await fetchText(url, { accept: 'application/json', ...options });
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Expected JSON from ${url}`);
  }
}

/**
 * Map a Crossref `message` object to a CSL record.
 * @param {any} message one Crossref work.
 * @returns {object}
 */
export function crossrefToCsl(message) {
  const author = Array.isArray(message?.author)
    ? message.author.map((person) => ({
      family: person.family,
      given: person.given,
      literal: person.name,
    })).filter(Boolean)
    : [];
  const editor = Array.isArray(message?.editor)
    ? message.editor.map((person) => ({ family: person.family, given: person.given, literal: person.name })).filter(Boolean)
    : [];
  const dateParts = message?.issued?.['date-parts'] ?? message?.published?.['date-parts'];
  const record = {
    type: toCslType(message?.type),
    title: Array.isArray(message?.title) ? message.title[0] : message?.title,
    'container-title': Array.isArray(message?.['container-title']) ? message['container-title'][0] : message?.['container-title'],
    volume: message?.volume,
    issue: message?.issue,
    page: message?.page,
    publisher: message?.publisher,
    'publisher-place': message?.['publisher-location'],
    DOI: message?.DOI,
    URL: message?.URL,
    ISSN: Array.isArray(message?.ISSN) ? message.ISSN[0] : message?.ISSN,
    ISBN: Array.isArray(message?.ISBN) ? message.ISBN[0] : message?.ISBN,
    abstract: typeof message?.abstract === 'string' ? message.abstract.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : undefined,
    language: message?.language,
    author,
    editor,
    keyword: Array.isArray(message?.subject) ? message.subject : undefined,
    issued: Array.isArray(dateParts) && Array.isArray(dateParts[0]) ? { 'date-parts': dateParts } : undefined,
  };
  const pmid = message?.['alternative-id']?.find?.((id) => /^\d{4,9}$/.test(String(id)));
  if (pmid !== undefined) record.PMID = String(pmid);
  return normalizeRecord(record);
}

/**
 * Map an OpenAlex `work` object to a CSL record.
 * @param {any} work one OpenAlex work.
 * @returns {object}
 */
export function openAlexToCsl(work) {
  const author = [];
  for (const authorship of Array.isArray(work?.authorships) ? work.authorships : []) {
    const name = authorship?.author?.display_name;
    if (typeof name === 'string' && name.trim() !== '') author.push({ name });
  }
  const location = work?.primary_location ?? {};
  const source = location.source ?? {};
  const record = {
    type: toCslType(source.type === 'journal' ? 'journal-article' : work?.type),
    title: work?.title ?? work?.display_name,
    'container-title': source.display_name,
    volume: location.biblio?.volume ?? work?.biblio?.volume,
    issue: location.biblio?.issue ?? work?.biblio?.issue,
    page: work?.biblio?.first_page === undefined
      ? undefined
      : work.biblio.last_page === undefined || work.biblio.last_page === work.biblio.first_page
        ? String(work.biblio.first_page)
        : `${work.biblio.first_page}-${work.biblio.last_page}`,
    publisher: source.host_organization_name,
    DOI: work?.doi,
    URL: location.landing_page_url ?? work?.id,
    ISSN: source.issn_l ?? (Array.isArray(source.issn) ? source.issn[0] : undefined),
    abstract: typeof work?.abstract_inverted_index === 'object' && work.abstract_inverted_index !== null
      ? deinvertAbstract(work.abstract_inverted_index)
      : undefined,
    language: work?.language,
    author,
    keyword: Array.isArray(work?.keywords) ? work.keywords.map((entry) => entry?.display_name).filter(Boolean) : undefined,
    issued: work?.publication_year === undefined ? undefined : { 'date-parts': [[work.publication_year]] },
    arxiv: work?.ids?.arxiv === undefined ? undefined : String(work.ids.arxiv).replace(/^https?:\/\/arxiv\.org\/abs\//, ''),
  };
  const pmid = work?.ids?.pmid;
  if (typeof pmid === 'string') record.PMID = pmid.replace(/^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\//, '');
  return normalizeRecord(record);
}

/**
 * Rebuild plain text from OpenAlex's inverted abstract index.
 * @param {Record<string, number[]>} index word → positions.
 * @returns {string}
 */
export function deinvertAbstract(index) {
  const slots = [];
  for (const [word, positions] of Object.entries(index)) {
    for (const position of positions) slots[position] = word;
  }
  return slots.filter((word) => word !== undefined).join(' ');
}

/** Read the first occurrence of an XML tag's inner text. */
function firstTag(xml, name) {
  const match = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  if (match === null) return undefined;
  return decodeXmlEntities(match[1].replace(/<[^>]+>/g, '')).trim() || undefined;
}

/** Read every occurrence of an XML element's inner XML. */
function allTags(xml, name) {
  const pattern = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'gi');
  return [...xml.matchAll(pattern)].map((match) => match[1]);
}

/** Minimal XML entity decoder for PubMed text fields. */
function decodeXmlEntities(text) {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Map one PubMed `<PubmedArticle>` XML block to a CSL record.
 * @param {string} block the article's XML.
 * @returns {object}
 */
export function pubmedXmlToCsl(block) {
  const author = [];
  for (const authorXml of allTags(block, 'Author')) {
    const collective = firstTag(authorXml, 'CollectiveName');
    if (collective !== undefined) {
      author.push({ literal: collective });
      continue;
    }
    const family = firstTag(authorXml, 'LastName') ?? firstTag(authorXml, 'Suffix');
    const given = firstTag(authorXml, 'ForeName') ?? firstTag(authorXml, 'Initials');
    if (family !== undefined) author.push({ family, given });
  }
  const journalIssue = allTags(block, 'JournalIssue')[0] ?? '';
  const pubDate = allTags(journalIssue, 'PubDate')[0] ?? allTags(block, 'PubDate')[0] ?? '';
  const year = firstTag(pubDate, 'Year') ?? firstTag(pubDate, 'MedlineDate')?.match(/\d{4}/)?.[0];
  const month = firstTag(pubDate, 'Month');
  const day = firstTag(pubDate, 'Day');
  const doiFromElocation = [...block.matchAll(/<ELocationID[^>]*EIdType="doi"[^>]*>([\s\S]*?)<\/ELocationID>/gi)]
    .map((match) => decodeXmlEntities(match[1]).trim())[0];
  const articleIds = allTags(block, 'ArticleIdList')[0] ?? '';
  const doiFromIds = [...articleIds.matchAll(/<ArticleId[^>]*IdType="doi"[^>]*>([\s\S]*?)<\/ArticleId>/gi)]
    .map((match) => decodeXmlEntities(match[1]).trim())[0];
  const abstractParts = allTags(block, 'AbstractText').map((part) => decodeXmlEntities(part.replace(/<[^>]+>/g, '')).trim());
  const record = {
    type: 'article-journal',
    title: firstTag(block, 'ArticleTitle'),
    'container-title': firstTag(allTags(block, 'Journal')[0] ?? '', 'Title') ?? firstTag(block, 'MedlineTA'),
    volume: firstTag(journalIssue, 'Volume'),
    issue: firstTag(journalIssue, 'Issue'),
    page: firstTag(block, 'MedlinePgn') ?? firstTag(block, 'StartPage'),
    DOI: doiFromElocation ?? doiFromIds,
    PMID: firstTag(allTags(block, 'MedlineCitation')[0] ?? '', 'PMID') ?? firstTag(block, 'PMID'),
    abstract: abstractParts.length === 0 ? undefined : abstractParts.join(' '),
    author,
    issued: year === undefined ? undefined : { 'date-parts': [[Number(year), ...(month === undefined ? [] : [monthNumber(month)]), ...(day === undefined ? [] : [Number(day)])]] },
  };
  const keywords = allTags(block, 'Keyword').map((word) => decodeXmlEntities(word.trim()));
  if (keywords.length > 0) record.keyword = keywords;
  return normalizeRecord(record);
}

/** PubMed month names/abbreviations → month number. */
function monthNumber(month) {
  const names = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const lower = String(month).trim().toLowerCase();
  const index = names.findIndex((name) => lower.startsWith(name));
  if (index >= 0) return index + 1;
  const numeric = Number(lower);
  return Number.isFinite(numeric) ? numeric : undefined;
}

/** Results from one source, with the query that produced them. */
class Provider {
  constructor(name) {
    this.name = name;
  }
}

/**
 * Resolve a DOI through doi.org content negotiation (Crossref or DataCite).
 * @param {string} doi bare DOI.
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<object>} a CSL record.
 */
export async function fromDoiOrg(doi, options = {}) {
  const body = await fetchText(`https://doi.org/${encodeURI(doi)}`, {
    accept: 'application/vnd.citationstyles.csl+json',
    ...options,
  });
  const parsed = JSON.parse(body);
  return { ...normalizeRecord(parsed), source: 'doi.org' };
}

/**
 * Resolve a DOI through the Crossref REST API.
 * @param {string} doi bare DOI.
 * @param {{ mailto?: string, timeoutMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<object>} a CSL record.
 */
export async function fromCrossref(doi, options = {}) {
  const mailto = options.mailto ?? DEFAULT_MAILTO;
  const body = await fetchJson(`https://api.crossref.org/works/${encodeURIComponent(doi)}?mailto=${encodeURIComponent(mailto)}`, options);
  const record = crossrefToCsl(body?.message);
  return { ...record, source: 'crossref' };
}

/**
 * Resolve a DOI through OpenAlex.
 * @param {string} doi bare DOI.
 * @param {{ mailto?: string, timeoutMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<object>} a CSL record.
 */
export async function fromOpenAlex(doi, options = {}) {
  const mailto = options.mailto ?? DEFAULT_MAILTO;
  const body = await fetchJson(`https://api.openalex.org/works/doi:${encodeURIComponent(doi)}?mailto=${encodeURIComponent(mailto)}`, options);
  const record = openAlexToCsl(body);
  return { ...record, source: 'openalex' };
}

/**
 * Resolve a PubMed id through E-utilities.
 * @param {string} pmid a PubMed id.
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<object>} a CSL record.
 */
export async function fromPubmedId(pmid, options = {}) {
  const xml = await fetchText(
    `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&retmode=xml&id=${encodeURIComponent(pmid)}`,
    { accept: 'application/xml', ...options },
  );
  const block = allTags(xml, 'PubmedArticle')[0];
  if (block === undefined) throw new Error(`PubMed returned no article for PMID ${pmid}`);
  const record = pubmedXmlToCsl(block);
  return { ...record, source: 'pubmed' };
}

/**
 * Find a PubMed id for a DOI, then resolve the article.
 * @param {string} doi bare DOI.
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<object>} a CSL record.
 */
export async function fromPubmedDoi(doi, options = {}) {
  const search = await fetchJson(
    `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&term=${encodeURIComponent(`${doi}[doi]`)}`,
    options,
  );
  const pmid = search?.esearchresult?.idlist?.[0];
  if (typeof pmid !== 'string') throw new Error(`PubMed has no record for DOI ${doi}`);
  return fromPubmedId(pmid, options);
}

/**
 * Resolve an arXiv id through the arXiv API.
 * @param {string} arxivId e.g. `2301.12345` or `2301.12345v2`.
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<object>} a CSL record.
 */
export async function fromArxiv(arxivId, options = {}) {
  const xml = await fetchText(
    `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(arxivId)}`,
    { accept: 'application/atom+xml', ...options },
  );
  const entry = allTags(xml, 'entry')[0];
  if (entry === undefined) throw new Error(`arXiv returned no entry for ${arxivId}`);
  const author = allTags(entry, 'author').map((authorXml) => ({ literal: firstTag(authorXml, 'name') ?? '' })).filter((person) => person.literal !== '');
  const published = firstTag(entry, 'published');
  const record = {
    type: 'article',
    title: firstTag(entry, 'title')?.replace(/\s+/g, ' '),
    DOI: firstTag(entry, 'doi'),
    URL: firstTag(entry, 'id'),
    abstract: firstTag(entry, 'summary')?.replace(/\s+/g, ' '),
    author,
    issued: published === undefined ? undefined : { 'date-parts': [[Number(published.slice(0, 4)), Number(published.slice(5, 7))]] },
    arxiv: arxivId,
  };
  const journal = firstTag(entry, 'arxiv:journal_ref');
  if (journal !== undefined) record['container-title'] = journal;
  return { ...normalizeRecord(record), source: 'arxiv' };
}

/**
 * Bibliographic search through Crossref, best for exact-ish titles.
 * @param {string} query free-text title/author string.
 * @param {{ rows?: number, mailto?: string, timeoutMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<object[]>} normalized candidate records.
 */
export async function searchCrossref(query, options = {}) {
  const { rows = 5, mailto = DEFAULT_MAILTO } = options;
  const url = `https://api.crossref.org/works?rows=${rows}&select=DOI,title,author,container-title,issued,volume,issue,page,publisher,type,ISSN,abstract&query.bibliographic=${encodeURIComponent(query)}&mailto=${encodeURIComponent(mailto)}`;
  const body = await fetchJson(url, options);
  const items = Array.isArray(body?.message?.items) ? body.message.items : [];
  return items.map((item) => ({ ...crossrefToCsl(item), source: 'crossref' }));
}

/**
 * Bibliographic search through OpenAlex.
 * @param {string} query free-text title/author string.
 * @param {{ rows?: number, mailto?: string, timeoutMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<object[]>} normalized candidate records.
 */
export async function searchOpenAlex(query, options = {}) {
  const { rows = 5, mailto = DEFAULT_MAILTO } = options;
  const url = `https://api.openalex.org/works?per-page=${rows}&search=${encodeURIComponent(query)}&mailto=${encodeURIComponent(mailto)}`;
  const body = await fetchJson(url, options);
  const items = Array.isArray(body?.results) ? body.results : [];
  return items.map((item) => ({ ...openAlexToCsl(item), source: 'openalex' }));
}

/**
 * Run every applicable authoritative source for one DOI and return what worked.
 * A provider that fails (404, rate limit, network) is reported, never fatal,
 * because the point is cross-checking: one source answering is enough.
 * @param {string} doi bare DOI.
 * @param {{ mailto?: string, timeoutMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<{ records: object[], failures: Array<{ source: string, message: string }> }>}
 */
export async function resolveDoiAcrossSources(doi, options = {}) {
  const providers = [
    ['crossref', fromCrossref],
    ['openalex', fromOpenAlex],
    ['doi.org', fromDoiOrg],
    ['pubmed', fromPubmedDoi],
  ];
  const settled = await Promise.allSettled(providers.map(async ([name, resolve]) => {
    const record = await resolve(doi, options);
    return { name, record };
  }));
  const records = [];
  const failures = [];
  settled.forEach((outcome, index) => {
    const [name] = providers[index];
    if (outcome.status === 'fulfilled') records.push(outcome.value.record);
    else failures.push({ source: name, message: describeFailure(outcome.reason) });
  });
  return { records, failures };
}

/** One-line failure text for the model-facing report. */
export function describeFailure(error) {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/\s+/g, ' ').slice(0, 300);
}

/**
 * Confirm a DOI is registered in the DOI handle system, independent of any
 * bibliographic source. This is the honest "does this DOI exist at all" probe:
 * a CNKI / Wanfang DOI is registered with a Chinese agency, so Crossref,
 * OpenAlex and doi.org metadata never carry it — but the handle record does.
 * @param {string} doi bare DOI.
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<{ registered: boolean, url?: string }>}
 */
export async function resolveHandle(doi, options = {}) {
  const path = encodeURIComponent(doi).replace(/%2F/gi, '/');
  let body;
  try {
    body = await fetchJson(`https://doi.org/api/handles/${path}`, options);
  } catch (error) {
    // A handle that does not exist answers 404 — that is "not registered", not a
    // transport failure.
    if (error instanceof Error && /404/.test(error.message)) return { registered: false };
    throw error;
  }
  const registered = Number(body?.responseCode) === 1
    && String(body?.handle ?? '').toLowerCase() === String(doi).toLowerCase();
  const url = (Array.isArray(body?.values) ? body.values : [])
    .map((value) => value?.data?.value)
    .find((value) => typeof value === 'string' && /^https?:\/\//i.test(value));
  return { registered, url };
}

export { Provider, firstTag, allTags };
export { cleanDoi };
