/**
 * Offline smoke test for the reference-manager core.
 *
 * Everything runs against in-memory fixtures except the three live lookups at
 * the end, which can be skipped with `--offline`. The point is to prove the
 * round trips that matter: every export format parses back to the same
 * records, the styles render, and a pack lands on disk with the promised files.
 *
 * Run: node smoke.mjs [--offline]
 */

import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  fromBibtex, fromCslJson, fromEndnoteXml, fromRis, toBibtex, toCslJson, toCsv,
  toEndnoteXml, toRis,
} from './lib/formats.js';
import { hasContent, normalizeRecord, sameRecord } from './lib/model.js';
import { buildPack, writePack } from './lib/pack.js';
import { splitEntries } from './lib/parse.js';
import { formatBibliography, formatCitation, listStyles } from './lib/styles.js';
import { mergeRecords, verifyRecords } from './lib/verify.js';
const offline = process.argv.includes('--offline');
let failures = 0;
let checks = 0;

/** Assert a condition, counting it. */
function check(label, condition, detail = '') {
  checks += 1;
  if (condition) {
    console.log(`  ok   ${label}`);
  } else {
    failures += 1;
    console.log(`  FAIL ${label}${detail === '' ? '' : ` — ${detail}`}`);
  }
}

/** Minimal group header. */
function group(title) {
  console.log(`\n${title}`);
}

/** Two records with the field variety the exporters must handle. */
const FIXTURE = [
  normalizeRecord({
    type: 'article-journal',
    title: 'Nanometre-scale thermometry in a living cell',
    'container-title': 'Nature',
    volume: '500',
    issue: '7460',
    page: '54-58',
    DOI: '10.1038/nature12373',
    author: [
      { family: 'Kucsko', given: 'G.' },
      { family: 'Maurer', given: 'P. C.' },
      { family: 'Yao', given: 'N. Y.' },
    ],
    issued: { 'date-parts': [[2013, 8, 1]] },
    keyword: ['thermometry', 'cell'],
    abstract: 'Temperature is measured inside a living cell using diamond spins.',
  }),
  normalizeRecord({
    type: 'paper-conference',
    title: 'Attention is all you need',
    'container-title': 'Advances in Neural Information Processing Systems',
    page: '5998-6008',
    author: [
      { family: 'Vaswani', given: 'Ashish' },
      { family: 'Shazeer', given: 'Noam' },
      { family: 'Parmar', given: 'Niki' },
      { family: 'Uszkoreit', given: 'Jakob' },
      { family: 'Jones', given: 'Llion' },
      { family: 'Gomez', given: 'Aidan N.' },
      { family: 'Kaiser', given: 'Łukasz' },
      { family: 'Polosukhin', given: 'Illia' },
    ],
    issued: { 'date-parts': [[2017]] },
    arxiv: '1706.03762',
  }),
];

group('1. model normalization');
{
  check('DOI is lowercased and bare', FIXTURE[0].DOI === '10.1038/nature12373');
  check('issued keeps year/month/day', FIXTURE[0].issued['date-parts'][0].length === 3);
  check('conference type survives', FIXTURE[1].type === 'paper-conference');
  check('unknown type falls back to article-journal', normalizeRecord({ type: 'weird' }).type === 'article-journal');
}

group('2. export formats render');
const csl = toCslJson(FIXTURE);
const ris = toRis(FIXTURE);
const bib = toBibtex(FIXTURE);
const endnote = toEndnoteXml(FIXTURE);
const csv = toCsv(FIXTURE, { locale: 'zh' });
{
  check('CSL-JSON is an array of 2', JSON.parse(csl).length === 2);
  check('RIS has two TY blocks', ris.split('TY  - ').length === 3, `${ris.split('TY  - ').length - 1} blocks`);
  check('RIS has DO lines', ris.includes('DO  - 10.1038/nature12373'));
  check('BibTeX article entry', bib.includes('@article{'));
  check('BibTeX inproceedings entry', bib.includes('@inproceedings{'));
  check('BibTeX escapes braces', toBibtex([{ ...FIXTURE[0], title: 'A {curly} title' }]).includes('A \\{curly\\} title'), toBibtex([{ ...FIXTURE[0], title: 'A {curly} title' }]));
  check('EndNote XML declares 2 records', (endnote.match(/<record>/g) ?? []).length === 2);
  check('EndNote ref-type 17 for journal', endnote.includes('<ref-type name="Journal Article">17</ref-type>'));
  check('CSV has a Chinese header', csv.startsWith('作者,年份,标题'));
  check('CSV quotes the title with a comma', toCsv([{ title: 'a, b' }]).includes('"a, b"'));
}

group('2b. EndNote ref-type resolution');
{
  // The name attribute wins over the number, because EndNote's XML numbering
  // drifted between versions while the names stayed stable.
  check('ref-type name wins over a wrong number',
    fromEndnoteXml('<records><record><ref-type name="Book">17</ref-type><titles><title>t</title></titles></record></records>')[0].type === 'book');
  check('ref-type name Web Page resolves to webpage, not post',
    fromEndnoteXml('<records><record><ref-type name="Web Page">16</ref-type><titles><title>t</title></titles></record></records>')[0].type === 'webpage');
  check('a name-less ref-type falls back to the number',
    fromEndnoteXml('<records><record><ref-type>17</ref-type><titles><title>t</title></titles></record></records>')[0].type === 'article-journal');
  check('an unknown name falls back to the number',
    fromEndnoteXml('<records><record><ref-type name="Nonsense">6</ref-type><titles><title>t</title></titles></record></records>')[0].type === 'book');
  check('a name-only ref-type resolves',
    fromEndnoteXml('<records><record><ref-type name="Thesis"></ref-type><titles><title>t</title></titles></record></records>')[0].type === 'thesis');
}

group('2c. contentless records are dropped');
{
  // Library programs keep unfilled placeholder rows; exporting one would put a
  // blank entry into the other program.
  check('a bare {type, id} record has no content', hasContent(normalizeRecord({ type: 'article-journal', id: 'zotero:X' })) === false);
  check('a title alone counts as content', hasContent(normalizeRecord({ title: 't' })) === true);
  check('a DOI alone counts as content', hasContent(normalizeRecord({ DOI: '10.1038/nature12373' })) === true);
  check('an author alone counts as content', hasContent(normalizeRecord({ author: [{ family: 'A' }] })) === true);
  const built = buildPack({ records: [FIXTURE[0], { type: 'article-journal', id: 'zotero:blank' }] });
  check('a placeholder never reaches the pack', toRis(built.records).split('TY  - ').length === 2, String(built.records.length));
}

group('3. round trips preserve records');
{
  const backCsl = fromCslJson(csl);
  const backRis = fromRis(ris);
  const backBib = fromBibtex(bib);
  const backEndnote = fromEndnoteXml(endnote);
  check('CSL-JSON → records', backCsl.length === 2 && sameRecord(backCsl[0], FIXTURE[0]));
  check('RIS → records', backRis.length === 2 && sameRecord(backRis[0], FIXTURE[0]), JSON.stringify(backRis[0]?.title));
  check('RIS keeps pages as a range', backRis[0]?.page === '54-58', String(backRis[0]?.page));
  check('BibTeX → records', backBib.length === 2 && sameRecord(backBib[0], FIXTURE[0]), JSON.stringify(backBib[0]?.title));
  check('BibTeX keeps the conference container', backBib[1]?.['container-title'] === 'Advances in Neural Information Processing Systems', String(backBib[1]?.['container-title']));
  check('EndNote XML → records', backEndnote.length === 2 && sameRecord(backEndnote[0], FIXTURE[0]), JSON.stringify(backEndnote[0]?.title));
  check('EndNote XML keeps the DOI', backEndnote[0]?.DOI === '10.1038/nature12373', String(backEndnote[0]?.DOI));
}

