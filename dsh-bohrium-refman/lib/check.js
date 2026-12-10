/**
 * Checking a parsed list against the authoritative sources.
 *
 * `verify.js` corrects records that already carry a DOI. This module handles the
 * case that matters for a bibliography someone else wrote — an AI under a
 * paragraph, or a manuscript's reference section: a DOI that does not exist, or
 * no DOI at all.
 *
 * Three outcomes, deliberately kept apart, because collapsing them is how a
 * fabricated reference gets silently replaced by a real one that says something
 * else:
 *
 * - `verified`  — the entry carried a DOI and the sources resolved it.
 * - `dead-doi`  — the entry carried a DOI and nothing resolves it. The record is
 *   kept exactly as printed and flagged; this is the signature of a made-up
 *   citation.
 * - `matched`   — no DOI, but a source returned a near-identical title, so the
 *   record gains the DOI and the source's fields. The match score is reported.
 * - `unmatched` — no DOI and nothing close enough. Kept as printed, not guessed.
 *
 * A record is never discarded. A wrong match would be worse than a missing one,
 * so the title threshold is high and a year disagreement blocks the match.
 *
 * @module lib/check
 */

import { cleanDoi, hasContent, identifierFor, normalizeRecord, yearOf } from './model.js';
import { resolveDoiAcrossSources, resolveHandle, searchCrossref, searchOpenAlex } from './sources.js';
import { mergeRecords } from './verify.js';

/** How close two titles must be before a search hit is accepted. */
export const MIN_TITLE_MATCH = 0.82;
/** Default ceiling on entries checked over the network. */
export const DEFAULT_CHECK_LIMIT = 25;

/** Normalize a title for comparison: case, punctuation and spacing are noise. */
function titleKey(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/[^\p{L}\p{N}\u4e00-\u9fff]+/gu, ' ')
    .trim();
}

/** Character n-grams, used when a title has no word breaks to tokenize. */
function grams(value, size) {
  const text = value.replace(/\s+/g, '');
  const out = [];
  for (let index = 0; index + size <= text.length; index += 1) out.push(text.slice(index, index + size));
  return out;
}

/**
 * How alike two titles are, from 0 to 1.
 *
 * Word overlap for spaced scripts, character trigrams for CJK and for titles too
 * short to have words. Exact-after-normalization is 1, and a containment reading
 * is not rewarded: "Attention is all you need" is not "Attention is all you need
 * to know about X".
 * @param {string} a one title.
 * @param {string} b another title.
 * @returns {number}
 */
export function titleSimilarity(a, b) {
  const left = titleKey(a);
  const right = titleKey(b);
  if (left === '' || right === '') return 0;
  if (left === right) return 1;

  const cjk = /[\u4e00-\u9fff]/.test(left) || /[\u4e00-\u9fff]/.test(right);
  const leftUnits = cjk ? grams(left, 3) : left.split(' ').filter((word) => word !== '');
  const rightUnits = cjk ? grams(right, 3) : right.split(' ').filter((word) => word !== '');
  if (leftUnits.length === 0 || rightUnits.length === 0) return 0;

  const leftSet = new Set(leftUnits);
  const rightSet = new Set(rightUnits);
  let shared = 0;
  for (const unit of leftSet) if (rightSet.has(unit)) shared += 1;
  const union = leftSet.size + rightSet.size - shared;
  return union === 0 ? 0 : shared / union;
}

/** Whether two years are compatible: equal, or unknown on one side. */
function yearsCompatible(a, b) {
  if (a === undefined || b === undefined) return true;
  return Math.abs(a - b) <= 1;
}

/**
 * Pick the best title match out of the candidates from one search round.
 * @param {object} record the parsed record.
 * @param {object[]} candidates search hits.
 * @returns {{ record: object, score: number, source: string } | undefined}
 */
export function bestTitleMatch(record, candidates) {
  const year = yearOf(record);
  let best;
  for (const candidate of candidates) {
    const score = titleSimilarity(record.title, candidate.title);
    if (score < MIN_TITLE_MATCH) continue;
    if (!yearsCompatible(year, yearOf(candidate))) continue;
    if (best === undefined || score > best.score) {
      best = { record: candidate, score, source: String(candidate.source ?? 'unknown') };
    }
  }
  return best;
}

/** Run a bounded number of jobs at a time. */
async function mapLimit(items, limit, worker) {
  const out = new Array(items.length);
  let cursor = 0;
  const workers = new Array(Math.max(1, Math.min(limit, items.length))).fill(null).map(async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      out[index] = await worker(items[index], index);
    }
  });
  await Promise.all(workers);
  return out;
}

