/**
 * Metadata-only reference packs.
 *
 * The pack is the deliverable: one folder (optionally zipped) that Zotero and
 * EndNote each open directly. It carries structured metadata only — the four
 * interchange files both applications import, the lossless CSL-JSON master,
 * a CSV for eyeballing, a rendered bibliography, a manifest and a README that
 * tells the reader exactly which file to open. No PDFs, by design: full text
 * is re-fetched from the DOI rather than duplicated inside the pack.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  toBibtex, toCslJson, toCsv, toEndnoteXml, toFormattedText, toRis,
} from './formats.js';
import { hasContent, normalizeRecord, yearOf } from './model.js';
import { formatBibliography, listStyles } from './styles.js';
import { createZip } from './zip.js';

/** Pack format version, bumped when the folder layout changes. */
export const PACK_VERSION = '1.1';

/**
 * Build every file of a pack in memory.
 *
 * Names are fixed rather than derived from the collection so the README can
 * point at exact file names, and so re-importing a newer pack over an older
 * one lands on the same paths.
 * @param {{
 *   records: object[],
 *   name?: string,
 *   style?: string,
 *   template?: string,
 *   locale?: 'en' | 'zh',
 *   csl?: { xml: string, title?: string, slug?: string, locale?: string, lang?: string },
 * }} input
 * @returns {{ name: string, style: string, styleTitle: string, records: object[], files: Array<{ name: string, data: string }>, stats: object }}
 */
export function buildPack(input) {
  // Placeholder rows dropped here, at the one place every pack is built, so a
  // blank entry cannot reach a deliverable regardless of where the records came
  // from — a library read filters them too, but `records` passed inline do not.
  const records = (Array.isArray(input?.records) ? input.records : [])
    .map((record) => normalizeRecord(record))
    .filter((record) => hasContent(record));
  const name = String(input?.name ?? 'references').trim() || 'references';
  const locale = input?.locale === 'zh' ? 'zh' : 'en';
  const style = input?.style === undefined ? undefined : String(input.style);
  // `csl` is resolved by the caller (it may need the network), so this module
  // stays offline and synchronous apart from writing files.
  const bibliography = formatBibliography(records, { style, template: input?.template, csl: input?.csl });
  const entries = bibliography.entries;
  const generatedAt = new Date().toISOString();

  const files = [
    { name: 'refs.csl.json', data: toCslJson(records) },
    { name: 'refs.ris', data: toRis(records) },
    { name: 'refs.bib', data: toBibtex(records) },
    { name: 'refs.endnote.xml', data: toEndnoteXml(records) },
    // A UTF-8 BOM, so Excel on Windows detects the encoding instead of reading
    // the Chinese (or accented) headers as mojibake in the local code page.
    { name: 'refs.csv', data: `\uFEFF${toCsv(records, { locale })}` },
    { name: 'references.txt', data: toFormattedText(records, { entries, locale }) },
  ];

  const stats = summarize(records, bibliography);
  const readmeText = readme({ name, locale, bibliography, records, stats, generatedAt, verification: input?.verification });
  // The manifest lists every file in the pack, itself included, so a reader can
  // verify a folder is complete without knowing what should have been there.
  const manifest = {
    packVersion: PACK_VERSION,
    name,
    generatedAt,
    style: bibliography.style,
    styleTitle: bibliography.styleTitle,
    locale,
    recordCount: records.length,
    containsPdf: false,
    verification: verificationRecord(input?.verification, records.length),
    files: [
      ...files.map((file) => ({ name: file.name, bytes: Buffer.byteLength(file.data) })),
      { name: 'MANIFEST.json', bytes: 0 },
      { name: 'README.md', bytes: Buffer.byteLength(readmeText) },
    ],
    stats,
    notes: [
      'Metadata only: this pack intentionally excludes PDFs and other attachments.',
      'Fetch full text from the DOI or URL of any record when it is needed.',
    ],
  };
  // The manifest lists every file including itself, so its own byte count is
  // self-referential: stringify until the quoted size stops moving.
  const manifestIndex = manifest.files.length - 2;
  let manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  for (let round = 0; round < 4; round += 1) {
    manifest.files[manifestIndex].bytes = Buffer.byteLength(manifestText);
    const next = `${JSON.stringify(manifest, null, 2)}\n`;
    if (next === manifestText) break;
    manifestText = next;
  }
  files.push({ name: 'MANIFEST.json', data: manifestText });
  files.push({ name: 'README.md', data: readmeText });

  return {
    name,
    style: bibliography.style,
    styleTitle: bibliography.styleTitle,
    records,
    files,
    stats,
  };
}