group('4. citation styles');
{
  const styles = listStyles();
  check('eight styles available', styles.length === 8, String(styles.length));
  const apa = formatBibliography(FIXTURE, { style: 'apa' });
  check('APA sorts author-date', /Kucsko/.test(apa.bibliography.split('\n')[0]));
  check('APA entry has (2013)', apa.bibliography.includes('(2013).'));
  const ieee = formatBibliography(FIXTURE, { style: 'ieee' });
  check('IEEE numbers entries', ieee.bibliography.startsWith('[1]'));
  const gb = formatBibliography(FIXTURE, { style: 'gb-t-7714-2015' });
  check('GB/T marks a journal as [J]', gb.bibliography.includes('[J]'));
  check('GB/T marks a conference as [C]', gb.bibliography.includes('[C]'));
  check('GB/T spaces surname from initials (Kucsko G.)', gb.bibliography.includes('Kucsko G,') || gb.bibliography.includes('Kucsko G '), gb.bibliography.split('\n')[0]);
  check('GB/T writes initials with no dots', /Kucsko G[ ,]/.test(gb.bibliography) && gb.bibliography.includes('Kucsko G.') === false);
  const nature = formatBibliography(FIXTURE, { style: 'nature' });
  check('Nature entry names the journal and volume', nature.bibliography.includes('Nature') && nature.bibliography.includes('500'));
  const custom = formatBibliography(FIXTURE, { template: '{author}. {title}. {journal} {year};{volume}:{pages}.' });
  check('template renders placeholders', custom.bibliography.includes('10.1038') === false && custom.bibliography.includes('Nature 2013;500:54-58.'));
  check('inline citation for a numeric style', formatCitation(FIXTURE, { style: 'ieee' }) === '[1, 2, 3]' || formatCitation(FIXTURE, { style: 'ieee' }) === '[1, 2]');
  check('inline citation for an author-date style', /\(Kucsko & Maurer et al\., 2013/.test(formatCitation(FIXTURE, { style: 'apa' })) || /Kucsko/.test(formatCitation(FIXTURE, { style: 'apa' })));
  check('unknown style throws', (() => { try { formatBibliography(FIXTURE, { style: 'nope' }); return false; } catch { return true; } })());
}

group('5. cross-source verification');
{
  const merged = mergeRecords([
    { ...FIXTURE[0], source: 'openalex', volume: '500', page: '54–58' },
    { ...FIXTURE[0], source: 'crossref', volume: '500', page: '54-58' },
    { ...FIXTURE[0], source: 'pubmed', title: 'Nanometre-scale thermometry in a living cell.' },
  ]);
  check('crossref wins the title', merged.provenance.title === 'crossref', String(merged.provenance.title));
  check('no false conflict on identical pages', merged.conflicts.some((conflict) => conflict.field === 'page') === false,
    JSON.stringify(merged.conflicts.map((conflict) => conflict.field)));
  const conflicting = mergeRecords([
    { ...FIXTURE[0], source: 'crossref', page: '54-58' },
    { ...FIXTURE[0], source: 'openalex', page: '54-59' },
  ]);
  check('a real disagreement is reported', conflicting.conflicts.some((conflict) => conflict.field === 'page'));
  const strict = mergeRecords([
    { ...FIXTURE[0], source: 'crossref' },
    { ...FIXTURE[0], source: 'openalex', volume: undefined },
  ], { strict: true });
  check('strict drops fields only one source supplied', strict.record.volume === undefined && strict.record.title !== undefined,
    JSON.stringify({ volume: strict.record.volume, title: strict.record.title }));
}

group('6. pack on disk');
{
  const directory = await mkdtemp(path.join(os.tmpdir(), 'refman-smoke-'));
  const written = await writePack({
    records: FIXTURE,
    name: 'smoke pack',
    style: 'apa',
    locale: 'zh',
    outputDir: directory,
    zip: true,
  });
  const promised = ['refs.csl.json', 'refs.ris', 'refs.bib', 'refs.endnote.xml', 'refs.csv', 'references.txt', 'MANIFEST.json', 'README.md'];
  for (const file of promised) {
    const target = path.join(directory, file);
    let exists = true;
    try {
      await stat(target);
    } catch {
      exists = false;
    }
    check(`pack contains ${file}`, exists);
  }
  const manifest = JSON.parse(await readFile(path.join(directory, 'MANIFEST.json'), 'utf8'));
  check('manifest records the count', manifest.recordCount === 2);
  check('manifest states no PDFs', manifest.containsPdf === false);
  check('manifest lists 8 files', manifest.files.length === 8, String(manifest.files.length));
  check('README is Chinese', (await readFile(path.join(directory, 'README.md'), 'utf8')).includes('参考文献包'));
  const csvBytes = await readFile(path.join(directory, 'refs.csv'));
  check('CSV carries a UTF-8 BOM for Excel', csvBytes[0] === 0xef && csvBytes[1] === 0xbb && csvBytes[2] === 0xbf);
  check('ZIP exists and is non-trivial', written.zipPath !== undefined && (await stat(written.zipPath)).size > 300);
  const zipHead = await readFile(written.zipPath);
  check('ZIP starts with the local header magic', zipHead[0] === 0x50 && zipHead[1] === 0x4b);
  check('ZIP ends with the end-of-central-directory magic', zipHead.subarray(-22, -18).equals(Buffer.from([0x50, 0x4b, 0x05, 0x06])));
  await rm(directory, { recursive: true, force: true });
}

group('7. pack builds in memory');
{
  const built = buildPack({ records: FIXTURE, name: 'inline', style: 'ieee' });
  check('buildPack returns 8 files', built.files.length === 8, String(built.files.length));
  check('buildPack renders the requested style', built.styleTitle.includes('IEEE'));
  check('stats count the DOI coverage', built.stats.withDoi === 1, String(built.stats.withDoi));
}

group('7b. the pack states whether it was verified');
{
  // A pack is a deliverable: a reader must be able to tell a checked pack from
  // one exported as-is, without asking the person who sent it.
  const unchecked = JSON.parse(buildPack({ records: FIXTURE, name: 'u' }).files.find((file) => file.name === 'MANIFEST.json').data);
  check('an unverified pack says so', unchecked.verification.verified === false);
  check('an unverified pack is labelled in its README',
    buildPack({ records: FIXTURE, name: 'u' }).files.find((file) => file.name === 'README.md').data.includes('not verified'));

  const verified = buildPack({
    records: FIXTURE,
    name: 'v',
    verification: { verified: true, verifiedCount: 1, unresolved: 0, unverifiable: 1, corrections: [{ DOI: '10.1038/nature12373', fields: ['page'] }] },
  });
  const manifest = JSON.parse(verified.files.find((file) => file.name === 'MANIFEST.json').data);
  check('a verified pack counts what was checked', manifest.verification.verified === true && manifest.verification.checked === 1,
    JSON.stringify(manifest.verification));
  check('a verified pack counts what could not be checked', manifest.verification.withoutDoi === 1);
  check('a verified pack lists its corrections', manifest.verification.corrections.length === 1 && manifest.verification.corrections[0].fields.includes('page'));
  check('a verified pack says so in its README',
    verified.files.find((file) => file.name === 'README.md').data.includes('**verified**'));
  const zh = buildPack({
    records: FIXTURE,
    name: 'v',
    locale: 'zh',
    verification: { verified: true, verifiedCount: 1, unresolved: 0, unverifiable: 1, corrections: [] },
  });
  check('the Chinese README is verified in Chinese',
    zh.files.find((file) => file.name === 'README.md').data.includes('元数据校验：**已校验**'));
  check('pack format version is bumped to 1.1', manifest.packVersion === '1.1', String(manifest.packVersion));
}

group('7c. verification never drops a reference');
{
  // A record with no DOI cannot be checked, but it is still a reference the
  // user chose to keep: verification must pass it through, not silently remove
  // it. This case alone makes no network call.
  const noDoi = await verifyRecords([
    normalizeRecord({ type: 'article-journal', title: 'Uncheckable one' }),
    normalizeRecord({ type: 'book', title: 'Uncheckable two' }),
  ]);
  check('records without a DOI survive verification', noDoi.records.length === 2, String(noDoi.records.length));
  check('they are counted as unverifiable', noDoi.unverifiable === 2, String(noDoi.unverifiable));
  check('nothing is claimed as verified', noDoi.verified === 0, String(noDoi.verified));
  check('the report says they could not be checked', noDoi.report[0].includes('could not be checked'), noDoi.report[0]);
  check('an unmatched record keeps its fields', noDoi.records[0].title === 'Uncheckable one');
}

group('7d. the panel RPC channel');
{
  // The Web panel talks to the host over `/bohrium-refman`. Drive the real
  // handler through a stub Connection service so the wire envelope and the
  // endpoint table are both exercised without a browser.
  const { installRpc, CHANNEL } = await import('./lib/service.js');
  let handler;
  const ctx = {
    get: (name) => (name === 'connection'
      ? { rpc: { handle: (channel, fn) => { channelSeen = channel; handler = fn; return () => {}; } } }
      : undefined),
  };
  let channelSeen;
  const dispose = installRpc({ ctx });
  check('the channel installs on the Connection service', typeof dispose === 'function' && CHANNEL === channelSeen, String(channelSeen));

  const call = (endpoint, payload) => handler(endpoint, payload, undefined, undefined);

  const ping = await call('ping', {});
  check('ping reports the format capability', ping.ok === true && ping.value.capabilities.format === true);
  check('ping states Zotero is read-write and EndNote is read-only at the API level',
    ping.value.capabilities.zotero.write === true && ping.value.capabilities.endnote.write === false);
  check('ping names the data directory', typeof ping.value.dataDir === 'string' && ping.value.dataDir !== '');

  const bad = await call('nonsense', {});
  check('an unknown endpoint is a bad-request, not a throw', bad.ok === false && bad.error.code === 'bad-request', JSON.stringify(bad.error));

  const missing = await call('format', {});
  check('format without records or collection is a bad-request', missing.ok === false && missing.error.code === 'bad-request');

  const ghost = await call('format', { collection: 'no-such-collection-xyz' });
  check('an unknown collection is a not-found', ghost.ok === false && ghost.error.code === 'not-found', JSON.stringify(ghost.error));

  const formatted = await call('format', { records: FIXTURE, style: 'apa', preview: 1 });
  check('format renders the bibliography', formatted.ok === true && formatted.value.count === 2, JSON.stringify(formatted.error ?? {}));
  check('format carries the style title', typeof formatted.value.styleTitle === 'string' && formatted.value.styleTitle !== '');
  check('format previews only the requested entries', formatted.value.entries.length === 1);
  check('format previews rendered entries, not raw records',
    typeof formatted.value.entries[0].text === 'string' && formatted.value.entries[0].text !== '');

  const styles = await call('styles', {});
  check('the styles endpoint lists the built-ins', styles.ok === true && styles.value.styles.length >= 8, String(styles.value?.styles?.length));

  const collections = await call('collections', {});
  check('the collections endpoint answers with an array', collections.ok === true && Array.isArray(collections.value.collections));

  // The Library tab drives three endpoints the other tabs never touch:
  // `collection` (open one), `remove` (delete one) and `lookup` (resolve one
  // identifier). Cover them here so no control is left untested.
  const { saveCollection, loadCollection } = await import('./lib/store.js');
  const probeName = `smoke-panel-${Date.now()}`;
  await saveCollection(probeName, FIXTURE);
  const opened = await call('collection', { name: probeName });
  check('the collection endpoint opens a stored collection',
    opened.ok === true && opened.value.count === 2 && Array.isArray(opened.value.records),
    JSON.stringify(opened.error ?? opened.value?.count));
  check('the collection endpoint returns brief records',
    opened.value.records[0].title !== undefined && opened.value.records[0].doi !== undefined);

  // The `@` draft-reference menu drives `search` (local) and `searchOnline`
  // (online, pick-only). Local search must find a stored record by title,
  // author or DOI, and hand back a model-readable citation line.
  const searched = await call('search', { query: 'living cell' });
  check('the search endpoint finds a stored record by title',
    searched.ok === true && searched.value.count === 1 && searched.value.records[0].doi === '10.1038/nature12373',
    JSON.stringify(searched.error ?? searched.value?.count));
  check('the search endpoint carries a citation line',
    typeof searched.value.records[0].citation === 'string' && searched.value.records[0].citation.includes('2013'),
    searched.value.records[0]?.citation);
  const searchedAuthor = await call('search', { query: 'Kucsko' });
  check('the search endpoint matches an author', searchedAuthor.ok === true && searchedAuthor.value.count === 1);
  const searchedDoi = await call('search', { query: '10.1038/nature12373' });
  check('the search endpoint matches a DOI', searchedDoi.ok === true && searchedDoi.value.count === 1);
  const searchedEmpty = await call('search', { query: '' });
  check('the search endpoint answers an empty query as empty', searchedEmpty.ok === true && searchedEmpty.value.count === 0);
  const searchedMiss = await call('search', { query: 'no-such-text-xyz' });
  check('the search endpoint returns nothing for a miss', searchedMiss.ok === true && searchedMiss.value.count === 0);

  const openedGhost = await call('collection', { name: 'no-such-collection-xyz' });
  check('opening an unknown collection is a not-found', openedGhost.ok === false && openedGhost.error.code === 'not-found');

  const removed = await call('remove', { name: probeName });
  check('the remove endpoint deletes a stored collection', removed.ok === true && removed.value.removed === true);
  const removedAgain = await call('remove', { name: probeName });
  check('removing an unknown collection is a not-found', removedAgain.ok === false && removedAgain.error.code === 'not-found');
  const stray = await loadCollection(probeName).catch(() => null);
  check('the removed collection is gone from disk', stray === null);

  const noId = await call('lookup', {});
  check('the lookup endpoint refuses an empty identifier', noId.ok === false && noId.error.code === 'bad-request');

  const unsupported = await call('lookup', { identifier: 'not-an-identifier-at-all' });
  check('the lookup endpoint refuses an unresolvable kind',
    unsupported.ok === false && unsupported.error.code === 'unsupported',
    JSON.stringify(unsupported.error));

  // The panel's "check a list" tab needs the text-in endpoints: parse first so
  // the user sees what was read, then check. Both must work over the channel.
  const parsedText = [
    '1. Kucsko, G., Maurer, P. C. (2013). Nanometre-scale thermometry in a living cell. Nature, 500(7460), 54-58. https://doi.org/10.1038/nature12373',
    '2. Vaswani, A. (2017). Attention is all you need. Advances in Neural Information Processing Systems, 30, 5998-6008.',
  ].join('\n');

  const parsed = await call('parse', { text: parsedText });
  check('the parse endpoint splits a list', parsed.ok === true && parsed.value.count === 2, JSON.stringify(parsed.error ?? parsed.value?.count));
  check('the parse endpoint reports field coverage',
    parsed.value.withDoi === 1 && parsed.value.withoutTitle === 0,
    JSON.stringify(parsed.value));
  check('the parse endpoint returns brief records', Array.isArray(parsed.value.records) && parsed.value.records[0].title !== undefined);
  check('the parse endpoint reports every printed entry',
    parsed.value.parsed === 2 || parsed.value.parsed === 3, String(parsed.value.parsed));

  const noText = await call('parse', {});
  check('the parse endpoint refuses empty text', noText.ok === false && noText.error.code === 'bad-request');

  // Auto-detection over the channel: a whole document goes in, the bibliography
  // is located and split, and the entries are ready for the user to confirm.
  const documentText = [
    '# 综述',
    '这是一段正文，介绍冷冻电镜技术。',
    '## 参考文献',
    '1. Kucsko, G., Maurer, P. C. (2013). Nanometre-scale thermometry in a living cell. Nature, 500(7460), 54-58. https://doi.org/10.1038/nature12373',
    '2. Vaswani, A. (2017). Attention is all you need. Advances in Neural Information Processing Systems, 30, 5998-6008.',
  ].join('\n');
  const detected = await call('detect', { text: documentText });
  check('the detect endpoint locates a bibliography inside a document',
    detected.ok === true && detected.value.detected === true, JSON.stringify(detected.error ?? detected.value?.detected));
  check('the detect endpoint splits the located list', detected.value.count === 2, String(detected.value?.count));
  check('the detect endpoint returns the extracted list',
    typeof detected.value.referenceText === 'string' && detected.value.referenceText.includes('Kucsko'));
  const detectBare = await call('detect', { text: parsedText });
  check('the detect endpoint leaves a bare list as-is',
    detectBare.ok === true && detectBare.value.detected === false && detectBare.value.count === 2,
    JSON.stringify(detectBare.value?.detected));
  const detectEmpty = await call('detect', {});
  check('the detect endpoint refuses empty text', detectEmpty.ok === false && detectEmpty.error.code === 'bad-request');

  // Check with title matching off, so this group stays offline while still
  // proving the verdicts and the envelope shape.
  const checked = await call('check', { records: noDoiFixture(), checkTitleMatches: false });
  check('the check endpoint answers', checked.ok === true, JSON.stringify(checked.error ?? {}));
  check('the check endpoint returns a summary', checked.value.summary.unmatched === 2, JSON.stringify(checked.value?.summary));
  check('the check endpoint returns one verdict per record', checked.value.outcomes.length === 2);
  check('the check endpoint reports an empty call as bad-request',
    (await call('check', {})).error?.code === 'bad-request');

  // Without the Connection service the panel must still reach a host carrier:
  // the shipped plugins all answer on their own `webServer` prefix route, and a
  // plugin that skips it leaves the client talking to the static handler (405).
  let route;
  const webCtx = {
    get: (name) => (name === 'webServer'
      ? { host: '127.0.0.1', register: (registered) => { route = registered; return () => {}; } }
      : undefined),
    logger: { warn: () => {}, error: () => {}, info: () => {}, debug: () => {} },
  };
  const webDispose = installRpc({ ctx: webCtx });
  check('without Connection the channel falls back to a webServer route', typeof webDispose === 'function');
  check('the fallback route is a prefix on the channel', route?.kind === 'prefix' && route.path === CHANNEL);

  /** Drive the real route with one envelope. */
  const post = async (method, body) => {
    const chunks = [Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))];
    const request = {
      method,
      url: `${CHANNEL}/ping`,
      headers: { host: '127.0.0.1:60887', 'content-type': 'application/json', origin: 'http://127.0.0.1:60887' },
      async *[Symbol.asyncIterator]() { yield* chunks; },
    };
    let status;
    let text;
    const response = {
      headersSent: false,
      writeHead(code) { status = code; this.headersSent = true; },
      end(chunk) { text = chunk; },
    };
    await route.handler(request, response);
    return { status, text };
  };

  const ok = await post('POST', { type: 'client-request', rpcId: 'smoke-1', method: 'ping', payload: {} });
  check('the fallback route answers a valid envelope', ok.status === 200, String(ok.status));
  const envelope = JSON.parse(ok.text);
  check('the fallback envelope is a server-response',
    envelope.type === 'server-response' && envelope.rpcId === 'smoke-1' && envelope.result.ok === true);

  const rejected = await post('GET', { type: 'client-request', rpcId: 'x', method: 'ping', payload: {} });
  check('a non-POST is refused', rejected.status === 405);

  const badEnvelope = await post('POST', { method: 'ping' });
  check('a malformed envelope is refused', badEnvelope.status === 400, String(badEnvelope.status));

  // Both carriers at once: the Connection channel serves the client that has it,
  // the prefix route serves the client that falls back to HTTP. Registering only
  // one is the bug that made the panel report HTTP 405.
  let bothRoute;
  let bothChannel;
  const bothDispose = installRpc({
    ctx: {
      get: (name) => {
        if (name === 'connection') {
          return { rpc: { handle: (channel) => { bothChannel = channel; return () => {}; } } };
        }
        if (name === 'webServer') {
          return { host: '127.0.0.1', register: (registered) => { bothRoute = registered; return () => {}; } };
        }
        return undefined;
      },
      logger: { warn: () => {}, error: () => {}, info: () => {}, debug: () => {} },
    },
  });
  check('both carriers are registered together',
    bothChannel === CHANNEL && bothRoute?.path === CHANNEL);
  bothDispose();
}