/** One parsed entry whose DOI is absent: search for a near-identical title. */
async function matchByTitle(record, options) {
  const { signal, log } = options;
  const query = String(record.title ?? '').trim();
  if (query === '') return { status: 'unmatched', note: 'no title to search with' };

  const settled = await Promise.allSettled([
    searchCrossref(query, { rows: 5, signal }),
    searchOpenAlex(query, { rows: 5, signal }),
  ]);
  const candidates = [];
  const failures = [];
  for (const [index, result] of settled.entries()) {
    const source = index === 0 ? 'crossref' : 'openalex';
    if (result.status === 'fulfilled') candidates.push(...result.value);
    else failures.push(`${source}: ${String(result.reason?.message ?? result.reason).slice(0, 120)}`);
  }

  const best = bestTitleMatch(record, candidates);
  if (best === undefined) {
    return {
      status: 'unmatched',
      note: candidates.length === 0
        ? `no source answered${failures.length === 0 ? '' : ` (${failures.join('; ')})`}`
        : `${candidates.length} candidates, none matched the title closely enough`,
    };
  }

  const merged = mergeRecords([best.record]);
  const next = normalizeRecord({
    ...record,
    ...merged.record,
    // The printed title stays when the source agrees; the source's wins when it
    // does not, because the source is the authority on how the work is titled.
    title: merged.record.title ?? record.title,
    id: record.id,
    raw: record.raw ?? '',
  });
  next.matchedBy = 'title';
  next.matchScore = Number(best.score.toFixed(3));
  if (log !== undefined) log.debug?.(`title match ${best.source} ${next.matchScore} for ${record.id}`);
  return { status: 'matched', record: next, source: best.source, score: best.score };
}

/**
 * Check a parsed list against the sources.
 * @param {object[]} records parsed records, in printed order.
 * @param {{ signal?: AbortSignal, limit?: number, checkTitleMatches?: boolean, log?: object }} [options]
 * @returns {Promise<{
 *   records: object[],
 *   outcomes: Array<{ index: number, id: string, status: string, DOI?: string, raw?: string, title?: string, note?: string, score?: number, corrections?: string[] }>,
 *   summary: { total: number, verified: number, matched: number, deadDoi: number, unmatched: number, checked: number, skipped: number },
 *   report: string[],
 * }>}
 */