/**
 * What the manifest records about verification. A pack that was checked says so
 * with counts, so a reader can tell "verified" from "never checked" without
 * asking the person who exported it.
 */
function verificationRecord(verification, recordCount) {
  if (verification === undefined || verification === null) {
    return { verified: false, note: 'Not checked against the authoritative sources.' };
  }
  const withDoi = Number.isFinite(verification.checked) ? verification.checked : undefined;
  return {
    verified: verification.verified === true,
    checked: verification.verifiedCount ?? withDoi ?? undefined,
    unresolved: verification.unresolved ?? undefined,
    withoutDoi: verification.unverifiable ?? undefined,
    corrections: Array.isArray(verification.corrections)
      ? verification.corrections.map((correction) => ({ DOI: correction.DOI, fields: correction.fields }))
      : [],
    note: verification.note
      ?? `${verification.verifiedCount ?? 0} of ${recordCount} records re-resolved from Crossref, OpenAlex, doi.org and PubMed.`,
  };
}

/** Coverage numbers the report and manifest both quote. */
function summarize(records, bibliography) {
  const count = (field) => records.filter((record) => {
    const value = record[field];
    return Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null && String(value).trim() !== '';
  }).length;
  const years = records.map((record) => yearOf(record)).filter((year) => year !== undefined);
  const fields = ['title', 'author', 'container-title', 'volume', 'issue', 'page', 'DOI', 'abstract'];
  return {
    total: records.length,
    withDoi: count('DOI'),
    withAbstract: count('abstract'),
    withAuthors: count('author'),
    withContainerTitle: count('container-title'),
    withPages: count('page'),
    yearRange: years.length === 0 ? null : [Math.min(...years), Math.max(...years)],
    fieldCoverage: Object.fromEntries(fields.map((field) => [field, count(field)])),
    renderedEntries: bibliography.entries.length,
  };
}

/**
 * The verification banner for the README, so a reader can tell a checked pack
 * from an unchecked one at a glance.
 */
function verificationLines(verification, locale, recordCount) {
  const zh = locale === 'zh';
  if (verification === undefined || verification === null) {
    return [zh ? '元数据校验：**未校验**（按集合原始元数据导出）' : 'Metadata check: **not verified** (exported as stored)'];
  }
  const checked = verification.verifiedCount ?? 0;
  const unresolved = verification.unresolved ?? 0;
  const withoutDoi = verification.unverifiable ?? 0;
  const parts = [zh
    ? `元数据校验：**已校验** ${checked}/${recordCount} 条（Crossref、OpenAlex、doi.org、PubMed 多源比对并已更正）`
    : `Metadata check: **verified** ${checked}/${recordCount} records (cross-checked against Crossref, OpenAlex, doi.org and PubMed, corrected where they disagreed)`];
  if (unresolved > 0) {
    parts.push(zh
      ? `其中 ${unresolved} 条 DOI 无法解析，已按原样保留`
      : `${unresolved} DOI${unresolved === 1 ? '' : 's'} resolved nowhere and were kept as imported`);
  }
  if (withoutDoi > 0) {
    parts.push(zh
      ? `${withoutDoi} 条没有 DOI，无法校验`
      : `${withoutDoi} record${withoutDoi === 1 ? '' : 's'} had no DOI and could not be checked`);
  }
  return parts;
}