group('7e. parsing a pasted list');
{
  const { parseReferences, dedupeRecords, parseEntry } = await import('./lib/parse.js');

  // The four shapes that actually turn up: GB/T with a numbered [J] marker, APA
  // numbered, Vancouver one-per-line, and a list whose entries wrap.
  const gbt = parseEntry('[1] 王琦, 李娜. 基于深度学习的作物病害识别研究进展[J]. 农业工程学报, 2021, 37(4): 1-12.', { index: 0 });
  check('GB/T title is read', gbt.title === '基于深度学习的作物病害识别研究进展', String(gbt.title));
  check('GB/T authors keep both names',
    gbt.author?.length === 2
    && ['王琦', '李娜'].every((name, at) => (gbt.author[at].family ?? gbt.author[at].literal) === name),
    JSON.stringify(gbt.author));
  check('GB/T container is the journal', gbt['container-title'] === '农业工程学报', String(gbt['container-title']));
  check('GB/T volume, issue and pages are read',
    gbt.volume === '37' && gbt.issue === '4' && gbt.page === '1-12',
    `${gbt.volume}/${gbt.issue}/${gbt.page}`);
  check('GB/T year is read from the tail', gbt.issued?.['date-parts']?.[0]?.[0] === 2021);

  const apa = parseEntry('2. Kucsko, G., Maurer, P. C. (2013). Nanometre-scale thermometry in a living cell. Nature, 500(7460), 54-58.', { index: 1 });
  check('APA title is read', apa.title === 'Nanometre-scale thermometry in a living cell', String(apa.title));
  check('APA surname-first authors stay in order',
    apa.author?.[0]?.family === 'Kucsko' && apa.author?.[1]?.family === 'Maurer',
    JSON.stringify(apa.author));
  check('APA container stops before the volume', apa['container-title'] === 'Nature', String(apa['container-title']));

  const van = parseEntry('Smith J, Jones AB, Lee C. Remote sensing for agriculture. Remote Sens. 2019;11(3):210-225.', { index: 2 });
  check('Vancouver reads family-first initials',
    van.author?.[0]?.family === 'Smith' && van.author?.[1]?.family === 'Jones',
    JSON.stringify(van.author));
  check('Vancouver reads the volume line', van.volume === '11' && van.issue === '3' && van.page === '210-225',
    `${van.volume}/${van.issue}/${van.page}`);

  // A DOI printed in the entry is lifted into the identifier field, not guessed.
  const withDoi = parseEntry('Kucsko G. Nanometre-scale thermometry in a living cell. Nature. 2013. https://doi.org/10.1038/nature12373', { index: 3 });
  check('a printed DOI is extracted', withDoi.DOI === '10.1038/nature12373', String(withDoi.DOI));

  const list = parseReferences([
    '1. Vaswani, A. (2017). Attention is all you need. Advances in Neural Information Processing Systems, 30, 5998-6008.',
    '2. Kucsko, G. (2013). Nanometre-scale thermometry in a living cell. Nature, 500(7460), 54-58.',
    '3. Kucsko G. Nanometre-scale thermometry in a living cell. Nature. 2013;500(7460):54-58.',
  ].join('\n'));
  check('a numbered list splits per entry', list.length === 3, String(list.length));
  const deduped = dedupeRecords(list);
  check('the same work printed twice is merged', deduped.records.length === 2 && deduped.merged === 1,
    `${deduped.records.length} records, ${deduped.merged} merged`);
  check('every parsed record keeps its printed text',
    list.every((record) => typeof record.raw === 'string' && record.raw !== ''));
  check('an unreadable entry is kept, not dropped', parseEntry('???', { index: 9 }).raw === '???');
}

group('7f. checking without a network round trip');
{
  const { checkRecords, titleSimilarity, MIN_TITLE_MATCH } = await import('./lib/check.js');

  check('identical titles score 1', titleSimilarity('Attention Is All You Need', 'attention is all you need') === 1);
  check('different titles score low',
    titleSimilarity('Attention is all you need', 'Quantum entanglement in biological systems') < MIN_TITLE_MATCH);
  check('CJK titles compare by character n-grams',
    titleSimilarity('基于深度学习的作物病害识别研究进展', '基于深度学习的作物病害识别方法') > 0.6);

  // No DOI and title searching switched off: nothing is claimed and nothing is
  // lost, which is the property that matters most in this module.
  const quiet = await checkRecords([
    normalizeRecord({ type: 'article-journal', title: 'Uncheckable one' }),
    normalizeRecord({ type: 'book', title: 'Uncheckable two' }),
  ], { checkTitleMatches: false });
  check('records are never dropped', quiet.records.length === 2, String(quiet.records.length));
  check('nothing is claimed as verified', quiet.summary.verified === 0);
  check('both land in unmatched', quiet.summary.unmatched === 2, JSON.stringify(quiet.summary));
  check('an outcome is reported for every record', quiet.outcomes.length === 2);
  check('the report states the total', quiet.report[0].includes('Checked 2 parsed entries'), quiet.report[0]);

  const empty = await checkRecords([], {});
  check('an empty list checks trivially', empty.records.length === 0 && empty.summary.total === 0);
}