export async function checkRecords(records, options = {}) {
  const list = (Array.isArray(records) ? records : []).map((record) => {
    const normalized = normalizeRecord(record);
    // `normalizeRecord` drops non-CSL fields, but the printed `raw` text is what
    // the verify list shows beside each outcome; carry it alongside the record.
    if (typeof record?.raw === 'string' && record.raw.trim() !== '') normalized.raw = record.raw.trim();
    return normalized;
  });
  const {
    signal,
    limit = DEFAULT_CHECK_LIMIT,
    checkTitleMatches = true,
  } = options;
  const budget = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : DEFAULT_CHECK_LIMIT;

  // One lookup per distinct DOI: a duplicated reference must not cost a second
  // round of network calls.
  const dois = [...new Set(list.map((record) => cleanDoi(record.DOI)).filter((doi) => doi !== undefined))];
  const resolved = new Map();
  const doiFailure = new Map();
  const registeredDois = new Map();

  await mapLimit(dois, 4, async (doi) => {
    if (signal?.aborted) return;
    try {
      const { records: found, failures } = await resolveDoiAcrossSources(doi, { signal });
      if (found.length === 0) {
        // No bibliographic source has the DOI, but it may still be registered —
        // a Chinese DOI lives with CNKI/Wanfang, not with Crossref. Ask the DOI
        // handle system directly, so a valid Chinese DOI is not called fabricated.
        try {
          const handle = await resolveHandle(doi, { signal });
          if (handle.registered === true) registeredDois.set(doi, handle.url);
        } catch {
          /* offline or blocked: treat as unresolvable, not as registered */
        }
        doiFailure.set(doi, failures.map((failure) => failure.source).join(', ') || 'no source tried');
        return;
      }
      resolved.set(doi, mergeRecords(found));
    } catch (error) {
      doiFailure.set(doi, String(error?.message ?? error).slice(0, 160));
    }
  });

  // Title searching is the expensive part, so it is capped and the cap is stated
  // rather than silently applied.
  const needingTitle = [];
  list.forEach((record, index) => {
    if (cleanDoi(record.DOI) !== undefined) return;
    if (!checkTitleMatches) return;
    if (typeof record.title !== 'string' || record.title.trim() === '') return;
    needingTitle.push(index);
  });
  const titleTargets = needingTitle.slice(0, budget);
  const skipped = needingTitle.length - titleTargets.length;

  const titleResults = new Map();
  await mapLimit(titleTargets, 3, async (index) => {
    if (signal?.aborted) return;
    titleResults.set(index, await matchByTitle(list[index], options));
  });

  const out = [];
  const outcomes = [];
  const report = [];
  const summary = { total: list.length, verified: 0, matched: 0, deadDoi: 0, unverifiable: 0, unmatched: 0, checked: 0, skipped };

  list.forEach((record, index) => {
    const doi = cleanDoi(record.DOI);

    if (doi !== undefined) {
      const merged = resolved.get(doi);
      if (merged === undefined) {
        // A DOI that no bibliographic source resolved but that is registered in
        // the DOI handle system is real, just outside Crossref et al. — a CNKI or
        // Wanfang DOI. Keep it as printed and say so, instead of calling it dead.
        const registeredUrl = registeredDois.get(doi);
        if (registeredUrl !== undefined) {
          summary.unverifiable += 1;
          out.push(record);
          outcomes.push({
            index,
            id: String(record.id ?? identifierFor(record)),
            status: 'unverifiable',
            DOI: doi,
            raw: record.raw ?? '',
            title: record.title ?? '',
            note: `DOI registered outside Crossref (resolves to ${registeredUrl}); kept as printed — not verifiable here`,
          });
          return;
        }
        summary.deadDoi += 1;
        out.push(record);
        outcomes.push({
          index,
          id: String(record.id ?? identifierFor(record)),
          status: 'dead-doi',
          DOI: doi,
          raw: record.raw ?? '',
          title: record.title ?? '',
          note: doiFailure.get(doi) === undefined
            ? 'this DOI resolved nowhere'
            : `this DOI resolved nowhere (${doiFailure.get(doi)})`,
        });
        return;
      }
      summary.verified += 1;
      summary.checked += 1;
      const next = normalizeRecord({ ...record, ...merged.record, id: record.id, raw: record.raw });
      if (typeof record.raw === 'string') next.raw = record.raw;
      out.push(next);
      outcomes.push({
        index,
        id: String(record.id ?? identifierFor(next)),
        status: 'verified',
        DOI: doi,
        raw: record.raw ?? '',
        title: next.title ?? '',
        corrections: merged.conflicts.length === 0 ? [] : merged.conflicts.map((conflict) => conflict.field),
      });
      return;
    }

    const result = titleResults.get(index);
    if (result !== undefined && result.status === 'matched') {
      summary.matched += 1;
      summary.checked += 1;
      out.push(result.record);
      outcomes.push({
        index,
        id: String(record.id ?? identifierFor(result.record)),
        status: 'matched',
        DOI: cleanDoi(result.record.DOI),
        raw: record.raw ?? '',
        title: result.record.title ?? '',
        score: Number((result.score ?? 0).toFixed(3)),
        note: `no DOI printed; matched by title through ${result.source}`,
      });
      return;
    }

    summary.unmatched += 1;
    if (result !== undefined) summary.checked += 1;
    out.push(record);
    outcomes.push({
      index,
      id: String(record.id ?? identifierFor(record)),
      status: 'unmatched',
      raw: record.raw ?? '',
      title: record.title ?? '',
      note: result?.note ?? (checkTitleMatches ? 'no DOI and no title to search with' : 'title matching was switched off'),
    });
  });

  report.push(
    `Checked ${summary.total} parsed ${summary.total === 1 ? 'entry' : 'entries'}: `
    + `${summary.verified} resolved by DOI`
    + `, ${summary.matched} matched by title`
    + `, ${summary.deadDoi} with a DOI that resolves nowhere`
    + `, ${summary.unverifiable} registered outside Crossref and not verifiable here`
    + `, ${summary.unmatched} left as parsed.`,
  );
  if (summary.deadDoi > 0) {
    report.push(`A DOI that resolves nowhere is the signature of a fabricated citation: ${summary.deadDoi} flagged, kept exactly as printed.`);
  }
  if (summary.unverifiable > 0) {
    report.push(`A DOI registered outside Crossref (e.g. a CNKI/Wanfang DOI) is real but cannot be verified against the western sources: ${summary.unverifiable} kept as printed, not flagged as fabricated.`);
  }
  if (skipped > 0) {
    report.push(`${skipped} entries were not title-searched because the run is capped at ${budget}; re-run with a higher \`limit\` to check them.`);
  }

  // Entries that arrived with no usable content at all are reported rather than
  // dropped, so the count the user sees matches the count they pasted.
  const empty = out.filter((record) => !hasContent(record)).length;
  if (empty > 0) report.push(`${empty} ${empty === 1 ? 'entry' : 'entries'} parsed to nothing usable and ${empty === 1 ? 'is' : 'are'} kept as raw text only.`);

  return { records: out, outcomes, summary, report };
}