/** README text, written for a researcher who just unzipped the pack. */
function readme({ name, locale, bibliography, stats, generatedAt, verification }) {
  const zh = locale === 'zh';
  const styles = listStyles().map((style) => `\`${style.id}\``).join('、');
  const lines = zh
    ? [
      `# ${name} —— 参考文献包（仅元数据）`,
      '',
      `生成时间：${generatedAt}`,
      `文献数量：${stats.total} 条`,
      `引用样式：${bibliography.styleTitle}（\`${bibliography.style}\`）`,
      ...verificationLines(verification, 'zh', stats.total),
      '',
      '## 怎么打开',
      '',
      '- **Zotero**：`文件 → 导入…`，选择 `refs.ris`（或 `refs.bib`、`refs.endnote.xml`），导入到目标分类下。',
      '- **EndNote**：`File → Import → File…`，Import Option 选 `Reference Manager (RIS)` 并指向 `refs.ris`；或选 `EndNote Import` 指向 `refs.endnote.xml`。',
      '- 需要无损数据时用 `refs.csl.json`（Zotero 可通过 CSL-JSON 导入，字段最完整）。',
      '- 用 Excel 或表格软件查看 `refs.csv`。',
      '',
      '## 文件说明',
      '',
      '| 文件 | 内容 |',
      '| --- | --- |',
      '| `refs.csl.json` | 主数据，CSL-JSON，字段最全，最不容易丢信息 |',
      '| `refs.ris` | RIS，Zotero 与 EndNote 都能直接导入 |',
      '| `refs.bib` | BibTeX，LaTeX 与 Overleaf 使用 |',
      '| `refs.endnote.xml` | EndNote XML，EndNote 原生格式 |',
      '| `refs.csv` | 表格视图，方便人工核对 |',
      '| `references.txt` | 已按目标样式排好的参考文献表 |',
      '| `MANIFEST.json` | 本包的自描述：条数、样式、字段覆盖统计 |',
      '',
      '## 关于 PDF',
      '',
      '本包**只包含结构化元数据，不含 PDF 原文**：体积小、不会与两端本地库里的附件重复，也更适合在对话里传输。需要全文时按记录里的 DOI 或 URL 获取即可。',
      '',
      `## 换样式`,
      '',
      `重新导出即可切换引用样式，当前内置：${styles}；也可以用 \`template\` 按自定义模板渲染。`,
      '',
    ]
    : [
      `# ${name} — reference pack (metadata only)`,
      '',
      `Generated: ${generatedAt}`,
      `Records: ${stats.total}`,
      `Citation style: ${bibliography.styleTitle} (\`${bibliography.style}\`)`,
      ...verificationLines(verification, 'en', stats.total),
      '',
      '## How to open it',
      '',
      '- **Zotero**: File → Import…, choose `refs.ris` (or `refs.bib`, `refs.endnote.xml`), and import into the target collection.',
      '- **EndNote**: File → Import → File…, set Import Option to `Reference Manager (RIS)` and pick `refs.ris`; or choose `EndNote Import` and pick `refs.endnote.xml`.',
      '- For the lossless master copy use `refs.csl.json` (CSL-JSON), which holds every field this pack knows.',
      '- Open `refs.csv` in a spreadsheet to review the set by eye.',
      '',
      '## Files',
      '',
      '| File | Contents |',
      '| --- | --- |',
      '| `refs.csl.json` | Master data, CSL-JSON, the most complete form |',
      '| `refs.ris` | RIS, directly importable by Zotero and EndNote |',
      '| `refs.bib` | BibTeX, for LaTeX and Overleaf |',
      '| `refs.endnote.xml` | EndNote XML, EndNote’s native exchange format |',
      '| `refs.csv` | Spreadsheet view for manual review |',
      '| `references.txt` | The bibliography already rendered in the target style |',
      '| `MANIFEST.json` | Self-description: counts, style, field coverage |',
      '',
      '## About PDFs',
      '',
      'This pack contains structured metadata only, no PDFs: it stays small, does not duplicate attachments already managed by either application, and travels well in a conversation. Fetch full text from each record’s DOI or URL when needed.',
      '',
      '## Changing style',
      '',
      `Re-export to re-render the bibliography. Built-in styles: ${styles}. A custom \`template\` is also supported.`,
      '',
    ];
  return `${lines.join('\n')}\n`;
}

/**
 * Write a pack to disk, and optionally as a ZIP beside it.
 * @param {{ records: object[], name?: string, style?: string, template?: string, locale?: 'en' | 'zh', csl?: object, outputDir: string, zip?: boolean }} input
 * @returns {Promise<{ dir: string, zipPath?: string, files: Array<{ name: string, bytes: number }>, stats: object, style: string, styleTitle: string, recordCount: number }>}
 */
export async function writePack(input) {
  const { outputDir, zip = true } = input;
  if (typeof outputDir !== 'string' || outputDir.trim() === '') {
    throw new Error('writePack needs an outputDir.');
  }
  const built = buildPack(input);
  const directory = path.resolve(outputDir);
  await mkdir(directory, { recursive: true });
  const written = [];
  for (const file of built.files) {
    await writeFile(path.join(directory, file.name), file.data, 'utf8');
    written.push({ name: file.name, bytes: Buffer.byteLength(file.data) });
  }
  let zipPath;
  if (zip) {
    const archive = createZip(built.files.map((file) => ({ name: file.name, data: file.data })));
    zipPath = path.join(directory, `${sanitize(built.name)}-refman.zip`);
    await writeFile(zipPath, archive);
    written.push({ name: path.basename(zipPath), bytes: archive.length });
  }
  return {
    dir: directory,
    zipPath,
    files: written,
    stats: built.stats,
    style: built.style,
    styleTitle: built.styleTitle,
    recordCount: built.records.length,
  };
}

/** File-name-safe pack name. */
function sanitize(name) {
  const cleaned = String(name ?? '').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-').replace(/^[.-]+|[.-]+$/g, '');
  return cleaned === '' ? 'references' : cleaned.slice(0, 60);
}