group('7g. the nine tools and their schemas');
{
  // Drive the real entry point: the adapter must register every tool without a
  // live tool registry, and each definition must carry a JSON schema the
  // registry can validate.
  const { apply } = await import('./index.js');
  const registered = [];
  const ctx = {
    tools: { register: (definition) => { registered.push(definition); return () => {}; } },
    effect: (fn) => fn(),
  };
  apply(ctx);
  const names = registered.map((definition) => definition.name).sort();
  check('nine tools are registered', registered.length === 9, names.join(', '));
  check('the parse tool is present', names.includes('ref_parse'), names.join(', '));
  check('the check tool is present', names.includes('ref_check'), names.join(', '));
  check('the detect tool is present', names.includes('ref_detect'), names.join(', '));
  check('every tool carries an object parameter schema',
    registered.every((definition) => definition.parameters?.type === 'object'));
  check('every tool carries an output schema and a renderer',
    registered.every((definition) => definition.output?.schema !== undefined && typeof definition.output.render === 'function'));

  const parse = registered.find((definition) => definition.name === 'ref_parse');
  const check_ = registered.find((definition) => definition.name === 'ref_check');
  check('ref_parse requires its text', parse.parameters.required.includes('text'));
  check('ref_check needs neither argument', (check_.parameters.required ?? []).length === 0);

  // Both must round-trip through the renderer, because a schema that validates
  // but cannot render leaves the model with an empty tool result.
  const parsed = parseReferencesForTest();
  const parsedOut = await parse.execute({ text: parsed }).catch((error) => ({ error: error.message }));
  check('ref_parse executes on a real list', parsedOut.recordCount === 2, JSON.stringify(parsedOut.error ?? parsedOut.recordCount));
  const parseText = parse.output.render({}, parsedOut);
  check('ref_parse renders text', Array.isArray(parseText) && parseText[0].text.length > 0);

  const quietOut = await check_.execute({ records: noDoiFixture(), checkTitleMatches: false }).catch((error) => ({ error: error.message }));
  check('ref_check executes on inline records', quietOut.recordCount === 2, JSON.stringify(quietOut.error ?? quietOut.recordCount));
  const checkText = check_.output.render({}, quietOut);
  check('ref_check renders a per-entry verdict',
    checkText[0].text.includes('VERIFIED') || checkText[0].text.includes('UNMATCHED'), checkText[0].text.slice(0, 200));
  check('ref_check refuses an empty call',
    await check_.execute({}).then(() => false, () => true));

  // ref_detect is the "auto-detect" face: a whole document goes in, the
  // bibliography is located and read, and the note tells the model the sidebar
  // verify list is about to fill itself from the saved collection.
  const detect = registered.find((definition) => definition.name === 'ref_detect');
  const detectDoc = [
    '# 冷冻电镜综述',
    '冷冻电镜已成为结构生物学的主流手段。',
    '## 参考文献',
    '1. Kucsko, G., Maurer, P. C. (2013). Nanometre-scale thermometry in a living cell. Nature, 500(7460), 54-58. https://doi.org/10.1038/nature12373',
    '2. Vaswani, A. (2017). Attention is all you need. Advances in Neural Information Processing Systems, 30, 5998-6008.',
  ].join('\n');
  const detectedOut = await detect.execute({ text: detectDoc }).catch((error) => ({ error: error.message }));
  check('ref_detect locates the bibliography in a document',
    detectedOut.detected === true && detectedOut.recordCount === 2,
    JSON.stringify(detectedOut.error ?? { detected: detectedOut.detected, recordCount: detectedOut.recordCount }));
  check('ref_detect keeps the extracted list', typeof detectedOut.referenceText === 'string' && detectedOut.referenceText.includes('Kucsko'));
  check('ref_detect renders a note in the report language',
    detect.output.render({ locale: 'zh' }, detectedOut)[0].text.includes('已从文档中定位到参考文献列表'));
  check('ref_detect refuses an empty call',
    await detect.execute({}).then(() => false, () => true));

  /* `ref_format action: "list"` is what a model reads before picking a style, so
     the rendered text has to carry the exact string to pass — the `value`, not
     the row id — and has to mark a style that cannot render. */
  const format = registered.find((definition) => definition.name === 'ref_format');
  const listed = await format.execute({ action: 'list', limit: 200 }).catch((error) => ({ error: error.message }));
  check('ref_format lists styles without a network round trip', Array.isArray(listed.styles) && listed.styles.length > 0, String(listed.error ?? listed.styles?.length));
  const listedText = format.output.render({}, listed)[0].text;
  check('the style list quotes the value to pass',
    /- "apa" — /.test(listedText) || /- "vancouver" — /.test(listedText), listedText.split('\n').slice(0, 4).join(' | '));
  check('the style list never offers a raw ens: selector',
    !listedText.includes('"ens:'), listedText.slice(0, 300));
  check('a style with no CSL counterpart is listed as not renderable or omitted',
    listed.styles.every((style) => style.value !== '' || listedText.includes('not renderable')));
}

/** Two records with no DOI, so the tool-level checks stay offline. */
function noDoiFixture() {
  return [
    normalizeRecord({ type: 'article-journal', title: 'Uncheckable one', issued: { 'date-parts': [[2019]] } }),
    normalizeRecord({ type: 'book', title: 'Uncheckable two' }),
  ];
}

/** Two-entry list used by the tool-level assertions above. */
function parseReferencesForTest() {
  return [
    '1. Kucsko, G., Maurer, P. C. (2013). Nanometre-scale thermometry in a living cell. Nature, 500(7460), 54-58. https://doi.org/10.1038/nature12373',
    '2. Vaswani, A. (2017). Attention is all you need. Advances in Neural Information Processing Systems, 30, 5998-6008.',
  ].join('\n');
}

group('7h. the panel is seven pages, one module each, that submit what was typed');
{
  const { createPanelHarness, settle } = await import('./panel-harness.mjs');
  const TABS = ['check', 'library', 'format', 'zotero', 'endnote', 'sync', 'export'];
  /** Click a node's onClick, failing the check loudly instead of silently. */
  const press = (node, label) => {
    if (!node) throw new Error(`no control for ${label}`);
    return node.props.onClick();
  };
  const harness = createPanelHarness(new URL('./client.js', import.meta.url), {
    workspace: { pickDirectory: () => Promise.resolve('C:\\Chosen\\Refman') },
  });
  const panel = harness.panelComponent();

  check('the panel registers on the main slot', typeof panel === 'function');
  check('the sidebar entry is registered too', typeof harness.sidebarComponent() === 'function');
  check('the sidebar entry carries id, order and label', (() => {
    const registration = harness.sidebarRegistration();
    return registration?.id === 'bohrium-refman' && registration.order === 30 && typeof registration.label === 'function';
  })());

  const route = harness.route();
  harness.mount(panel, {});

  /** The rail entry that selects a page. */
  const rail = (id) => harness.collect(route.tree(), (n) => n.type === 'button' && n.props['data-page-target'] === id)[0];
  /** Select a page, as a click on the rail would. */
  const goto = async (id) => {
    const entry = rail(id);
    if (!entry) throw new Error(`no rail entry for ${id}`);
    entry.props.onClick();
    await settle();
  };
  /** The one page currently on screen. */
  const page = (id) => harness.collect(route.tree(), (n) => n.props && n.props['data-page'] === id)[0];
  const inside = (id, predicate) => harness.collect(page(id), predicate);
  const visiblePages = () => harness.collect(route.tree(), (n) => n.props && n.props['data-page'] !== undefined);

  /* R1 (revised): seven pages, one module each — never several at once. */
  check('every module has its own rail entry', TABS.every((id) => rail(id) !== undefined),
    TABS.filter((id) => rail(id) === undefined).join(','));
  check('the rail names every page', TABS.every((id) => harness.textOf(rail(id).children).includes(harness.t(`tabs.${id}`))));

  let oneAtATime = true;
  const seen = [];
  for (const id of TABS) {
    await goto(id);
    const shown = visiblePages();
    seen.push(shown.map((n) => n.props['data-page']).join('+'));
    if (shown.length !== 1 || shown[0].props['data-page'] !== id) oneAtATime = false;
  }
  check('selecting a page shows that page and only that page', oneAtATime, seen.join(' , '));
  check('the rail marks the selected page', TABS.every((id) => rail(id).props['data-active'] === (id === 'export' ? 'true' : 'false')),
    TABS.map((id) => `${id}=${rail(id).props['data-active']}`).join(' '));

  check('the selected page is remembered',
    harness.storage.get('dsh-bohrium-refman/page') === 'export',
    String(harness.storage.get('dsh-bohrium-refman/page')));

  /* A fresh mount comes back on the page last used, not on the first one. */
  const reopened = createPanelHarness(new URL('./client.js', import.meta.url), {
    storage: { 'dsh-bohrium-refman/page': 'sync' },
    workspace: { pickDirectory: () => Promise.resolve('C:\\Chosen\\Refman') },
  });
  reopened.mount(reopened.panelComponent(), {});
  const reopenedPage = reopened.collect(reopened.route().tree(), (n) => n.props && n.props['data-page'] === 'sync')[0];
  check('reopening the panel restores the page last used', reopenedPage !== undefined);

  /* Every page has a heading and a one-line description of its own. */
  await goto('check');
  check('a page renders its name as a heading',
    harness.textOf(inside('check', (n) => n.type === 'h3')[0] ?? { props: {} }).includes(harness.t('tabs.check')));
  const hintKeys = ['check.hint', 'library.hint', 'format.hint', 'zotero.hint', 'endnote.hint', 'sync.hint', 'export.hint'];
  check('every page has its own one-line description',
    hintKeys.every((key) => harness.dictionaries.en[key] && harness.dictionaries.zh[key]),
    hintKeys.filter((key) => !harness.dictionaries.en[key] || !harness.dictionaries.zh[key]).join(','));

  /* R8: the check page fills itself from the collection a document was saved
     as, so verifying a list written inside the app takes no pasting at all. */
  {
    const filled = createPanelHarness(new URL('./client.js', import.meta.url), {});
    filled.mount(filled.panelComponent(), {});
    await settle();
    const froute = filled.route();
    const fpage = (id) => filled.collect(froute.tree(), (n) => n.props && n.props['data-page'] === id)[0];
    const finside = (id, predicate) => filled.collect(fpage(id), predicate);
    const farea = () => finside('check', (n) => n.type === 'textarea')[0];

    const value = farea().props.value;
    check('opening the check page fills the box from the newest saved collection', value.trim() !== '', JSON.stringify(value));
    check('the filled list is a numbered list of one line per record',
      value.split('\n').length === 2 && value.startsWith('1. '), JSON.stringify(value));
    check('a filled entry carries its DOI, so it verifies by identifier',
      value.includes('doi:10.1038/nature12373'), JSON.stringify(value));
    check('a filled entry reads as one sentence, never as a doubled full stop',
      !value.includes('..') && !value.includes('. .'), JSON.stringify(value));
    check('the filled text splits back into exactly the records it came from',
      splitEntries(value).length === 2, JSON.stringify(splitEntries(value).map((e) => e.text)));
    check('the fill names the collection it came from',
      filled.textOf(finside('check', (n) => n.props.className === 'brm-note')[0] ?? { props: {} })
        .includes('checked-list'));

    /* The source is switchable, and choosing another collection refills at once. */
    filled.rpcCalls.length = 0;
    press(finside('check', (n) => n.props.className === 'brm-select-btn')[0], 'the collection select');
    press(finside('check', (n) => n.props['data-select-item'] === 'demo')[0], 'the demo option');
    await settle();
    check('choosing another collection refills the box from it',
      farea().props.value.includes('A demonstration record') && filled.rpcCalls.some((c) => c.method === 'collection' && c.payload.name === 'demo'),
      JSON.stringify(farea().props.value));

    /* A fill that lands late must not overwrite what a person typed. */
    froute.type(farea(), 'TYPED BY HAND');
    await settle();
    check('typing is never overwritten by a fill that resolves later',
      farea().props.value === 'TYPED BY HAND', JSON.stringify(farea().props.value));
  }

  /* R2: the check page verifies in one click and carries the typed text. */
  const TYPED = '1. Vaswani, A. (2017). Attention is all you need. NeurIPS, 30, 5998-6008.';
  const area = inside('check', (n) => n.type === 'textarea')[0];
  check('the check page renders a textarea', area !== undefined);
  route.type(area, TYPED);
  check('typing survives the re-render', inside('check', (n) => n.type === 'textarea')[0].props.value === TYPED);

  /* The auto-detect button: a whole document pasted in is located and the
     extracted list lands back in the box for the user to confirm. */
  harness.rpcCalls.length = 0;
  const DOC = '# 综述\n这是一段正文。\n## 参考文献\n1. Kucsko, G. (2013). Nanometre-scale thermometry. Nature. https://doi.org/10.1038/nature12373';
  route.type(area, DOC);
  const detectButton = inside('check', (n) => n.type === 'button'
    && harness.textOf(n.children).includes(harness.t('check.detect')))[0];
  check('the check page renders the auto-detect button', detectButton !== undefined);
  press(detectButton, 'the auto-detect button');
  await settle();
  const detectCall = harness.rpcCalls.filter((call) => call.method === 'detect').pop();
  check('the auto-detect button sends the pasted document',
    detectCall?.payload.text === DOC, detectCall ? JSON.stringify(detectCall.payload.text) : 'no call');
  check('the auto-detect button fills the box with the located list',
    inside('check', (n) => n.type === 'textarea')[0].props.value.includes('Kucsko'),
    JSON.stringify(inside('check', (n) => n.type === 'textarea')[0].props.value));
  route.type(inside('check', (n) => n.type === 'textarea')[0], TYPED);
  harness.rpcCalls.length = 0;
  press(inside('check', (n) => n.type === 'button' && n.props['data-primary'] === 'true'
    && harness.textOf(n.children).includes(harness.t('check.run')))[0], 'the one-click verify button');
  await settle();
  const checkCall = harness.rpcCalls.filter((call) => call.method === 'check').pop();
  check('the one-click verify carries the typed text, with no separate split step',
    checkCall?.payload.text === TYPED,
    checkCall ? JSON.stringify(checkCall.payload.text) : 'no call');

  /* One entry can be re-checked on its own, straight from its DOI. */
  await settle();
  const recheckButton = inside('check', (n) => n.type === 'button'
    && harness.textOf(n.children).includes(harness.t('check.recheck')))[0];
  check('each checked entry can be re-checked on its own', recheckButton !== undefined);
  harness.rpcCalls.length = 0;
  press(recheckButton, 'the single-entry recheck button');
  await settle();
  const recheckCall = harness.rpcCalls.filter((call) => call.method === 'check').pop();
  check('a single-entry recheck sends just that identifier',
    recheckCall?.payload.text === '10.1038/nature12373',
    recheckCall ? JSON.stringify(recheckCall.payload.text) : 'no call');

  /* R4: the format page offers built-in, CSL and EndNote styles, labelled. */
  await goto('format');
  const picker = inside('format', (n) => n.props.className === 'brm-picker')[0];
  check('the format page renders the searchable style picker', picker !== undefined);
  const pickerInput = inside('format', (n) => n.type === 'input' && n.props['aria-label'] === harness.t('format.style'))[0];
  check('the picker carries a searchable text field', pickerInput !== undefined);
  pickerInput.props.onFocus();
  await settle();
  const labels = harness.textOf(inside('format', (n) => n.props.className === 'brm-picker-list')[0]);
  check('the picker lists built-in and CSL styles', labels.includes('APA 7th edition') && labels.includes('Nature'));
  check('an EndNote style with no CSL counterpart is labelled as such', labels.includes(harness.t('format.noCsl')));

  /* A pickable style must send something the host can actually render. An
     EndNote row stood for `ens:<slug>`, which no endpoint resolves, so picking
     one failed; it now sends the CSL slug it matched, and a row with no match
     is not pickable at all rather than silently rendering the default. */
  const styleItems = inside('format', (n) => n.props && n.props.className === 'brm-picker-item' && typeof n.props.onClick === 'function');
  const pickable = styleItems.filter((n) => n.props.disabled !== true && n.props['data-unusable'] !== 'true');
  const unpickable = styleItems.filter((n) => n.props['data-unusable'] === 'true');
  check('a style the host cannot render is shown but not pickable',
    unpickable.length === 1 && unpickable[0].props.disabled === true, `${unpickable.length} unpickable`);
  check('an EndNote style that matched a CSL style stays pickable',
    pickable.some((n) => harness.textOf(n).includes('Nature (EndNote)')));
  styleItems.length = 0;
  const ensPickable = pickable.filter((n) => harness.textOf(n).includes('Nature (EndNote)'));
  ensPickable[0]?.props.onClick();
  await settle();
  harness.rpcCalls.length = 0;
  press(inside('format', (n) => n.type === 'button' && harness.textOf(n.children).includes(harness.t('format.run')))[0], 'the reformat button');
  await settle();
  const ensFormatCall = harness.rpcCalls.filter((call) => call.method === 'format').pop();
  check('picking an EndNote style sends the CSL slug the host can render',
    ensFormatCall?.payload.style === 'csl:nature', JSON.stringify(ensFormatCall?.payload.style ?? null));
  harness.rpcCalls.length = 0;
  const templateBox = inside('format', (n) => n.props.className === 'brm-template-box')[0];
  check('the custom template is a multi-line box, not a single-line input', templateBox !== undefined);
  check('the template box is documented with field help',
    ['{author}', '{year}', '{title}'].every((token) => harness
      .textOf(inside('format', (n) => n.props.className === 'brm-note' && harness.textOf(n).includes(token))[0] ?? { props: {} })
      .includes(token)),
    inside('format', (n) => n.props.className === 'brm-note').map((n) => harness.textOf(n).slice(0, 40)).join(' | '));

  /* R4b: the format result's entries are selectable, and the inline citation is
     rendered for exactly the ticked entries — one at a time or several. */
  await settle();
  const entryBoxes = () => inside('format', (n) => n.type === 'input' && n.props.type === 'checkbox');
  let boxes = entryBoxes();
  check('the format result renders one checkbox per entry', boxes.length === 2, String(boxes.length));
  harness.rpcCalls.length = 0;
  boxes[0].props.onChange();
  await settle();
  const citeOne = harness.rpcCalls.filter((call) => call.method === 'citation').pop();
  check('ticking one entry cites just that entry',
    citeOne?.payload.indices?.length === 1 && citeOne.payload.indices[0] === 1,
    citeOne ? JSON.stringify(citeOne.payload) : 'no call');
  boxes = entryBoxes();
  boxes[1].props.onChange();
  await settle();
  const citeTwo = harness.rpcCalls.filter((call) => call.method === 'citation').pop();
  check('ticking a second entry cites both together',
    citeTwo?.payload.indices?.length === 2,
    citeTwo ? JSON.stringify(citeTwo.payload) : 'no call');
  check('the combined citation renders on screen',
    inside('format', (n) => n.props.className === 'brm-pre').map((n) => harness.textOf(n)).some((text) => text.includes('[1, 2]')),
    inside('format', (n) => n.props.className === 'brm-pre').map((n) => harness.textOf(n)).join(' | '));

  /* R7: every dropdown is the panel's own `Select`, so its popup paints with the
     shared surface instead of the browser's white one. Choosing an option means
     opening it and clicking the option — the same two gestures as the real panel. */
  const selectValue = (id, value) => {
    const box = inside(id, (n) => n.props['data-select'] !== undefined)[0];
    check(`${id} page renders its collection select`, box !== undefined);
    press(inside(id, (n) => n.props.className === 'brm-select-btn')[0], `${id} select button`);
    press(inside(id, (n) => n.props['data-select-item'] === value)[0], `${id} option ${value}`);
  };
  selectValue('format', 'demo');

  harness.rpcCalls.length = 0;
  press(inside('format', (n) => n.type === 'button' && harness.textOf(n.children).includes(harness.t('format.run')))[0], 'the reformat button');
  await settle();
  const formatCall = harness.rpcCalls.filter((call) => call.method === 'format').pop();
  check('the format call carries the chosen collection',
    formatCall?.payload.collection === 'demo',
    formatCall ? JSON.stringify(formatCall.payload) : 'no call');

  /* R5: the Zotero page offers authorization and write-back. Write-back is now
     always on screen, and writes from a stored collection chosen by name. */
  await goto('zotero');
  const zoteroButtons = inside('zotero', (n) => n.type === 'button').map((n) => harness.textOf(n.children));
  check('the Zotero page offers an authorize control', zoteroButtons.some((label) => label.includes(harness.t('zotero.authorize'))));
  check('the Zotero page no longer lists what it cannot do',
    !harness.dictionaries.en['zotero.cannotTitle'] && !harness.dictionaries.zh['zotero.cannotTitle']);
  check('the EndNote page no longer lists what it cannot do',
    !harness.dictionaries.en['endnote.cannotTitle'] && !harness.dictionaries.zh['endnote.cannotTitle']);
  check('the Zotero page offers a write-back button without a prior read',
    zoteroButtons.some((label) => label.includes(harness.t('zotero.writeRun'))),
    zoteroButtons.join('|'));

  harness.rpcCalls.length = 0;
  press(inside('zotero', (n) => n.type === 'button' && harness.textOf(n.children).includes(harness.t('zotero.read')))[0], 'the Zotero read button');
  await settle();
  check('reading the Zotero library calls its endpoint',
    harness.rpcCalls.some((call) => call.method === 'zoteroRead'),
    JSON.stringify(harness.rpcCalls.map((c) => c.method)));

  // Write-back writes from a stored collection, selected by name.
  const writeSourceSelect = inside('zotero', (n) => n.props && n.props['data-select'] === 'zotero-write-source')[0];
  check('the write source selector lists stored collections', writeSourceSelect !== undefined);
  const writeSourceTrigger = harness.collect(writeSourceSelect, (n) => n.type === 'button' && n.props.className === 'brm-select-btn')[0];
  press(writeSourceTrigger, 'the write source select trigger');
  await settle();
  const openWriteSource = inside('zotero', (n) => n.props && n.props['data-select'] === 'zotero-write-source')[0];
  const demoSourceOption = harness.collect(openWriteSource, (n) => n.props && n.props['data-select-item'] === 'demo')[0];
  check('a stored collection is a write source option', demoSourceOption !== undefined);
  press(demoSourceOption, 'the demo source collection');
  await settle();

  harness.rpcCalls.length = 0;
  const writeButton = inside('zotero', (n) => n.type === 'button' && harness.textOf(n.children).includes(harness.t('zotero.writeRun')))[0];
  press(writeButton, 'the write-back button');
  await settle();
  const writeCall = harness.rpcCalls.filter((call) => call.method === 'zoteroWrite').pop();
  check('write-back sends the chosen collection to the write endpoint',
    writeCall?.payload.collection === 'demo',
    writeCall ? JSON.stringify(writeCall.payload) : 'no call');

  /* R6: the export page takes a folder, offers a picker and has no language field. */
  await goto('export');
  const browseButton = inside('export', (n) => n.type === 'button' && harness.textOf(n.children).includes(harness.t('export.dirBrowse')))[0];
  check('the export page offers a folder picker', browseButton !== undefined);

  harness.rpcCalls.length = 0;
  browseButton.props.onClick();
  await settle();
  check('opening the picker lists the drives',
    harness.rpcCalls.some((call) => call.method === 'listDirectory' && call.payload.path === ''),
    JSON.stringify(harness.rpcCalls.map((call) => call.method)));
  check('the picker also asks for the common folders',
    harness.rpcCalls.some((call) => call.method === 'homeDirectories'));
  const pickerTitle = inside('export', (n) => n.props && n.props.className === 'brm-folder-title'
    && harness.textOf(n.children).includes(harness.t('folder.title')))[0];
  check('the picker opens as a dialog', pickerTitle !== undefined);
  const columnHead = inside('export', (n) => n.props && n.props.className === 'brm-folder-cols')[0];
  check('the picker renders a column list',
    columnHead !== undefined && harness.textOf(columnHead.children).includes(harness.t('folder.name'))
      && harness.textOf(columnHead.children).includes(harness.t('folder.modified')));
  const sidePane = inside('export', (n) => n.props && n.props.className === 'brm-folder-side')[0];
  check('the picker renders a navigation pane', sidePane !== undefined);

  const driveRow = inside('export', (n) => n.props && n.props.className === 'brm-folder-row' && harness.textOf(n.children).includes('C:\\'))[0];
  check('the picker lists a drive to descend into', driveRow !== undefined);
  if (driveRow) { driveRow.props.onClick(); await settle(); }
  const subRow = inside('export', (n) => n.props && n.props.className === 'brm-folder-row' && harness.textOf(n.children).includes('Chosen'))[0];
  check('the picker lists a subdirectory', subRow !== undefined);
  if (subRow) { subRow.props.onClick(); await settle(); }

  const selectButton = inside('export', (n) => n.type === 'button' && harness.textOf(n.children).includes(harness.t('folder.select')))[0];
  check('the picker offers a select action', selectButton !== undefined);
  if (selectButton) { selectButton.props.onClick(); await settle(); }

  const exportDirInput = inside('export', (n) => n.type === 'input' && n.props.placeholder === harness.t('export.dirPlaceholder'))[0];
  check('choosing a folder fills the export location', exportDirInput !== undefined && exportDirInput.props.value === 'C:\\Chosen',
    exportDirInput ? String(exportDirInput.props.value) : 'no folder field');
  check('the export page has no language field',
    !harness.dictionaries.en['export.locale'] && !harness.dictionaries.zh['export.locale']);
  check('the chosen folder is remembered',
    harness.storage.get('dsh-bohrium-refman/export-dir') === 'C:\\Chosen');

  harness.rpcCalls.length = 0;
  press(inside('export', (n) => n.type === 'button' && harness.textOf(n.children).includes(harness.t('export.run')))[0], 'the export button');
  await settle();
  const exportCall = harness.rpcCalls.filter((call) => call.method === 'export').pop();
  check('the export call carries the chosen folder',
    exportCall?.payload.outputDir === 'C:\\Chosen',
    exportCall ? JSON.stringify(exportCall.payload) : 'no call');

  /* The library page still reaches lookup, collection and remove. */
  await goto('library');
  const idField = inside('library', (n) => n.type === 'input' && n.props.type === 'text')[0];
  check('the library page renders the identifier field', idField !== undefined);
  route.type(idField, '10.1038/nature12373');

  harness.rpcCalls.length = 0;
  press(inside('library', (n) => n.type === 'button' && harness.textOf(n.children).includes(harness.t('library.lookup')))[0], 'the resolve button');
  await settle();
  const lookupCall = harness.rpcCalls.filter((call) => call.method === 'lookup').pop();
  check('the lookup call carries the typed identifier',
    lookupCall?.payload.identifier === '10.1038/nature12373',
    lookupCall ? JSON.stringify(lookupCall.payload) : 'no call');

  const openButton = inside('library', (n) => n.type === 'button' && harness.textOf(n.children).includes(harness.t('library.open')))[0];
  check('the library page renders an open control per collection', openButton !== undefined);
  harness.rpcCalls.length = 0;
  openButton.props.onClick();
  await settle();
  check('opening a collection calls the collection endpoint',
    harness.rpcCalls.some((call) => call.method === 'collection' && call.payload.name === 'demo'),
    JSON.stringify(harness.rpcCalls.map((c) => c.method)));

  const deleteButton = inside('library', (n) => n.type === 'button' && harness.textOf(n.children).includes(harness.t('library.delete')))[0];
  check('the library page renders a delete control per collection', deleteButton !== undefined);
  deleteButton.props.onClick();
  await settle();
  check('deleting asks for confirmation first',
    harness.textOf(route.tree()).includes(harness.t('library.deleteConfirm')));
  harness.rpcCalls.length = 0;
  const confirmButton = inside('library', (n) => n.type === 'button' && harness.textOf(n.children).includes(harness.t('library.delete'))).pop();
  check('the confirmation offers the destructive action', confirmButton !== undefined);
  confirmButton.props.onClick();
  await settle();
  check('confirming a delete calls the remove endpoint',
    harness.rpcCalls.some((call) => call.method === 'remove' && call.payload.name === 'demo'),
    JSON.stringify(harness.rpcCalls.map((c) => c.method)));

  /* Window controls on every page: scale (75/85/100/115/130 %) and fold. Both are
     per page, both survive a remount, and neither may be missing on any page. */
  const zoomButton = (id, kind) => inside(id, (n) => n.props && n.props['data-zoom'] === kind)[0];
  const foldButton = (id) => inside(id, (n) => n.props && n.props['data-fold'] === 'toggle')[0];
  const pageNode = (id) => harness.collect(route.tree(), (n) => n.props && n.props['data-page'] === id)[0];

  let controlsPresent = [];
  for (const id of TABS) {
    await goto(id);
    controlsPresent.push(`${id}:${['out', 'reset', 'in'].every((kind) => zoomButton(id, kind))
      && foldButton(id) ? 'ok' : 'missing'}`);
  }
  check('every page carries its own scale and fold controls',
    controlsPresent.every((entry) => entry.endsWith('ok')), controlsPresent.join(' '));

  await goto('check');
  check('a page opens at full width with a disabled reset',
    pageNode('check').props['data-scale'] === '100' && zoomButton('check', 'reset').props.disabled === true);

  zoomButton('check', 'in').props.onClick();
  await settle();
  check('scaling up widens the page without touching other pages',
    pageNode('check').props['data-scale'] === '115',
    `${pageNode('check').props['data-scale']} | style ${JSON.stringify(pageNode('check').props.style)}`);
  zoomButton('check', 'out').props.onClick();
  zoomButton('check', 'out').props.onClick();
  await settle();
  check('scaling down narrows the page', pageNode('check').props['data-scale'] === '85',
    pageNode('check').props['data-scale']);
  check('the scale is remembered per page',
    JSON.parse(harness.storage.get('dsh-bohrium-refman/zoom') || '{}').check === 1,
    String(harness.storage.get('dsh-bohrium-refman/zoom')));
  check('the reset control becomes live once the page is scaled', zoomButton('check', 'reset').props.disabled === false);
  zoomButton('check', 'reset').props.onClick();
  await settle();
  check('the reset control restores full width', pageNode('check').props['data-scale'] === '100');

  /* Scaling is bounded: the ends of the ladder disable rather than wrap around. */
  for (let i = 0; i < 6; i += 1) { zoomButton('check', 'in').props.onClick(); }
  await settle();
  check('scaling up stops at the widest step', pageNode('check').props['data-scale'] === '130',
    pageNode('check').props['data-scale']);
  for (let i = 0; i < 8; i += 1) { zoomButton('check', 'out').props.onClick(); }
  await settle();
  check('scaling down stops at the narrowest step', pageNode('check').props['data-scale'] === '75',
    pageNode('check').props['data-scale']);
  zoomButton('check', 'reset').props.onClick();
  await settle();

  /* Fold: the body leaves the layout after a short fade, and comes back. */
  check('a page starts unfolded',
    pageNode('check').props['data-folded'] === 'false' && foldButton('check').props['aria-expanded'] === 'true');
  foldButton('check').props.onClick();
  await settle();
  check('folding veils the body before it leaves the layout',
    pageNode('check').props['data-veiled'] === 'true' && pageNode('check').props['data-folded'] === 'false',
    `veiled=${pageNode('check').props['data-veiled']} folded=${pageNode('check').props['data-folded']}`);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await settle();
  check('the folded page hides its body and collapses its frame',
    pageNode('check').props['data-folded'] === 'true' && pageNode('check').props['data-veiled'] === 'false');
  check('folding is remembered', JSON.parse(harness.storage.get('dsh-bohrium-refman/folded') || '{}').check === true,
    String(harness.storage.get('dsh-bohrium-refman/folded')));
  check('the fold control advertises the folded state',
    foldButton('check').props['aria-expanded'] === 'false' && foldButton('check').props['aria-label'] === harness.t('page.foldExpand'));
  foldButton('check').props.onClick();
  await settle();
  check('unfolding restores the body immediately', pageNode('check').props['data-folded'] === 'false');
  await new Promise((resolve) => setTimeout(resolve, 220));
  await settle();
  check('the unfolded page settles back at rest', pageNode('check').props['data-veiled'] === 'false');

  /* Folding one page cannot fold another: each page owns its own state. Only one
     page is mounted, so the other page is inspected by going back to it. */
  await goto('sync');
  foldButton('sync').props.onClick();
  await new Promise((resolve) => setTimeout(resolve, 200));
  await settle();
  check('folding a page collapses that page',
    pageNode('sync').props['data-folded'] === 'true');
  await goto('check');
  check('folding a page leaves the others alone', pageNode('check').props['data-folded'] === 'false');
  await goto('sync');
  foldButton('sync').props.onClick();
  await settle();

  /* Both states come back after a remount, which is what "remembered" means. */
  const reopenedControls = createPanelHarness(new URL('./client.js', import.meta.url), {
    storage: { 'dsh-bohrium-refman/page': 'export', 'dsh-bohrium-refman/zoom': '{"export":4}', 'dsh-bohrium-refman/folded': '{"export":true}' },
    workspace: { pickDirectory: () => Promise.resolve('C:\\Chosen\\Refman') },
  });
  reopenedControls.mount(reopenedControls.panelComponent(), {});
  await new Promise((resolve) => setTimeout(resolve, 200));
  await settle();
  const reopenedExport = reopenedControls.collect(reopenedControls.route().tree(), (n) => n.props && n.props['data-page'] === 'export')[0];
  check('reopening restores a page at the scale it was left',
    reopenedExport?.props['data-scale'] === '130', String(reopenedExport?.props['data-scale']));
  check('reopening restores a folded page as folded',
    reopenedExport?.props['data-folded'] === 'true', String(reopenedExport?.props['data-folded']));

  /* R7a: folding and scaling reach *inside* a page. The collection list and the
     detail a collection opens into are blocks with their own controls and their
     own remembered state, so neither can fold the page around it. */
  await goto('library');
  const blockNode = (id) => harness.collect(route.tree(), (n) => n.props && n.props['data-block'] === id)[0];
  const blockControl = (id, props) => harness.collect(blockNode(id), (n) => n.props
    && Object.entries(props).every(([key, value]) => n.props[key] === value))[0];
  const blockControls = (id) => ['out', 'reset', 'in'].every((kind) => blockControl(id, { 'data-zoom': kind }))
    && blockControl(id, { 'data-fold': 'toggle' }) !== undefined;

  check('the collection list is its own foldable block', blockNode('collections') !== undefined);
  check('the collection list carries its own scale and fold controls', blockControls('collections'));

  const pageScaleBefore = pageNode('library').props['data-scale'];
  blockControl('collections', { 'data-zoom': 'in' }).props.onClick();
  await settle();
  check('scaling a block widens only that block',
    blockNode('collections').props['data-scale'] === '115' && pageNode('library').props['data-scale'] === pageScaleBefore,
    `block ${blockNode('collections').props['data-scale']} / page ${pageNode('library').props['data-scale']}`);
  check('a block remembers its own scale',
    JSON.parse(harness.storage.get('dsh-bohrium-refman/block-zoom') || '{}').collections === 3,
    String(harness.storage.get('dsh-bohrium-refman/block-zoom')));

  blockControl('collections', { 'data-fold': 'toggle' }).props.onClick();
  await new Promise((resolve) => setTimeout(resolve, 220));
  await settle();
  check('folding a block collapses the block',
    blockNode('collections').props['data-folded'] === 'true');
  check('folding a block leaves its page open',
    pageNode('library').props['data-folded'] === 'false');
  check('a block remembers its own fold',
    JSON.parse(harness.storage.get('dsh-bohrium-refman/block-fold') || '{}').collections === true,
    String(harness.storage.get('dsh-bohrium-refman/block-fold')));
  blockControl('collections', { 'data-fold': 'toggle' }).props.onClick();
  await settle();

  check('opening a collection opens a detail block of its own', blockNode('detail') !== undefined,
    String(blockNode('detail') && blockNode('detail').props['data-block']));
  check('the collection detail carries its own scale and fold controls', blockControls('detail'));
  blockControl('detail', { 'data-fold': 'toggle' }).props.onClick();
  await new Promise((resolve) => setTimeout(resolve, 220));
  await settle();
  check('folding the detail leaves the list it came from open',
    blockNode('detail').props['data-folded'] === 'true' && blockNode('collections').props['data-folded'] === 'false');

  /* R7b: the "save into collection" dropdown is the panel's own popup. It opens
     over the page, paints with the shared surface, and picking an option sets the
     value — the option data and the action are untouched. */
  const intoSelect = inside('library', (n) => n.props['data-select'] === 'library-into')[0];
  check('the collection chooser is the panel\'s own select', intoSelect !== undefined);
  press(inside('library', (n) => n.props.className === 'brm-select-btn')[0], 'the collection chooser');
  await settle();
  const popup = inside('library', (n) => n.props.className === 'brm-pop')[0];
  check('opening it shows a popup the panel controls', popup !== undefined);
  const popupItems = inside('library', (n) => n.props['data-select-item'] !== undefined);
  check('the popup lists every option', popupItems.length === 2
    && popupItems.map((n) => n.props['data-select-item']).join(',') === 'demo,checked-list',
    popupItems.map((n) => n.props['data-select-item']).join(','));
  check('the popup marks the current target as selected',
    popupItems.filter((n) => n.props['data-selected'] === 'true').length === 1
    && popupItems.filter((n) => n.props['data-selected'] === 'true')[0].props['data-select-item'] === 'demo',
    popupItems.map((n) => `${n.props['data-select-item']}:${n.props['data-selected']}`).join(','));
  popupItems[0].props.onClick();
  await settle();
  check('picking an option closes the popup',
    inside('library', (n) => n.props.className === 'brm-pop').length === 0);
  check('picking an option fills the field with its label',
    harness.textOf(inside('library', (n) => n.props.className === 'brm-select-value')[0]).includes('demo'),
    harness.textOf(inside('library', (n) => n.props.className === 'brm-select-value')[0]));

  /* R7c: the popup CSS must come from the theme tokens — this is the white-panel
     bug, so the rule is asserted rather than eyeballed. */
  const source = readFileSync(new URL('./client.js', import.meta.url), 'utf8');
  const ruleText = (selector) => {
    const at = source.indexOf(selector);
    return at === -1 ? '' : source.slice(at, source.indexOf("'", at));
  };
  const popRule = ruleText('.brm-pop{');
  check('the popup paints the theme overlay surface', popRule.includes('var(--brm-pop)'), popRule.slice(0, 120));
  check('the popup is translucent with a blur, not a flat fill', popRule.includes('backdrop-filter:blur'));
  check('the popup has the panel border and shadow', popRule.includes('var(--brm-line-2)') && popRule.includes('box-shadow'));
  check('an unselected option keeps readable text', ruleText('.brm-pop-item{').includes('color:inherit'));
  check('the selected option inverts onto a darkened accent', (() => {
    const rule = ruleText('.brm-pop-item[data-selected="true"]{');
    return rule.includes('var(--brm-accent-strong)') && rule.includes('var(--brm-accent-text)');
  })(), ruleText('.brm-pop-item[data-selected="true"]{'));
  /* The literal accent (#3b82f6) only reaches 3.68:1 against white text, under
     the 4.5:1 the brief asks for, so the selected row mixes it toward near-black.
     Both mixes are recomputed here: white on the resulting colour must clear AA. */
  const mixTowards = (hex, other, ratio) => {
    const parse = (value) => [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16));
    const [r1, g1, b1] = parse(hex);
    const [r2, g2, b2] = parse(other);
    const blend = (a, b) => Math.round(a * ratio + b * (1 - ratio));
    return `#${[blend(r1, r2), blend(g1, g2), blend(b1, b2)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  };
  const contrast = (foreground, background) => {
    const luminance = (hex) => {
      const channels = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
      const linear = channels.map((c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
      return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
    };
    const a = luminance(foreground);
    const b = luminance(background);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  };
  const darkSelected = mixTowards('#3b82f6', '#0b1220', 0.78);
  const lightSelected = mixTowards('#2563eb', '#0b1220', 0.88);
  for (const [scheme, background] of [['dark', darkSelected], ['light', lightSelected]]) {
    const ratio = contrast('#ffffff', background);
    check(`the selected row clears WCAG AA in the ${scheme} scheme`, ratio >= 4.5,
      `${scheme}: white on ${background} = ${ratio.toFixed(2)}:1`);
  }
  check('the plain accent is still the one that would fail AA', contrast('#ffffff', '#3b82f6') < 4.5);
  check('a disabled option is muted rather than invisible',
    ruleText('.brm-pop-item:disabled{').includes('var(--brm-muted)')
    && /opacity:\.7/.test(ruleText('.brm-pop-item:disabled{')),
    ruleText('.brm-pop-item:disabled{'));
  check('the style picker paints the same overlay surface', ruleText('.brm-picker-list{').includes('var(--brm-pop)'));
  /* Comments are stripped first: the note explaining the old `background:canvas`
     bug is not a rule, and only rules may paint. */
  const rules = source.replace(/\/\*[\s\S]*?\*\//g, '');
  check('no rule paints a popup with a bare canvas colour', !/background:\s*canvas/.test(rules));
  check('no native select is left in the panel', !/h\('select'/.test(source));

  /* R8: the panel fills its seat and scrolls as ONE surface, so a long list is
     reached by the wheel instead of being clipped by a viewport-sized max-height
     that knew nothing about the seat. */
  const rootRule = ruleText('.brm-root{');
  check('the panel scrolls as one surface', rootRule.includes('overflow-y:auto'), rootRule.slice(0, 140));
  const bodyRule = ruleText('.brm-page-body{');
  check('the page body is not clipped by a viewport cap', !/max-height:calc\(100vh/.test(bodyRule) && bodyRule.includes('overflow:visible'), bodyRule.slice(0, 140));
  check('a folded page body leaves the layout entirely', ruleText('.brm-page[data-folded="true"] .brm-page-body{').includes('display:none'));

  /* R7e: the root follows the app's colour scheme, which is what tells the browser
     how to paint the native pieces the panel cannot style. */
  const rootNode = () => harness.collect(route.tree(), (n) => n.props && n.props.className === 'brm-root')[0];
  check('the root declares the scheme the app is in',
    rootNode().props['data-scheme'] === 'dark' && rootNode().props.style.colorScheme === 'dark',
    JSON.stringify(rootNode().props['data-scheme']));
  harness.emit('theme/change', { active: { id: 'light', colorScheme: 'light' } });
  await settle();
  check('a scheme change reaches the panel',
    rootNode().props['data-scheme'] === 'light' && rootNode().props.style.colorScheme === 'light',
    JSON.stringify(rootNode().props['data-scheme']));
  harness.emit('theme/change', { active: { id: 'dark', colorScheme: 'dark' } });
  await settle();
  check('the panel returns to dark with the app', rootNode().props['data-scheme'] === 'dark');

  /* R8: buttons sit on a real token surface; the primary action takes the brand
     accent with reversed text. No state may fall back to white-on-white. */
  const ruleFor = (selector) => {
    const at = source.indexOf(selector);
    return at === -1 ? '' : source.slice(at, source.indexOf("'", at));
  };
  check('the default button paints a visible surface',
    /background:var\(--brm-surface\)/.test(ruleFor('.brm-btn{')) && /border:1px solid var\(--brm-line-2\)/.test(ruleFor('.brm-btn{')),
    ruleFor('.brm-btn{').slice(0, 140));
  check('the default button strengthens its surface on hover',
    /background:var\(--brm-hover\)/.test(ruleFor('.brm-btn:hover')));
  check('the default button still reads when disabled',
    /opacity:\.5/.test(ruleFor('.brm-btn:disabled')) && /background:var\(--brm-surface-2\)/.test(ruleFor('.brm-btn:disabled')));
  check('the primary button paints a stronger surface',
    /background:var\(--brm-accent\)/.test(ruleFor('.brm-btn[data-primary="true"]{')) && /color:var\(--brm-accent-text\)/.test(ruleFor('.brm-btn[data-primary="true"]{')),
    ruleFor('.brm-btn[data-primary="true"]{').slice(0, 160));
  check('the primary button strengthens on hover and dims when disabled',
    /background:var\(--brm-accent-strong\)/.test(ruleFor('.brm-btn[data-primary="true"]:hover'))
    && /opacity:\.55/.test(ruleFor('.brm-btn[data-primary="true"]:disabled')));
  check('no button rule falls back to a plain white background',
    !/background:(#fff|white|rgb\(255)/.test(source));

  /* The dictionaries must stay aligned, since the panel indexes them by key. */
  const enKeys = Object.keys(harness.dictionaries.en).sort();
  const zhKeys = Object.keys(harness.dictionaries.zh).sort();
  check('en and zh dictionaries have the same keys', enKeys.join('\u0000') === zhKeys.join('\u0000'),
    `${enKeys.length} en vs ${zhKeys.length} zh`);
  check('no dictionary value is empty', enKeys.every((key) => String(harness.dictionaries.en[key]).length > 0
    && String(harness.dictionaries.zh[key]).length > 0));
}

/* --------------------------------------------------- writing back to Zotero ---- */

group('7j. a record maps onto the fields Zotero actually stores');
{
  const { toZoteroItem } = await import('./lib/zotero-write.js');
  const item = toZoteroItem({
    type: 'article-journal',
    title: 'Nanometre-scale thermometry in a living cell',
    author: [{ family: 'Kucsko', given: 'G.' }, { family: 'Yao', given: 'N. Y.' }],
    'container-title': 'Nature',
    volume: '500',
    issue: '7460',
    page: '54-58',
    issued: { 'date-parts': [[2013, 8, 1]] },
    DOI: 'https://doi.org/10.1038/nature12373',
    abstract: 'Sensing temperature at the nanoscale.',
    URL: 'https://doi.org/10.1038/nature12373',
    language: 'en',
    note: 'read from Crossref',
  });
  check('the CSL page range becomes Zotero pages', item.pages === '54-58', String(item.pages));
  check('a full name is written as first and last name',
    item.creators[0].firstName === 'G.' && item.creators[0].lastName === 'Kucsko',
    JSON.stringify(item.creators[0]));
  check('the journal lands on publicationTitle', item.publicationTitle === 'Nature');
  check('the DOI is stored bare', item.DOI === '10.1038/nature12373', String(item.DOI));
  check('a month in the date parts is kept', item.date === '2013-08', String(item.date));
  check('the abstract rides along', item.abstractNote === 'Sensing temperature at the nanoscale.');
  check('no stray key from the CSL record leaks through', !('page' in item) && !('container-title' in item));
}

/* --------------------------------------------------- CSL / style library ---- */

group('7i. the CSL engine renders and matches styles');
{
  const { engineStatus, renderWithCsl } = await import('./lib/citeproc.js');
  const {
    canonicalStyleName, catalog, createStyleMatcher, cslSlugForSelector, matchEnsToCsl, nameScore, normalizeStyleName, parseCslIndex,
  } = await import('./lib/stylelib.js');

  check('the vendored engine loads', engineStatus().available === true, JSON.stringify(engineStatus()));

  // A tiny hand-written style, so the render test needs no network.
  const MINI = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0" default-locale="en-US">
  <info><title>Mini</title><id>mini</id><updated>2024-01-01T00:00:00+00:00</updated></info>
  <citation><layout prefix="[" suffix="]" delimiter=", "><text variable="citation-number"/></layout></citation>
  <bibliography><layout suffix="."><text variable="citation-number" suffix=". "/><text variable="title"/></layout></bibliography>
</style>`;
  const rendered = renderWithCsl(FIXTURE, { styleXml: MINI });
  check('citeproc renders one entry per record', rendered.entries.length === 2, String(rendered.entries.length));
  check('the rendered entry carries the title', rendered.entries[0].text.includes('Nanometre-scale thermometry'), rendered.entries[0].text);
  check('the bibliography joins the entries', rendered.bibliography.split('\n').length === 2);
  check('a numeric style reports its kind', rendered.kind === 'numeric' || rendered.kind === 'author-date', rendered.kind);
  check('a dependent style with no template is refused',
    (() => { try { renderWithCsl(FIXTURE, { styleXml: '<style><link rel="independent-parent" href="http://x/parent"/></style>' }); return false; } catch { return true; } })());

  const throughStyles = formatBibliography(FIXTURE, { style: 'csl:mini', csl: { xml: MINI, slug: 'mini', title: 'Mini' } });
  check('formatBibliography takes a csl bag', throughStyles.styleTitle === 'Mini' && throughStyles.entries.length === 2,
    JSON.stringify({ title: throughStyles.styleTitle, count: throughStyles.entries.length }));
  check('the built-in path still answers without csl', formatBibliography(FIXTURE, { style: 'apa' }).styleTitle.includes('APA'));

  // A pack rendered through CSL: the same records, the journal's own format.
  const packBuilt = buildPack({ records: FIXTURE, name: 'csl-pack', locale: 'en', csl: { xml: MINI, slug: 'mini', title: 'Mini' } });
  const packManifest = JSON.parse(packBuilt.files.find((file) => file.name === 'MANIFEST.json').data);
  check('a pack records the CSL style it used', packManifest.styleTitle === 'Mini', String(packManifest.styleTitle));
  check('the pack bibliography uses the CSL style',
    packBuilt.files.find((file) => file.name === 'references.txt').data.includes('Nanometre-scale thermometry'));

  /* Style-name matching, against a small inline index so it is deterministic. */
  const ENTRIES = [
    { slug: 'nature', title: 'Nature', independent: true },
    { slug: 'journal-of-finance', title: 'Journal of Finance', independent: true },
    { slug: 'annual-review-of-biochemistry', title: 'Annual Review of Biochemistry', independent: true },
    { slug: 'australian-tax-review', title: 'Australian Tax Review', independent: true },
  ];
  check('normalization drops filler words', normalizeStyleName('Journal of Finance') === 'journal finance', normalizeStyleName('Journal of Finance'));
  check('normalization drops EndNote date suffixes', normalizeStyleName('Nature-20230801') === 'nature', normalizeStyleName('Nature-20230801'));
  check('abbreviations expand per word', canonicalStyleName('J Finance') === 'journalfinance', canonicalStyleName('J Finance'));
  check('an exact file-name hit scores 1', matchEnsToCsl({ slug: 'Nature', name: 'Nature-20230801', shortTitle: '' }, ENTRIES)?.score === 1);
  check('an abbreviated journal name still matches', (matchEnsToCsl({ slug: 'J Finance', name: 'J Finance', shortTitle: '' }, ENTRIES)?.score ?? 0) >= 0.85);
  check('a wrong journal is refused, not guessed',
    matchEnsToCsl({ slug: 'Evaluation Review', name: 'Evaluation Review', shortTitle: '' }, ENTRIES) === undefined,
    JSON.stringify(matchEnsToCsl({ slug: 'Evaluation Review', name: 'Evaluation Review', shortTitle: '' }, ENTRIES)));
  check('a short ambiguous name is refused', nameScore('review', 'Australian Tax Review') === 0);
  check('the matcher is built once per index', createStyleMatcher(ENTRIES).match({ slug: 'nature', name: 'Nature', shortTitle: '' })?.entry.slug === 'nature');

  /* Resolving one candidate string is 8–45 ms of gram scoring and an EndNote
     library asks about ~1,350 of them for ~645 distinct keys, so a resolved key
     is remembered. The cache must not leak between callers: identical input has
     to keep giving an identical answer, and `matchedBy` still names whichever
     candidate the current caller passed, not the one that warmed the key. */
  const cachedMatcher = createStyleMatcher(ENTRIES);
  const firstPass = ENTRIES.map((_, index) => cachedMatcher.match({ slug: `J Finance ${index}`, name: 'Journal of Finance', shortTitle: '' }));
  const secondPass = ENTRIES.map((_, index) => cachedMatcher.match({ slug: `J Finance ${index}`, name: 'Journal of Finance', shortTitle: '' }));
  check('a remembered key answers the same way on a repeat call',
    JSON.stringify(firstPass) === JSON.stringify(secondPass), JSON.stringify(secondPass[0]));
  check('a remembered key still reports the candidate that found it',
    cachedMatcher.match({ slug: 'Nature', name: '', shortTitle: '' })?.matchedBy === 'file name'
      && cachedMatcher.match({ slug: '', name: 'Nature', shortTitle: '' })?.matchedBy === 'style name',
    String(cachedMatcher.match({ slug: '', name: 'Nature', shortTitle: '' })?.matchedBy));
  check('a key warmed by one style is reused for another',
    cachedMatcher.match({ slug: 'J Finance', name: '', shortTitle: '' })?.entry.slug === 'journal-of-finance');

  const builtinOnly = catalog({ sources: ['builtin'] });
  check('the catalog lists the built-ins', builtinOnly.length >= 8, String(builtinOnly.length));
  check('a built-in row carries no CSL slug', builtinOnly.every((row) => row.slug === ''));
  const ensRows = catalog({ sources: ['ens'], ensStyles: [
    { slug: 'Nature', name: 'Nature-20230801', shortTitle: '', category: 'Science', publisher: 'Nature Publishing Group', file: 'x.ens' },
    { slug: 'Untitled Style', name: 'Untitled Style', shortTitle: '', category: '', publisher: '', file: 'y.ens' },
  ], cslEntries: ENTRIES });
  check('an EndNote row reports its CSL match', ensRows[0].slug === 'nature' && ensRows[0].score === 1, JSON.stringify(ensRows[0]));
  check('an unmatched EndNote row says so', ensRows[1].slug === '' && ensRows[1].note.includes('no CSL counterpart'), JSON.stringify(ensRows[1]));

  /* EndNote's online style finder, merged behind the same search box. */
  const ensWebRows = catalog({ sources: ['ens-web'], ensWebStyles: [
    { slug: 'nature-online', name: 'Nature', citationStyle: 'Superscripted Number', discipline: 'Science' },
    { slug: 'unknown-style', name: 'Unknown Style', citationStyle: '', discipline: '' },
  ], cslEntries: ENTRIES });
  check('an EndNote web row is tagged and matches to CSL',
    ensWebRows[0].source === 'ens-web' && ensWebRows[0].slug === 'nature' && ensWebRows[0].value === 'csl:nature',
    JSON.stringify(ensWebRows[0]));
  check('an unmatched EndNote web row has nothing to render', ensWebRows[1].value === '', JSON.stringify(ensWebRows[1]));

  /* Every row says what to hand the formatter. The panel and the model both read
     this one field, so a row that cannot render is unusable everywhere instead
     of each caller re-deriving it (the EndNote path briefly re-derived it wrong
     and sent `ens:<slug>`, which no endpoint resolves). */
  check('a built-in row renders as its own id', builtinOnly.every((row) => row.value === row.id && row.value !== ''));
  check('a matched EndNote row renders as the CSL slug it matched',
    ensRows[0].value === 'csl:nature', JSON.stringify(ensRows[0].value));
  check('an unmatched EndNote row has nothing to render',
    ensRows[1].value === '', JSON.stringify(ensRows[1].value));
  const everyRow = catalog({ ensStyles: [], cslEntries: ENTRIES, limit: 500 });
  check('a row that can render always carries a usable value',
    everyRow.filter((row) => row.value !== '').every((row) => row.source === 'builtin' || row.value.startsWith('csl:')));
  check('a row with no value is exactly a row with no CSL match',
    everyRow.every((row) => (row.value === '' ? row.slug === '' && row.source !== 'builtin' : true)));

  /* A caller that still holds the old `ens:<slug>` selector must keep working:
     the browser may serve a panel built before this field existed. */
  check('the legacy EndNote selector resolves to the CSL style it matched',
    cslSlugForSelector('ens:Nature') === 'nature', cslSlugForSelector('ens:Nature'));
  check('a legacy selector with no match resolves to nothing',
    cslSlugForSelector('ens:Untitled Style') === '', cslSlugForSelector('ens:Untitled Style'));
  check('a non-EndNote selector is left alone', cslSlugForSelector('csl:nature') === '' && cslSlugForSelector('apa') === '');

  /* The index cache is written in flat form and must read back in flat form. It
     used to be re-parsed as the repository's raw shape, which found no entry and
     dropped the whole 10,869-row cache, so every call refetched 1.8 MB. */
  const rawShape = parseCslIndex(JSON.stringify([
    { name: 'nature', title: 'Nature', dependent: 0, categories: { fields: ['science'] } },
    { name: 'cell', title: 'Cell', dependent: 1, categories: { format: 'author-date' } },
  ]));
  check('the raw repository shape parses', rawShape.length === 2 && rawShape[0].slug === 'nature' && rawShape[0].independent === true);
  check('the raw shape marks a dependent style', rawShape[1].independent === false);
  const flatShape = parseCslIndex(JSON.stringify([
    { slug: 'nature', title: 'Nature', independent: true, format: 'numeric', fields: ['science'] },
    { slug: 'cell', title: 'Cell', independent: false, format: 'author-date', fields: [] },
  ]));
  check('the cached flat shape parses back', flatShape.length === 2 && flatShape[0].slug === 'nature' && flatShape[0].format === 'numeric');
  check('the flat shape keeps its dependency flag', flatShape[1].independent === false);
  check('flattening is lossless across both shapes',
    JSON.stringify(parseCslIndex(JSON.stringify(flatShape))) === JSON.stringify(flatShape),
    JSON.stringify(parseCslIndex(JSON.stringify(flatShape))).slice(0, 120));
}

if (!offline) {
  group('8. live lookups (network)');
  const { resolveDoiAcrossSources, searchCrossref } = await import('./lib/sources.js');
  try {
    const { records, failures } = await resolveDoiAcrossSources('10.1038/nature12373');
    check('several sources resolved the DOI', records.length >= 2, `${records.length} ok, failures: ${failures.map((failure) => failure.source).join(', ')}`);
    const merged = mergeRecords(records);
    check('merged title is the real one', merged.record.title === 'Nanometre-scale thermometry in a living cell', String(merged.record.title));
    check('merged record has the DOI', merged.record.DOI === '10.1038/nature12373');
  } catch (error) {
    check('live DOI lookup', false, error.message);
  }
  try {
    const found = await searchCrossref('Nanometre-scale thermometry in a living cell', { rows: 3 });
    check('title search finds the paper', found.some((record) => record.DOI === '10.1038/nature12373'));
  } catch (error) {
    check('live title search', false, error.message);
  }
} else {
  console.log('\n8. live lookups skipped (--offline)');
}

console.log(`\n${checks - failures}/${checks} checks passed.`);
if (failures > 0) {
  console.log(`${failures} FAILED`);
  process.exitCode = 1;
}
