/**
 * Browser half of the `dsh-bohrium-refman` bundle.
 *
 * Adds two things and nothing else: a sidebar entry (`sidebar.panellist`) and the
 * central panel it opens (`main`, keyed by the same id). The panel is a thin view
 * over the host's `/bohrium-refman` RPC channel, which is itself a thin view over
 * the same `lib/` core the six agent tools call — so the panel and the tools can
 * never drift apart.
 *
 * Scope is stated on screen, not implied. Both local applications are read-only
 * here, and the EndNote branch says so where the user can see it: EndNote exposes
 * no local API at all, Zotero exposes a read API only, and neither library is ever
 * written back to. Where a capability does not exist, the module says so instead
 * of offering a button that would fail.
 *
 * Loaded through the Harness module table; React comes from the browser's shared
 * module table rather than a second copy.
 */

window.__ModuleLoader__.load({
  id: 'dsh-bohrium-refman',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useRef, useState } = React;

    /** Locale namespace and RPC channel; both are this plugin's own. */
    const NS = 'bohrium-refman';
    const CHANNEL = '/bohrium-refman';

    /** Toast notifier, wired to the `scix` service when present. */
    let notify = function () {};

    const DICTS = {
      en: {
        'nav.label': 'References',
        'panel.title': 'Reference manager',
        'panel.subtitle': 'Authoritative-source metadata, one-click citation styles, and metadata-only packs for Zotero and EndNote.',
        'common.refresh': 'Refresh',
        'common.loading': 'Working…',
        'common.empty': 'Nothing here yet.',
        'common.none': '—',
        'common.records': 'records',
        'common.cancel': 'Cancel',
        'common.close': 'Close',
        'page.scale': 'Scale this page',
        'page.zoomIn': 'Enlarge this page',
        'page.zoomOut': 'Shrink this page',
        'page.zoomReset': 'Back to full width',
        'page.foldCollapse': 'Fold this page',
        'page.foldExpand': 'Unfold this page',
        'block.scale': 'Scale this block',
        'block.zoomIn': 'Enlarge this block',
        'block.zoomOut': 'Shrink this block',
        'block.zoomReset': 'Back to full width',
        'block.foldCollapse': 'Fold this block',
        'block.foldExpand': 'Unfold this block',
        'select.choose': 'Choose…',
        'select.none': 'No options',
        'tabs.library': 'Library',
        'tabs.check': 'Check a list',
        'tabs.format': 'Format',
        'tabs.zotero': 'Zotero',
        'tabs.endnote': 'EndNote',
        'tabs.sync': 'Sync status',
        'tabs.export': 'Export',
        'format.collection': 'Collection',
        'format.style': 'Citation style',
        'format.styleSearch': 'Search journals, publishers or a style name…',
        'format.template': 'Custom template (optional)',
        'format.templateHint': '{author} {year} {title} {journal} {volume} {issue} {pages} {doi} {n}',
        'format.templateHelp': 'Placeholders: {author} authors · {year} year · {title} title · {journal} journal or book · {volume} volume · {issue} issue · {pages} pages · {doi} DOI · {n} entry number. Leave it empty to use the selected style. Example: {author} ({year}). {title}. {journal}, {volume}({issue}), {pages}.',
        'format.templateExample': '{author} ({year}). {title}. {journal}, {volume}({issue}), {pages}.',
        'format.preview': 'Preview',
        'format.run': 'Reformat list',
        'format.bibliography': 'Bibliography',
        'format.inline': 'Inline citation',
        'format.hint': 'Pick a stored collection and a style; the whole list is reordered and re-rendered at once.',
        'format.noCollections': 'No collection stored yet. Read from Zotero or EndNote first, or resolve references with the agent.',
        'format.sourceBuiltin': 'built-in',
        'format.sourceLocal': 'local CSL',
        'format.sourceEn': 'EndNote',
        'format.sourceCsl': 'CSL',
        'format.sourceEnsWeb': 'EndNote web',
        'format.styleHelp': 'More citation styles: search by journal, publisher or style name on',
        'format.noCsl': 'no CSL counterpart',
        'zotero.statusTitle': 'Zotero status',
        'zotero.running': 'Running',
        'zotero.available': 'Local API reachable',
        'zotero.version': 'Version',
        'zotero.items': 'Top-level items',
        'zotero.remedy': 'Not reachable. Enable it in Zotero: Settings → Advanced → allow other applications on this computer to communicate with Zotero.',
        'zotero.collectionsTitle': 'Collections',
        'zotero.collection': 'Collection (optional)',
        'zotero.wholeLibrary': 'Whole library',
        'zotero.query': 'Search text (optional)',
        'zotero.limit': 'Max records',
        'zotero.read': 'Read into collection',
        'zotero.into': 'Save as collection',
        'zotero.readTitle': 'Read',
        'zotero.canTitle': 'What this branch can do',
        'zotero.can1': 'Read the whole library or one collection.',
        'zotero.can2': 'Search by title, creator or DOI.',
        'zotero.can3': 'Save what it reads into a named collection, then reformat or export it.',
        'zotero.can4': 'Write records back into the library once you approve one authorization in Zotero.',
        'zotero.writeTitle': 'Write back to Zotero',
        'zotero.writeHint': 'Records from a stored collection are written into your Zotero library. Approve the one-time dialog in Zotero, choosing "Always Allow" so later writes do not ask again.',
        'zotero.writeRun': 'Write to Zotero',
        'zotero.authorize': 'Authorize Zotero',
        'zotero.forget': 'Forget authorization',
        'zotero.authorized': 'Authorized',
        'zotero.notAuthorized': 'Not authorized yet',
        'zotero.writeTarget': 'Target collection key (optional)',
        'zotero.writeSource': 'Write from collection',
        'zotero.writeResult': 'Written',
        'zotero.writtenOf': 'written',
        'zotero.writeFailed': 'Rejected by Zotero',
        'zotero.writeNote': 'Nothing is written until a write is requested, and nothing is ever overwritten: the API adds items.',
        'endnote.title': 'EndNote libraries on disk',
        'endnote.library': 'Library',
        'endnote.records': 'Records',
        'endnote.withDoi': 'With DOI',
        'endnote.source': 'Read from',
        'endnote.shadow': 'live shadow DB',
        'endnote.libraryFile': 'library file',
        'endnote.read': 'Read into collection',
        'endnote.readTitle': 'Read',
        'endnote.into': 'Save as collection',
        'endnote.query': 'Search text (optional)',
        'endnote.limit': 'Max records',
        'endnote.includeTrashed': 'Include trashed records',
        'endnote.noLibraries': 'No EndNote library found on disk.',
        'endnote.canTitle': 'What this branch can do',
        'endnote.can1': 'Find every .enl library on this machine and report its record count.',
        'endnote.can2': 'Read a library even while EndNote holds it open — if the .enl is locked, the live shadow database beside it is read instead.',
        'endnote.can3': 'Search by title, author, journal or DOI, and save results into a named collection.',
        'endnote.can4': 'Write into EndNote by exporting a metadata-only pack (refs.ris or refs.endnote.xml) and importing it in EndNote.',
        'sync.title': 'Library status',
        'sync.refresh': 'Check now',
        'sync.direction': 'Direction',
        'sync.readonly': 'Read-only',
        'sync.note': 'Zotero can be read from and written to; EndNote is read from disk and written to through an exported pack.',
        'sync.zotero': 'Zotero',
        'sync.endnote': 'EndNote',
        'sync.local': 'Stored collections',
        'sync.collections': 'Collections',
        'sync.lockedFallback': 'Read via shadow DB',
        'sync.withDoi': 'With DOI',
        'sync.writable': 'Writable',
        'export.title': 'Export a reference pack',
        'export.collection': 'Collection',
        'export.name': 'Pack name',
        'export.style': 'Bibliography style',
        'export.dirLabel': 'Export folder',
        'export.dirDefault': 'Default agent folder',
        'export.dirBrowse': 'Choose folder…',
        'export.dirPlaceholder': 'Leave empty to use the default agent folder',
        'folder.title': 'Choose folder',
        'folder.home': 'This PC',
        'folder.desktop': 'Desktop',
        'folder.documents': 'Documents',
        'folder.downloads': 'Downloads',
        'folder.pictures': 'Pictures',
        'folder.videos': 'Videos',
        'folder.music': 'Music',
        'folder.back': 'Back',
        'folder.name': 'Name',
        'folder.modified': 'Date modified',
        'folder.type': 'Type',
        'folder.size': 'Size',
        'folder.typeFolder': 'Folder',
        'folder.select': 'Select this folder',
        'folder.empty': 'This folder is empty',
        'folder.pathLabel': 'Folder:',
        'folder.pathPlaceholder': 'Type or paste a folder path',
        'export.verify': 'Verify metadata against Crossref / OpenAlex / doi.org / PubMed first',
        'export.zip': 'Also write a ZIP',
        'export.run': 'Export pack',
        'export.result': 'Written',
        'export.dir': 'Folder',
        'export.zipPath': 'ZIP',
        'export.files': 'Files',
        'export.records': 'Records',
        'export.verified': 'Verified',
        'export.corrections': 'Fields corrected',
        'export.hint': 'Metadata only, no PDFs. Import refs.ris or refs.endnote.xml into either application.',
        'check.title': 'Check a pasted reference list',
        'check.hint': 'The reference list of a document written inside this app opens here already filled in, from the collection it was saved as; a list from anywhere else is pasted. Each entry is split out, then checked against Crossref, OpenAlex, doi.org and PubMed. Nothing is ever dropped.',
        'zotero.hint': 'Read a Zotero library through its local API, and write records back to it. Writing asks Zotero for permission once.',
        'endnote.hint': 'Find the EndNote libraries on this machine and read them straight from disk. EndNote has no local API, so records go back through an exported pack.',
        'sync.hint': 'One button that re-checks what each source can actually do, read and write.',
        'check.text': 'Reference list',
        'check.placeholder': '1. Vaswani, A. (2017). Attention is all you need. Advances in Neural Information Processing Systems, 30, 5998-6008.\n2. …',
        'check.parseOnly': 'Split into entries',
        'check.run': 'Verify in one click',
        'check.progressSplitting': 'Splitting entries',
        'check.progressChecking': 'Checking against sources',
        'check.fromLibrary': 'Fill from a saved collection',
        'check.loadedFrom': 'Filled in from the saved collection',
        'check.clearBox': 'Clear the box',
        'check.recheck': 'Re-check one entry',
        'check.saveAs': 'Save checked records as',
        'check.detect': 'Detect references from a document',
        'check.detectedFrom': 'Detected from the document',
        'check.limit': 'Max title searches',
        'check.titleSearch': 'Search for a DOI by title when an entry prints none',
        'check.parsed': 'Entries read',
        'check.deduped': 'Duplicates merged',
        'check.records': 'Records',
        'check.withDoi': 'With a DOI',
        'check.withoutTitle': 'Without a title',
        'check.withoutYear': 'Without a year',
        'check.verified': 'Verified by DOI',
        'check.matched': 'Matched by title',
        'check.deadDoi': 'DOI resolves nowhere',
        'check.unverifiable': 'Registered, not verifiable here',
        'check.unmatched': 'Unmatched',
        'check.skipped': 'Not title-searched (over the cap)',
        'check.deadTitle': 'A DOI that resolves nowhere is the signature of a fabricated citation. Those entries are kept exactly as printed and flagged here — never silently replaced.',
        'check.unverifiableTitle': 'A DOI registered outside Crossref (e.g. CNKI/Wanfang) is real, but cannot be verified against the western sources. It is kept as printed and not flagged as fabricated.',
        'check.statusVerified': 'VERIFIED',
        'check.statusMatched': 'MATCHED',
        'check.statusDead': 'DEAD-DOI',
        'check.statusUnverifiable': 'UNVERIFIABLE',
        'check.statusUnmatched': 'UNMATCHED',
        'check.thenFormat': 'Save the checked list as a collection, then reformat it in the Format tab or export it in the Export tab.',
        'library.title': 'Stored collections',
        'library.hint': 'Everything this plugin has saved on this machine. Resolve one identifier straight into a collection, open a collection to see its records, or delete one you no longer need.',
        'library.lookupTitle': 'Resolve one reference',
        'library.identifier': 'DOI, PMID, arXiv id, or a title',
        'library.into': 'Save as collection',
        'library.lookup': 'Resolve',
        'library.resolved': 'Resolved',
        'library.sources': 'Sources that agreed',
        'library.conflicts': 'Field disagreements',
        'library.missing': 'Fields still missing',
        'library.collectionsTitle': 'Collections',
        'library.detailTitle': 'Collection detail',
        'library.open': 'Open',
        'library.delete': 'Delete',
        'library.deleteTitle': 'Delete collection',
        'library.deleteConfirm': 'Delete this collection? This removes the stored file and cannot be undone.',
        'library.empty': 'No collection stored yet. Check a list, read from Zotero or EndNote, or resolve a reference above.',
        'dock.label': 'References',
        'rightrail.hint': 'Check, format and export references without leaving the conversation.',
        'preview.title': 'Reference file',
        'preview.parsed': 'Parsed records',
        'preview.format': 'Format',
        'preview.import': 'Save as collection',
        'preview.importHint': 'Records read from this file can be checked and reformatted next.',
        'preview.noRecords': 'No citation data in this file.',
        'insert.draft': 'Insert into draft',
        'insert.done': 'Inserted into draft',
        'settings.title': 'References',
        'settings.zotero': 'Zotero connection',
        'settings.authorizeHint': 'Writing back to Zotero needs a one-time authorization in Zotero.',
        'common.copy': 'Copy',
        'common.copied': 'Copied',
        'format.inlineHint': 'The inline citation is the short in-text marker — e.g. (Kucsko et al., 2013) or [1] — that points to one entry in the bibliography. Copy it and paste it where you cite the work in your text.',
        'format.selectEntries': 'Select entries to cite',
        'format.selectHint': 'Tick one or more entries; the inline citation for exactly those entries is rendered below.',
        'format.livePreview': 'Live preview',
        'toast.written': 'Written {n} record(s) to Zotero.',
        'toast.exported': 'Reference pack written to {dir}.',
      },
      zh: {
        'nav.label': '参考文献',
        'panel.title': '参考文献管理',
        'panel.subtitle': '权威源元数据校验、一键套用引用样式、导出 Zotero 与 EndNote 都能直接导入的纯元数据文献包。',
        'common.refresh': '刷新',
        'common.loading': '处理中…',
        'common.empty': '暂无内容。',
        'common.none': '—',
        'common.records': '条',
        'common.cancel': '取消',
        'common.close': '关闭',
        'page.scale': '调整本页比例',
        'page.zoomIn': '放大本页',
        'page.zoomOut': '缩小本页',
        'page.zoomReset': '恢复满宽',
        'page.foldCollapse': '折叠本页',
        'page.foldExpand': '展开本页',
        'block.scale': '调整本区块比例',
        'block.zoomIn': '放大本区块',
        'block.zoomOut': '缩小本区块',
        'block.zoomReset': '恢复满宽',
        'block.foldCollapse': '折叠本区块',
        'block.foldExpand': '展开本区块',
        'select.choose': '请选择…',
        'select.none': '暂无可选项',
        'tabs.library': '文库',
        'tabs.check': '核验列表',
        'tabs.format': '格式修改',
        'tabs.zotero': 'Zotero',
        'tabs.endnote': 'EndNote',
        'tabs.sync': '同步状态',
        'tabs.export': '导出',
        'format.collection': '文献集合',
        'format.style': '引用样式',
        'format.styleSearch': '搜索期刊、出版社或样式名…',
        'format.template': '自定义模板（可选）',
        'format.templateHint': '{author} {year} {title} {journal} {volume} {issue} {pages} {doi} {n}',
        'format.templateHelp': '占位符：{author} 作者 · {year} 年份 · {title} 题名 · {journal} 期刊或书名 · {volume} 卷 · {issue} 期 · {pages} 页码 · {doi} DOI · {n} 序号。留空则使用所选样式。示例：{author} ({year}). {title}. {journal}, {volume}({issue}), {pages}.',
        'format.templateExample': '{author} ({year}). {title}. {journal}, {volume}({issue}), {pages}.',
        'format.preview': '预览条数',
        'format.run': '一键重排',
        'format.bibliography': '参考文献表',
        'format.inline': '文内引用',
        'format.hint': '选择已存的文献集合与样式，整份列表会一次性重排并按样式顺序输出。',
        'format.noCollections': '还没有已保存的文献集合。先从 Zotero 或 EndNote 读取，或让 agent 解析一批文献。',
        'format.sourceBuiltin': '内置',
        'format.sourceLocal': '本机 CSL',
        'format.sourceEn': 'EndNote',
        'format.sourceCsl': 'CSL',
        'format.sourceEnsWeb': 'EndNote 官网',
        'format.styleHelp': '更多引文格式：按期刊名、出版社或样式名到以下网站搜索',
        'format.noCsl': '无 CSL 对应',
        'zotero.statusTitle': 'Zotero 状态',
        'zotero.running': '正在运行',
        'zotero.available': '本地接口可访问',
        'zotero.version': '版本',
        'zotero.items': '顶层条目数',
        'zotero.remedy': '无法访问。请在 Zotero 中开启：设置 → 高级 → 允许本机其他应用与 Zotero 通信。',
        'zotero.collectionsTitle': '分类',
        'zotero.collection': '分类（可选）',
        'zotero.wholeLibrary': '整个文库',
        'zotero.query': '搜索词（可选）',
        'zotero.limit': '最多读取',
        'zotero.read': '读取并存入集合',
        'zotero.into': '存为集合',
        'zotero.readTitle': '读取',
        'zotero.canTitle': '这个分支能做什么',
        'zotero.can1': '读取整个文库，或读取某一个分类。',
        'zotero.can2': '按标题、作者或 DOI 搜索。',
        'zotero.can3': '把读到的记录存成命名集合，之后即可重排格式或导出。',
        'zotero.can4': '在 Zotero 中批准一次授权后，即可把条目写回文库。',
        'zotero.writeTitle': '写回 Zotero',
        'zotero.writeHint': '把已存集合中的记录写入你的 Zotero 文库。请在 Zotero 弹出的对话框中一次性选择「始终允许」，之后无需再次确认。',
        'zotero.writeRun': '写入 Zotero',
        'zotero.authorize': '授权 Zotero',
        'zotero.forget': '清除授权',
        'zotero.authorized': '已授权',
        'zotero.notAuthorized': '尚未授权',
        'zotero.writeTarget': '目标分类 key（可选）',
        'zotero.writeSource': '写回来源集合',
        'zotero.writeResult': '已写入',
        'zotero.writtenOf': '条已写入',
        'zotero.writeFailed': '被 Zotero 拒绝',
        'zotero.writeNote': '只有在你点击写入时才会写入，且只新增、不覆盖：接口只做插入。',
        'endnote.title': '本机 EndNote 文库',
        'endnote.library': '文库',
        'endnote.records': '记录数',
        'endnote.withDoi': '含 DOI',
        'endnote.source': '读取来源',
        'endnote.shadow': '实时影子库',
        'endnote.libraryFile': '文库文件',
        'endnote.read': '读取并存入集合',
        'endnote.readTitle': '读取',
        'endnote.into': '存为集合',
        'endnote.query': '搜索词（可选）',
        'endnote.limit': '最多读取',
        'endnote.includeTrashed': '包含回收站记录',
        'endnote.noLibraries': '本机没有找到 EndNote 文库。',
        'endnote.canTitle': '这个分支能做什么',
        'endnote.can1': '发现本机所有 .enl 文库，并报告各自的记录数。',
        'endnote.can2': 'EndNote 打开着文库时也能读取——.enl 被独占锁定时，改读它旁边实时更新的影子库。',
        'endnote.can3': '按标题、作者、期刊或 DOI 搜索，并把结果存成命名集合。',
        'endnote.can4': '通过导出纯元数据包（refs.ris 或 refs.endnote.xml）并在 EndNote 中导入，即可写入 EndNote。',
        'sync.title': '文库读取状态',
        'sync.refresh': '立即检查',
        'sync.direction': '方向',
        'sync.readonly': '只读',
        'sync.note': 'Zotero 可读可写；EndNote 从磁盘读取，通过导出的文献包写入。',
        'sync.zotero': 'Zotero',
        'sync.endnote': 'EndNote',
        'sync.local': '已存文献集合',
        'sync.collections': '集合数',
        'sync.lockedFallback': '经影子库读取',
        'sync.withDoi': '含 DOI',
        'sync.writable': '可写入',
        'export.title': '导出文献包',
        'export.collection': '文献集合',
        'export.name': '包名',
        'export.style': '参考文献样式',
        'export.dirLabel': '导出位置',
        'export.dirDefault': '默认 agent 文件夹',
        'export.dirBrowse': '选择文件夹…',
        'export.dirPlaceholder': '留空则使用默认 agent 文件夹',
        'folder.title': '选择文件夹',
        'folder.home': '此电脑',
        'folder.desktop': '桌面',
        'folder.documents': '文档',
        'folder.downloads': '下载',
        'folder.pictures': '图片',
        'folder.videos': '视频',
        'folder.music': '音乐',
        'folder.back': '后退',
        'folder.name': '名称',
        'folder.modified': '修改日期',
        'folder.type': '类型',
        'folder.size': '大小',
        'folder.typeFolder': '文件夹',
        'folder.select': '选择此文件夹',
        'folder.empty': '此文件夹为空',
        'folder.pathLabel': '文件夹:',
        'folder.pathPlaceholder': '输入或粘贴文件夹路径',
        'export.verify': '导出前用 Crossref / OpenAlex / doi.org / PubMed 多源校验元数据',
        'export.zip': '同时生成 ZIP',
        'export.run': '导出文献包',
        'export.result': '已写入',
        'export.dir': '文件夹',
        'export.zipPath': 'ZIP',
        'export.files': '文件',
        'export.records': '记录数',
        'export.verified': '已校验',
        'export.corrections': '更正的字段',
        'export.hint': '只含元数据，不含 PDF。refs.ris 或 refs.endnote.xml 可直接导入两种软件。',
        'check.title': '核验一段参考文献',
        'check.hint': '在这个应用里写出的文档，其参考文献会在这页自动填入——取自它保存成的那个集合；别处来的列表仍可粘贴进来。系统先切分条目，再逐条对照 Crossref、OpenAlex、doi.org 与 PubMed 核验。任何条目都不会被丢弃。',
        'zotero.hint': '通过本地接口读取 Zotero 文库，也可以把文献写回 Zotero。写回时 Zotero 只弹一次授权框。',
        'endnote.hint': '找到本机的 EndNote 文库并从磁盘直接读取。EndNote 没有本地接口，写回要通过导出的文献包导入。',
        'sync.hint': '一个按钮，重新确认每个来源实际能做什么：读，和写。',
        'check.text': '参考文献列表',
        'check.placeholder': '1. Vaswani, A. (2017). Attention is all you need. Advances in Neural Information Processing Systems, 30, 5998-6008.\n2. ……',
        'check.parseOnly': '先切分条目',
        'check.run': '一键核验',
        'check.progressSplitting': '正在切分条目',
        'check.progressChecking': '正在对照权威源核验',
        'check.fromLibrary': '从已存集合填入',
        'check.loadedFrom': '已从集合填入',
        'check.clearBox': '清空文本框',
        'check.recheck': '重新核验单条',
        'check.saveAs': '核验后存为集合',
        'check.detect': '检测文档中的参考文献',
        'check.detectedFrom': '已从文档中检测到',
        'check.limit': '标题检索条数上限',
        'check.titleSearch': '条目未给 DOI 时按标题检索',
        'check.parsed': '切出条目',
        'check.deduped': '合并重复',
        'check.records': '记录数',
        'check.withDoi': '带 DOI',
        'check.withoutTitle': '无标题',
        'check.withoutYear': '无年份',
        'check.verified': 'DOI 已核实',
        'check.matched': '按标题命中',
        'check.deadDoi': 'DOI 查无此文',
        'check.unverifiable': '已注册，此处无法核验',
        'check.unmatched': '未匹配',
        'check.skipped': '超出上限未检索',
        'check.deadTitle': 'DOI 查无此文是伪造引用的典型特征。这些条目会按原文原样保留并在此标记，绝不会被悄悄替换成另一篇真文献。',
        'check.unverifiableTitle': '在 Crossref 等境外源之外注册的 DOI（如知网/万方）是真实存在的，只是此处无法核验；已按原文保留，不会被当作伪造。',
        'check.statusVerified': '已核实',
        'check.statusMatched': '已命中',
        'check.statusDead': 'DOI 无效',
        'check.statusUnverifiable': '无法核验',
        'check.statusUnmatched': '未匹配',
        'check.thenFormat': '把核验结果存成集合后，可在「格式修改」里统一重排，或在「导出」里打包。',
        'library.title': '已保存的文献集合',
        'library.hint': '本机保存的全部集合。可直接把一条标识符解析进集合，打开集合查看里面的文献，或删除不再需要的集合。',
        'library.lookupTitle': '解析单条文献',
        'library.identifier': 'DOI、PMID、arXiv 编号或标题',
        'library.into': '存入集合',
        'library.lookup': '解析',
        'library.resolved': '已解析',
        'library.sources': '一致的数据源',
        'library.conflicts': '字段分歧',
        'library.missing': '仍缺字段',
        'library.collectionsTitle': '集合列表',
        'library.detailTitle': '集合详情',
        'library.open': '打开',
        'library.delete': '删除',
        'library.deleteTitle': '删除集合',
        'library.deleteConfirm': '确定删除这个集合？会删掉本机存储的文件，且无法撤销。',
        'library.empty': '还没有保存任何集合。可以先核验一份列表、从 Zotero 或 EndNote 读取，或在上方解析一条文献。',
        'dock.label': '参考文献',
        'rightrail.hint': '不离开对话即可核验、重排并导出参考文献。',
        'preview.title': '参考文献文件',
        'preview.parsed': '解析出记录',
        'preview.format': '格式',
        'preview.import': '存为集合',
        'preview.importHint': '从该文件读到的记录可以继续核验、重排。',
        'preview.noRecords': '该文件中没有可引用的文献数据。',
        'insert.draft': '插入到草稿',
        'insert.done': '已插入草稿',
        'settings.title': '参考文献',
        'settings.zotero': 'Zotero 连接',
        'settings.authorizeHint': '写回 Zotero 需要在 Zotero 中一次性授权。',
        'common.copy': '复制',
        'common.copied': '已复制',
        'format.inlineHint': '文内引用是正文里夹在括号中的简短引注——例如 (Kucsko et al., 2013) 或 [1]——它指向文末书目列表里的某一条。点「复制」即可把它贴到你在正文里引用该文献的位置。',
        'format.selectEntries': '勾选条目生成文内引用',
        'format.selectHint': '勾选一条或多条，下方即生成这些条目的文内引用。',
        'format.livePreview': '实时预览',
        'toast.written': '已写入 {n} 条记录到 Zotero。',
        'toast.exported': '文献包已写入 {dir}。',
      },
    };

    /* ------------------------------------------------------------- RPC ---- */

    /** Resolve the client Connection service without a hard dependency. */
    function connectionOf(ctx) {
      try {
        const found = ctx.get('connection');
        if (found && found.rpc && typeof found.rpc.call === 'function') return found;
      } catch {
        /* a composition without the browser carrier */
      }
      return undefined;
    }

    /** Decode the wire envelope, or throw an Error carrying `.code`. */
    function unwrap(result) {
      if (!result || result.ok !== true) {
        const failure = result && result.error ? result.error : { code: 'internal', message: 'no result' };
        const error = new Error(failure.message || failure.code || 'rpc failed');
        error.code = failure.code || 'internal';
        error.details = failure.details || {};
        throw error;
      }
      return result.value;
    }

    /** Fallback transport when no Connection service is present. */
    function rawRpc(method, payload, signal) {
      const rpcId = 'refman-' + Date.now() + '-' + Math.random().toString(36).slice(2);
      return fetch('bohrium-refman/' + method, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'client-request', rpcId, method, payload: payload || {} }),
        ...(signal ? { signal } : {}),
      })
        .then((response) => {
          if (!response.ok) throw new Error('transport failure: HTTP ' + response.status);
          return response.json();
        })
        .then((body) => {
          if (!body || body.type !== 'server-response') throw new Error('bad response envelope');
          return unwrap(body.result);
        });
    }

    /** Call one host endpoint. */
    function rpc(connection, method, payload, signal) {
      if (connection && connection.rpc && typeof connection.rpc.call === 'function') {
        return Promise.resolve(connection.rpc.call(CHANNEL, method, payload || {}, signal)).then(unwrap);
      }
      return rawRpc(method, payload, signal);
    }

    /* ----------------------------------------------------------- styles ---- */

    const CSS = [
      /* R7: every surface the panel paints comes from the application's own
         theme tokens, with a dark-first literal as the fallback. The panel used
         to mix `currentColor` tints with a bare `background:canvas`; an
         undeclared `color-scheme` made `canvas` resolve to **white** while the
         theme is dark, which is the white dropdown over light-on-dark text.
         `--brm-*` names each surface once, so a popup, a select and a picker
         cannot drift apart again. */
      /* R8: the panel now fills its seat and scrolls as ONE surface, so a long
         page is reached by the wheel instead of being clipped by a viewport-sized
         `max-height` that knew nothing about the actual seat height. The `--brm-*`
         tokens are also shared with `brm-scope`, the wrapper the file preview,
         Settings section and tool card use — those seats mount with no `.brm-root`
         ancestor and were resolving the tokens to nothing before. */
      '.brm-root{display:block;box-sizing:border-box;height:100%;max-height:100%;overflow-y:auto;overscroll-behavior:contain;padding:20px 24px 48px;font-size:13px;line-height:1.6}',
      '.brm-root,.brm-scope{--brm-text:var(--dsw-alias-label-primary,#e6edf3);--brm-muted:var(--dsw-alias-label-secondary,#a9b2c3);--brm-line:var(--dsw-alias-border-l1,#2a2d35);--brm-line-2:var(--dsw-alias-border-l2,#3b414f);--brm-surface:var(--dsw-alias-bg-layer-1,#10131a);--brm-surface-2:var(--dsw-alias-bg-layer-2,#161b26);--brm-pop:var(--dsw-alias-bg-overlay,#1b1f28);--brm-hover:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.11));--brm-active:var(--dsw-alias-interactive-bg-active,rgba(255,255,255,.16));--brm-accent:var(--dsw-alias-brand-primary,#3b82f6);--brm-accent-strong:color-mix(in srgb,var(--brm-accent) 82%,#0b1220);--brm-accent-text:#fff;--brm-success:var(--dsw-alias-state-success-primary,#34d399);--brm-warn:var(--dsw-alias-state-warn-label,#fbbf24);--brm-error:var(--dsw-alias-state-error-primary,#f87171);--brm-radius:var(--dsw-radius-md,8px);--brm-radius-lg:var(--dsw-radius-lg,12px);--brm-scroll:var(--dsw-alias-scrollbar-bg-l2,rgba(255,255,255,.18))}',
      '.brm-root[data-scheme="light"],.brm-scope[data-scheme="light"]{--brm-text:var(--dsw-alias-label-primary,#1b1f28);--brm-muted:var(--dsw-alias-label-secondary,#5a6272);--brm-line:var(--dsw-alias-border-l1,#dfe2e8);--brm-line-2:var(--dsw-alias-border-l2,#c6cbd6);--brm-surface:var(--dsw-alias-bg-layer-1,#ffffff);--brm-surface-2:var(--dsw-alias-bg-layer-2,#f3f5f8);--brm-pop:var(--dsw-alias-bg-overlay,#ffffff);--brm-hover:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));--brm-active:var(--dsw-alias-interactive-bg-active,rgba(0,0,0,.10));--brm-accent:var(--dsw-alias-brand-primary,#2563eb);--brm-accent-strong:color-mix(in srgb,var(--brm-accent) 90%,#0b1220);--brm-accent-text:#fff;--brm-success:var(--dsw-alias-state-success-primary,#059669);--brm-warn:var(--dsw-alias-state-warn-label,#b45309);--brm-error:var(--dsw-alias-state-error-primary,#dc2626);--brm-scroll:var(--dsw-alias-scrollbar-bg-l2,rgba(0,0,0,.22))}',
      '.brm-head h2{margin:0 0 4px;font-size:17px}',
      '.brm-head p{margin:0 0 16px;opacity:.65}',
      /* R1 (revised): one page per module, switched from the rail above. Each page
         is its own screen — a module is never rendered beside another. */
      '.brm-rail{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 16px;padding-bottom:10px;border-bottom:1px solid color-mix(in srgb,currentColor 14%,transparent)}',
      '.brm-rail-item{appearance:none;font:inherit;font-size:13px;cursor:pointer;color:inherit;padding:7px 13px;border-radius:9px 9px 0 0;border:1px solid transparent;border-bottom:0;background:none;opacity:.7}',
      '.brm-rail-item:hover{opacity:1;background:color-mix(in srgb,currentColor 7%,transparent)}',
      '.brm-rail-item[data-active="true"]{opacity:1;font-weight:600;background:color-mix(in srgb,currentColor 12%,transparent);border-color:color-mix(in srgb,currentColor 24%,transparent)}',
      /* R1 (kept, not weakened): every page is a window. It **scales** and
         **folds**, with the same two entries as before — the scale group and the
         caret in the page bar, top-right.
         Scaling changes only `max-width`, so it cannot reflow the panel; folding
         runs its animation on transform/opacity and costs one layout, not one per
         frame. The body is display:none while folded, so a page holding a 500-row
         library actually stops costing anything — it is not merely hidden. */
      '.brm-page{position:relative;border:1px solid var(--brm-line);border-radius:var(--brm-radius-lg);padding:18px 20px 22px;min-height:420px;background:var(--brm-surface)}',
      '.brm-page[data-folded="true"]{min-height:0;padding-bottom:12px}',
      '.brm-page-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 0 10px}',
      '.brm-page-title{margin:0;font-size:16px}',
      '.brm-page-scale{display:flex;gap:3px;align-items:center}',
      '.brm-scale{appearance:none;font:inherit;font-size:12px;line-height:1;cursor:pointer;color:inherit;padding:3px 9px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 30%,transparent);background:color-mix(in srgb,currentColor 10%,transparent)}',
      '.brm-scale:hover:not(:disabled){background:color-mix(in srgb,currentColor 22%,transparent);border-color:color-mix(in srgb,currentColor 45%,transparent)}',
      '.brm-scale:disabled{opacity:.4;cursor:default}',
      '.brm-fold{appearance:none;display:inline-flex;align-items:center;justify-content:center;width:26px;height:24px;font:inherit;font-size:11px;cursor:pointer;color:inherit;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 30%,transparent);background:color-mix(in srgb,currentColor 10%,transparent)}',
      '.brm-fold:hover{background:color-mix(in srgb,currentColor 24%,transparent);border-color:color-mix(in srgb,currentColor 45%,transparent)}',
      '.brm-page-head{margin:0 0 10px}',
      '.brm-page-head p{margin:0;opacity:.65}',
      '.brm-page-body{transform-origin:top center;transition:opacity .16s ease,transform .16s ease;min-height:140px;overflow:visible}',
      '.brm-page[data-folded="true"] .brm-page-body{display:none}',
      '.brm-page[data-veiled="true"] .brm-page-body{opacity:0;transform:translateY(-4px)}',
      '@media (prefers-reduced-motion:reduce){.brm-page-body{transition:none}}',
      /* R7: fold and scale at the **content** level, not only at the page level.
         A collection list inside the library page, or the record detail a collection
         opens into, carries the same pair of controls as the page it sits on. */
      '.brm-block{border:1px solid var(--brm-line);border-radius:var(--brm-radius);margin:0 0 12px;background:var(--brm-surface)}',
      '.brm-block-bar{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:7px 10px}',
      '.brm-block-title{margin:0;font-size:13px;font-weight:600}',
      '.brm-block-body{padding:0 10px 10px;transform-origin:top center;transition:opacity .15s ease,transform .15s ease;max-height:min(48vh,460px);overflow-y:auto;overscroll-behavior:auto}',
      '.brm-block[data-folded="true"] .brm-block-body{display:none}',
      '.brm-block[data-veiled="true"] .brm-block-body{opacity:0;transform:translateY(-3px)}',
      '.brm-block[data-folded="true"]{padding-bottom:0}',
      '@media (prefers-reduced-motion:reduce){.brm-block-body{transition:none}}',
      '.brm-sec{margin-bottom:18px}',
      '.brm-sec>h3{margin:0 0 8px;font-size:14px}',
      '.brm-row{display:flex;gap:10px;flex-wrap:wrap;align-items:flex-end;margin-bottom:10px}',
      '.brm-field{display:flex;flex-direction:column;gap:4px;min-width:150px}',
      '.brm-field>label{opacity:.65;font-size:12px}',
      '.brm-field input,.brm-field select{font:inherit;padding:5px 8px;border-radius:6px;border:1px solid color-mix(in srgb,currentColor 25%,transparent);background:color-mix(in srgb,currentColor 4%,transparent);color:inherit;min-width:150px}',
      '.brm-field input[type=number]{min-width:90px}',
      /* R3: buttons carry a real surface, so text and icon stay legible in all
         three states. 7% of currentColor over a light panel reads as white, and
         white-on-white is what made "存进集合" unreadable. 16% is visible in both
         themes, and hover/disabled only deepen or lighten from there. */
      /* R8: primary actions take the brand accent with reversed text, so "核验" /
         "写入" read as the main button in both themes; secondary buttons sit on a
         real surface with a token border instead of a translucent currentColor wash. */
      '.brm-btn{appearance:none;font:inherit;padding:6px 14px;border-radius:var(--brm-radius);cursor:pointer;color:var(--brm-text);border:1px solid var(--brm-line-2);background:var(--brm-surface)}',
      '.brm-btn:hover:not(:disabled){background:var(--brm-hover);border-color:var(--brm-line)}',
      '.brm-btn:disabled{opacity:.5;cursor:default;background:var(--brm-surface-2)}',
      '.brm-btn[data-primary="true"]{color:var(--brm-accent-text);border-color:transparent;background:var(--brm-accent);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.18)}',
      '.brm-btn[data-primary="true"]:hover:not(:disabled){background:var(--brm-accent-strong)}',
      '.brm-btn[data-primary="true"]:disabled{background:var(--brm-accent);opacity:.55}',
      '.brm-btn[data-danger="true"]{color:var(--brm-accent-text);border-color:transparent;background:var(--brm-error);font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.18)}',
      '.brm-btn[data-danger="true"]:hover:not(:disabled){background:color-mix(in srgb,var(--brm-error) 80%,#0b1220)}',
      '.brm-btn[data-danger="true"]:disabled{background:var(--brm-error);opacity:.55}',
      /* R10: the delete confirmation is a modal, not a row under the list. */
      '.brm-overlay{position:fixed;inset:0;z-index:120;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55);backdrop-filter:blur(2px);-webkit-backdrop-filter:blur(2px)}',
      '.brm-dialog{width:min(380px,calc(100vw - 48px));box-sizing:border-box;border:1px solid var(--brm-line-2);border-radius:var(--brm-radius-lg);background:var(--brm-pop);color:var(--brm-text);padding:18px 20px;box-shadow:0 24px 60px rgba(0,0,0,.5)}',
      '.brm-dialog-title{margin:0 0 8px;font-size:15px;font-weight:600}',
      '.brm-dialog-body{margin:0 0 16px;opacity:.85;line-height:1.6;word-break:break-word}',
      '.brm-dialog-actions{display:flex;justify-content:flex-end;gap:10px}',
      '.brm-dialog-wide{width:min(520px,calc(100vw - 48px))}',
      '.brm-card{border:1px solid var(--brm-line);border-radius:var(--brm-radius);padding:12px 14px;margin-bottom:12px;background:var(--brm-surface-2)}',
      '.brm-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}',
      '.brm-kv{display:flex;flex-direction:column;gap:2px}',
      '.brm-kv>span:first-child{opacity:.6;font-size:12px}',
      '.brm-kv>span:last-child{font-weight:600}',
      '.brm-list{margin:0;padding-left:18px}',
      '.brm-list li{margin:2px 0}',
      '.brm-note{border-left:3px solid var(--brm-muted);padding:7px 10px;margin:8px 0;opacity:.92}',
      '.brm-note a{color:var(--brm-accent);text-decoration:none;border-bottom:1px solid color-mix(in srgb,var(--brm-accent) 40%,transparent)}',
      '.brm-note a:hover{opacity:.8}',
      '.brm-err{border-left:3px solid var(--brm-error);padding:7px 10px;margin:8px 0;color:var(--brm-error);background:color-mix(in srgb,var(--brm-error) 10%,transparent)}',
      '.brm-table{width:100%;border-collapse:collapse;margin-top:8px}',
      '.brm-table th,.brm-table td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--brm-line);vertical-align:top}',
      '.brm-table th{opacity:.65;font-weight:600;font-size:12px}',
      '.brm-table td{word-break:break-word}',
      '.brm-table tbody tr:hover{background:var(--brm-hover)}',
      '.brm-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;word-break:break-all}',
      '.brm-pre{white-space:pre-wrap;border:1px solid color-mix(in srgb,currentColor 16%,transparent);border-radius:8px;padding:10px 12px;margin:6px 0 0;font-family:inherit}',
      '.brm-scroll{max-height:none;overflow:visible}',
      /* Format page: the selectable reference list and the inline citation are two
         clearly separated sections, so a long list never bleeds into the output. */
      '.brm-section{margin-top:16px;padding-top:14px;border-top:1px solid var(--brm-line)}',
      '.brm-section-title{margin:0 0 8px;font-size:13px;font-weight:600}',
      '.brm-entry-list{display:flex;flex-direction:column;gap:1px;max-height:320px;overflow-y:auto;overscroll-behavior:contain;padding:2px 0;margin:2px 0 6px}',
      '.brm-entry-row{display:flex;gap:9px;align-items:flex-start;padding:6px 8px;border-radius:7px;cursor:pointer}',
      '.brm-entry-row:hover{background:var(--brm-hover)}',
      '.brm-entry-check{flex:none;margin-top:2px}',
      '.brm-entry-num{flex:none;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;opacity:.68;padding-top:1px;white-space:nowrap}',
      '.brm-entry-text{flex:1;min-width:0;word-break:break-word;line-height:1.45}',
      '.brm-dim{opacity:.6}',
      '.brm-pill{display:inline-block;padding:1px 7px;border-radius:99px;border:1px solid color-mix(in srgb,currentColor 30%,transparent);font-size:12px}',
      '.brm-wait{opacity:.65}',
      '.brm-textarea{font:inherit;width:100%;padding:8px 10px;border-radius:8px;border:1px solid color-mix(in srgb,currentColor 25%,transparent);background:color-mix(in srgb,currentColor 4%,transparent);color:inherit;resize:vertical;box-sizing:border-box}',
      '.brm-check{display:flex;align-items:center;height:28px}',
      /* R8: verdicts now read as real status colours — verified green, matched
         amber, dead DOI red, unmatched grey — instead of differing only by opacity. */
      '.brm-pill[data-status]{}',
      '.brm-pill[data-status="verified"]{color:var(--brm-success);border-color:color-mix(in srgb,var(--brm-success) 55%,transparent);background:color-mix(in srgb,var(--brm-success) 13%,transparent);font-weight:600}',
      '.brm-pill[data-status="matched"]{color:var(--brm-warn);border-color:color-mix(in srgb,var(--brm-warn) 50%,transparent);background:color-mix(in srgb,var(--brm-warn) 10%,transparent)}',
      '.brm-pill[data-status="dead-doi"]{color:var(--brm-error);border-color:color-mix(in srgb,var(--brm-error) 55%,transparent);background:color-mix(in srgb,var(--brm-error) 12%,transparent);font-weight:600}',
      '.brm-pill[data-status="unverifiable"]{color:var(--brm-warn);border-color:color-mix(in srgb,var(--brm-warn) 50%,transparent);background:color-mix(in srgb,var(--brm-warn) 10%,transparent)}',
      '.brm-pill[data-status="unmatched"]{color:var(--brm-muted);border-color:color-mix(in srgb,var(--brm-muted) 40%,transparent)}',
      /* R2: a progress strip while the single verify call runs. */
      '.brm-progress{display:flex;align-items:center;gap:10px;margin:8px 0}',
      '.brm-progress-track{flex:1;height:6px;border-radius:99px;background:color-mix(in srgb,currentColor 14%,transparent);overflow:hidden}',
      '.brm-progress-fill{height:100%;border-radius:99px;background:color-mix(in srgb,currentColor 55%,transparent);transition:width .35s ease}',
      /* R7: the one popup surface. Everything that drops down — the searchable
         style picker and the plain option lists — paints with `--brm-pop`, a
         frosted dark panel with a light border, so no popup can inherit a white
         `canvas` again. Selected rows take the brand accent with reversed text;
         hover is a translucent lift; disabled dims but stays at AA contrast. */
      '.brm-pop{position:absolute;z-index:60;left:0;right:0;top:calc(100% + 4px);max-height:300px;overflow-y:auto;overscroll-behavior:contain;padding:4px;border:1px solid var(--brm-line-2);border-radius:10px;background:color-mix(in srgb,var(--brm-pop) 90%,transparent);color:var(--brm-text);box-shadow:0 16px 40px rgba(0,0,0,.45);backdrop-filter:blur(16px) saturate(140%);-webkit-backdrop-filter:blur(16px) saturate(140%)}',
      '.brm-pop-item{display:flex;width:100%;gap:8px;align-items:center;text-align:left;appearance:none;border:0;background:none;color:inherit;font:inherit;padding:6px 9px;border-radius:7px;cursor:pointer}',
      '.brm-pop-item:hover,.brm-pop-item[data-cursor="true"]{background:var(--brm-hover)}',
      '.brm-pop-item[data-selected="true"]{background:var(--brm-accent-strong);color:var(--brm-accent-text);font-weight:600}',
      '.brm-pop-item[data-selected="true"]:hover,.brm-pop-item[data-selected="true"][data-cursor="true"]{background:var(--brm-accent-strong);color:var(--brm-accent-text)}',
      '.brm-pop-item:disabled{opacity:.72;cursor:default;background:none;color:var(--brm-muted)}',
      '.brm-pop-head{padding:5px 9px;color:var(--brm-muted);font-size:11px}',
      '.brm-pop-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.brm-select{position:relative;min-width:170px}',
      '.brm-select-btn{display:flex;width:100%;box-sizing:border-box;align-items:center;justify-content:space-between;gap:8px;font:inherit;text-align:left;cursor:pointer;color:var(--brm-text);padding:5px 8px;border-radius:6px;border:1px solid var(--brm-line-2);background:var(--brm-surface)}',
      '.brm-select-btn:hover:not(:disabled){background:var(--brm-hover)}',
      '.brm-select-btn:disabled{opacity:.55;cursor:default}',
      '.brm-select-btn[aria-expanded="true"]{border-color:var(--brm-accent)}',
      '.brm-select-value{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.brm-select-caret{flex:none;opacity:.75;font-size:10px}',
      /* A native select kept as a fallback still needs a scheme, or the popup the
         browser draws comes back white on a dark theme. */
      '.brm-root select{color-scheme:inherit;background:var(--brm-surface);color:var(--brm-text)}',
      '.brm-root select option{background:var(--brm-surface);color:var(--brm-text)}',
      '.brm-root select option:checked{background:var(--brm-accent-strong);color:var(--brm-accent-text)}',
      '.brm-picker{position:relative;min-width:230px}',
      '.brm-picker>input{width:100%;box-sizing:border-box;font:inherit;padding:5px 8px;border-radius:6px;border:1px solid var(--brm-line-2);background:var(--brm-surface);color:var(--brm-text)}',
      '.brm-picker-list{position:absolute;z-index:60;left:0;right:0;top:calc(100% + 4px);max-height:300px;overflow-y:auto;overscroll-behavior:contain;padding:4px;border:1px solid var(--brm-line-2);border-radius:10px;background:color-mix(in srgb,var(--brm-pop) 90%,transparent);color:var(--brm-text);box-shadow:0 16px 40px rgba(0,0,0,.45);backdrop-filter:blur(16px) saturate(140%);-webkit-backdrop-filter:blur(16px) saturate(140%)}',
      '.brm-picker-item{display:block;width:100%;text-align:left;appearance:none;border:0;background:none;font:inherit;color:inherit;padding:6px 9px;border-radius:7px;cursor:pointer;line-height:1.35}',
      '.brm-picker-item:hover,.brm-picker-item[data-cursor="true"]{background:var(--brm-hover)}',
      '.brm-picker-item[data-selected="true"]{background:var(--brm-accent-strong);color:var(--brm-accent-text);font-weight:600}',
      '.brm-picker-item[data-selected="true"]:hover{background:var(--brm-accent-strong);color:var(--brm-accent-text)}',
      '.brm-picker-item[data-static="true"]{cursor:default;background:none;color:var(--brm-muted)}',
      '.brm-picker-item[data-unusable="true"]{cursor:not-allowed;color:var(--brm-muted)}',
      '.brm-picker-item[data-unusable="true"]:hover{background:none}',
      '.brm-picker-sub{color:var(--brm-muted);font-size:11px}',
      '.brm-picker-item[data-selected="true"] .brm-picker-sub{color:var(--brm-accent-text);opacity:.85}',
      /* Folder picker: a Windows-Explorer-style dialog — navigation pane on the
         left, a columnar folder list on the right, a breadcrumb bar and a footer
         with the folder field and actions. */
      '.brm-input{width:100%;box-sizing:border-box;font:inherit;padding:5px 8px;border-radius:6px;border:1px solid var(--brm-line-2);background:var(--brm-surface);color:var(--brm-text)}',
      '.brm-folder-dialog{display:flex;flex-direction:column;width:min(760px,calc(100vw - 48px));max-height:min(620px,calc(100vh - 48px));box-sizing:border-box;border:1px solid var(--brm-line-2);border-radius:var(--brm-radius-lg);background:var(--brm-pop);color:var(--brm-text);padding:0;box-shadow:0 24px 60px rgba(0,0,0,.5);overflow:hidden}',
      '.brm-folder-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 16px;border-bottom:1px solid var(--brm-line)}',
      '.brm-folder-title{font-size:14px;font-weight:600}',
      '.brm-folder-nav{display:flex;align-items:center;gap:8px;padding:8px 16px;border-bottom:1px solid var(--brm-line)}',
      '.brm-folder-back{flex:none;appearance:none;font:inherit;font-size:14px;line-height:1;cursor:pointer;color:inherit;padding:4px 9px;border-radius:6px;border:1px solid var(--brm-line-2);background:var(--brm-surface)}',
      '.brm-folder-back:hover:not(:disabled){background:var(--brm-hover)}',
      '.brm-folder-back:disabled{opacity:.4;cursor:default}',
      '.brm-folder-crumbs{display:flex;align-items:center;gap:2px;flex:1;min-width:0;overflow:hidden}',
      '.brm-folder-crumb{appearance:none;font:inherit;cursor:pointer;color:inherit;border:0;background:none;padding:3px 6px;border-radius:6px;white-space:nowrap;max-width:180px;overflow:hidden;text-overflow:ellipsis}',
      '.brm-folder-crumb:hover{background:var(--brm-hover)}',
      '.brm-folder-crumb:disabled{opacity:.75;cursor:default}',
      '.brm-folder-sep{opacity:.45;flex:none}',
      '.brm-folder-body{display:flex;flex:1;min-height:300px}',
      '.brm-folder-side{flex:none;width:170px;box-sizing:border-box;border-right:1px solid var(--brm-line);padding:8px;overflow-y:auto;overscroll-behavior:contain}',
      '.brm-folder-sidehead{padding:4px 9px;color:var(--brm-muted);font-size:11px}',
      '.brm-folder-sideitem{display:block;width:100%;box-sizing:border-box;text-align:left;appearance:none;border:0;background:none;font:inherit;color:inherit;padding:6px 9px;border-radius:7px;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.brm-folder-sideitem:hover{background:var(--brm-hover)}',
      '.brm-folder-sideitem[data-active="true"]{background:var(--brm-active);font-weight:600}',
      '.brm-folder-sidediv{height:1px;margin:6px 4px;background:var(--brm-line)}',
      '.brm-folder-main{flex:1;min-width:0;display:flex;flex-direction:column}',
      '.brm-folder-cols,.brm-folder-row{display:grid;grid-template-columns:minmax(0,1fr) 140px 90px 70px;gap:8px;align-items:center;padding:6px 12px}',
      '.brm-folder-cols{border-bottom:1px solid var(--brm-line);color:var(--brm-muted);font-size:12px}',
      '.brm-folder-list{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain}',
      '.brm-folder-row{border:0;background:none;font:inherit;color:inherit;width:100%;text-align:left;cursor:pointer}',
      '.brm-folder-row:hover{background:var(--brm-hover)}',
      '.brm-folder-cell{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.brm-folder-cell[data-muted="true"]{opacity:.6}',
      '.brm-folder-empty{padding:16px;opacity:.6}',
      '.brm-folder-footer{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;border-top:1px solid var(--brm-line)}',
      '.brm-folder-pathrow{display:flex;align-items:center;gap:8px;flex:1;min-width:0}',
      '.brm-folder-pathlabel{flex:none;opacity:.65;font-size:12px}',
      '.brm-tag{display:inline-block;padding:0 6px;border-radius:99px;font-size:11px;border:1px solid color-mix(in srgb,currentColor 32%,transparent);opacity:.85;margin-right:6px}',
      '.brm-template-box{width:100%;box-sizing:border-box;min-height:110px;font:inherit;padding:8px 10px;border-radius:8px;border:1px solid color-mix(in srgb,currentColor 25%,transparent);background:color-mix(in srgb,currentColor 4%,transparent);color:inherit;resize:vertical}',
      '.brm-legend{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:4px 12px;margin:8px 0 0;font-size:12px}',
      '.brm-legend code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}',
      '.brm-legend span{opacity:.75}',
      /* R9: visible scrollbars wherever the panel scrolls — the collection /
         style dropdowns, the folded block lists, and the page itself. Using the
         WebKit pseudo-elements (Electron) keeps the thumb clearly visible; the
         standard `scrollbar-color` is deliberately left off these surfaces so it
         cannot fall back to a faint thumb and hide the affordance. */
      '.brm-root::-webkit-scrollbar,.brm-block-body::-webkit-scrollbar,.brm-pop::-webkit-scrollbar,.brm-picker-list::-webkit-scrollbar{width:10px;height:10px}',
      '.brm-root::-webkit-scrollbar-track{background:transparent}',
      '.brm-block-body::-webkit-scrollbar-track,.brm-pop::-webkit-scrollbar-track,.brm-picker-list::-webkit-scrollbar-track{background:var(--brm-line);border-radius:99px}',
      '.brm-root::-webkit-scrollbar-thumb,.brm-block-body::-webkit-scrollbar-thumb,.brm-pop::-webkit-scrollbar-thumb,.brm-picker-list::-webkit-scrollbar-thumb{background:var(--brm-muted);border-radius:99px}',
      '.brm-root::-webkit-scrollbar-thumb:hover,.brm-block-body::-webkit-scrollbar-thumb:hover,.brm-pop::-webkit-scrollbar-thumb:hover,.brm-picker-list::-webkit-scrollbar-thumb:hover{background:var(--brm-text)}',
      '.brm-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}',
      /* Extra seats live outside `.brm-root`, so they read the app tokens
         directly instead of the panel's `--brm-*` aliases. */
      '.brm-dock-btn{appearance:none;font:inherit;font-size:12px;cursor:pointer;color:var(--dsw-alias-label-primary,#e6edf3);padding:4px 10px;border-radius:7px;border:1px solid var(--dsw-alias-border-l2,#3b414f);background:var(--dsw-alias-interactive-bg-hover,rgba(255,255,255,.08))}',
      '.brm-dock-btn:hover{background:var(--dsw-alias-interactive-bg-active,rgba(255,255,255,.14))}',
      '.brm-toolcard{padding:10px 12px;border:1px solid var(--dsw-alias-border-l2,#3b414f);border-radius:10px;background:var(--dsw-alias-bg-layer-1,#10131a);color:var(--dsw-alias-label-primary,#e6edf3);font-size:13px}',
      '.brm-toolcard-title{font-weight:600;margin:0 0 8px}',
      '.brm-toolcard-pills{display:flex;flex-wrap:wrap;gap:6px}',
    ].join('\n');

    /** Insert one stylesheet under its own tag; returns a disposer. */
    function installStyles(css, key) {
      if (typeof document === 'undefined') return function () {};
      const tagId = 'dsh-bohrium-refman/' + key;
      if (document.querySelector('style[data-dsh-refman="' + tagId + '"]') !== null) return function () {};
      const tag = document.createElement('style');
      tag.dataset.dshRefman = tagId;
      tag.textContent = css;
      document.head.appendChild(tag);
      return function () {
        if (tag.parentNode) tag.parentNode.removeChild(tag);
      };
    }

    /* ------------------------------------------------------- colour scheme ---- */

    /**
     * The host theme's colour scheme, as a tiny subscribable store.
     *
     * The panel paints itself from the `--brm-*` variables, which already fall
     * back to dark literals. What they cannot know on their own is *which* scheme
     * the app is in: that is what tells the browser how to draw the native pieces
     * the panel cannot style (a `color-scheme` inset on the root) and which literal
     * fallbacks to use when a token is absent. So the scheme is read once from the
     * client `theme` service and then kept current from `theme/change`, the only
     * mechanism the theme confirms for continuous sync.
     *
     * Defaults to dark: the app ships dark, and a wrong guess in the other
     * direction is what produced white popups on dark backgrounds.
     */
    let schemeValue = 'dark';
    const schemeListeners = new Set();

    function schemeOf(snapshot) {
      const active = snapshot && snapshot.active;
      const value = active && typeof active.colorScheme === 'string' ? active.colorScheme : '';
      return value === 'light' ? 'light' : 'dark';
    }

    function setScheme(value) {
      const next = value === 'light' ? 'light' : 'dark';
      if (next === schemeValue) return;
      schemeValue = next;
      schemeListeners.forEach((listener) => {
        try {
          listener(next);
        } catch {
          /* one bad listener must not stop the others */
        }
      });
    }

    function useScheme() {
      const [value, setValue] = useState(schemeValue);
      useEffect(() => {
        const listener = (next) => setValue(next);
        schemeListeners.add(listener);
        /* A scheme that changed between render and this effect still lands. */
        if (schemeValue !== value) setValue(schemeValue);
        return () => schemeListeners.delete(listener);
      }, []);
      return value;
    }

    /* ------------------------------------------------------------ atoms ---- */

    const PAGE_KEY = 'dsh-bohrium-refman/page';

    /** Remember which page was open, tolerating corrupt or absent storage. */
    function loadPage() {
      if (typeof window === 'undefined' || !window.localStorage) return '';
      try {
        const raw = window.localStorage.getItem(PAGE_KEY);
        return typeof raw === 'string' ? raw : '';
      } catch {
        return '';
      }
    }

    function savePage(id) {
      if (typeof window === 'undefined' || !window.localStorage) return;
      try {
        window.localStorage.setItem(PAGE_KEY, id);
      } catch {
        /* a full or disabled storage must never break the panel */
      }
    }

    /**
     * The page switcher.
     *
     * Each module is its own page: exactly one module is rendered at a time, and
     * the rail above selects it. Nothing is laid out beside anything else, so a
     * module can use the full width and its own scrolling without competing for
     * space. The open page is remembered.
     */
    function usePager(ids) {
      const [active, setActive] = useState(() => {
        const saved = loadPage();
        return ids.includes(saved) ? saved : ids[0];
      });

      const select = (id) => {
        if (!ids.includes(id)) return;
        setActive(id);
        savePage(id);
      };

      return { active, select };
    }

    /** Scale steps, in percent of the panel width; the default is the middle. */
    const SCALE_STEPS = [75, 85, 100, 115, 130];
    const SCALE_KEY = 'dsh-bohrium-refman/zoom';
    const FOLD_KEY = 'dsh-bohrium-refman/folded';
    /* R7: blocks remember their own scale and fold, separately from the pages
       they live on, so folding a collection list cannot fold the page around it. */
    const BLOCK_SCALE_KEY = 'dsh-bohrium-refman/block-zoom';
    const BLOCK_FOLD_KEY = 'dsh-bohrium-refman/block-fold';

    /**
     * Reader for one small persisted object, tolerating absent or corrupt data.
     * Returns a plain object, never null, so callers can index it directly.
     */
    function readMap(key) {
      if (typeof window === 'undefined' || !window.localStorage) return {};
      try {
        const parsed = JSON.parse(window.localStorage.getItem(key) || '{}');
        return parsed && typeof parsed === 'object' ? parsed : {};
      } catch {
        return {};
      }
    }

    function writeMap(key, value) {
      if (typeof window === 'undefined' || !window.localStorage) return;
      try {
        window.localStorage.setItem(key, JSON.stringify(value));
      } catch {
        /* a full or disabled storage must never break the panel */
      }
    }

    /** How each page is scaled: index into SCALE_STEPS, remembered per page. */
    function useZoom(storageKey) {
      const key = typeof storageKey === 'string' ? storageKey : SCALE_KEY;
      const [map, setMap] = useState(() => readMap(key));

      /** Nearest step to a raw stored number, so a stale value cannot distort a page. */
      const stepOf = (id) => {
        const raw = map[id];
        if (typeof raw !== 'number' || !Number.isFinite(raw)) return 2;
        return Math.max(0, Math.min(SCALE_STEPS.length - 1, Math.round(raw)));
      };

      const scaleAt = (id) => SCALE_STEPS[stepOf(id)] / 100;

      const zoom = (id, delta) => {
        const next = stepOf(id) + delta;
        if (next < 0 || next > SCALE_STEPS.length - 1) return;
        setMap((previous) => {
          const updated = { ...previous, [id]: next };
          writeMap(key, updated);
          return updated;
        });
      };

      const reset = (id) => zoom(id, 2 - stepOf(id));

      return { scaleAt, stepOf, zoom, reset };
    }

    /** Which pages (or blocks) are folded, remembered per id. */
    function useFold(storageKey) {
      const key = typeof storageKey === 'string' ? storageKey : FOLD_KEY;
      const [map, setMap] = useState(() => readMap(key));
      const isFolded = (id) => map[id] === true;
      const toggle = (id) => {
        setMap((previous) => {
          const updated = { ...previous, [id]: !(previous[id] === true) };
          writeMap(key, updated);
          return updated;
        });
      };
      return { isFolded, toggle };
    }

    /**
     * The scale group and the fold caret: `−` `%` `+` `▾`.
     *
     * Both a page and a block carry it, so it lives once here. `scope` distinguishes
     * the two in the DOM (`data-scope="page"` / `"block"`), which is also what lets a
     * test press "the out button" without having to know which nest it sits in.
     */
    function ScaleControls(props) {
      const { scope, scale, folded, onZoom, onReset, onToggleFold, t } = props;
      const percent = Math.round(scale * 100);
      const prefix = scope === 'block' ? 'block.' : 'page.';
      return h(
        'div',
        {
          className: 'brm-page-scale',
          role: 'group',
          'aria-label': t(prefix + 'scale'),
          'data-scope': scope,
        },
        h('button', {
          type: 'button',
          className: 'brm-scale',
          'data-zoom': 'out',
          'aria-label': t(prefix + 'zoomOut'),
          title: t(prefix + 'zoomOut'),
          onClick: () => onZoom(-1),
        }, '−'),
        h('button', {
          type: 'button',
          className: 'brm-scale',
          'data-zoom': 'reset',
          'aria-label': t(prefix + 'zoomReset'),
          title: t(prefix + 'zoomReset'),
          disabled: percent === 100,
          onClick: onReset,
        }, percent + '%'),
        h('button', {
          type: 'button',
          className: 'brm-scale',
          'data-zoom': 'in',
          'aria-label': t(prefix + 'zoomIn'),
          title: t(prefix + 'zoomIn'),
          onClick: () => onZoom(1),
        }, '+'),
        h('button', {
          type: 'button',
          className: 'brm-fold',
          'data-fold': 'toggle',
          'aria-label': folded === true ? t(prefix + 'foldExpand') : t(prefix + 'foldCollapse'),
          'aria-expanded': folded === true ? 'false' : 'true',
          title: folded === true ? t(prefix + 'foldExpand') : t(prefix + 'foldCollapse'),
          onClick: onToggleFold,
        }, folded === true ? '▸' : '▾'),
      );
    }

    /**
     * The fold animation phase for anything that folds.
     *
     * 'open' at rest, 'closing' for the one short fade before the body leaves the
     * layout, 'folded' once it has, 'enter' while it fades back in. Driven entirely
     * from an effect, so no state is set during render and no work runs per frame.
     */
    function useFoldPhase(folded) {
      const [phase, setPhase] = useState('open');
      useEffect(() => {
        if (folded === true) {
          setPhase('closing');
          const timer = setTimeout(() => setPhase('folded'), 160);
          return () => clearTimeout(timer);
        }
        if (phase === 'open') return undefined;
        setPhase('enter');
        const timer = setTimeout(() => setPhase('open'), 180);
        return () => clearTimeout(timer);
      // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [folded]);
      return phase;
    }

    /**
     * One module page: a titled window holding exactly one module.
     *
     * It carries the two window controls — **scale** (75/85/100/115/130 %) and
     * **fold** — in its bar at the top right, where they have always been. Both
     * are per page and remembered.
     *
     * The fold is animated on `transform`/`opacity` only, so no frame of the
     * animation triggers layout; the body is `display:none` once the veil has
     * faded, which is what keeps folding a 500-row library instant instead of a
     * visible stall. The body scrolls on its own, so a wheel over the page reaches
     * every row instead of stopping at a clipped edge.
     *
     * `data-page` identifies the page, so a test can address the page rather than
     * a module that happens to share a label with another.
     */
    function Page(props) {
      const { id, title, hint, scale, folded, onZoom, onReset, onToggleFold, t, children } = props;
      const phase = useFoldPhase(folded);

      return h(
        'section',
        {
          className: 'brm-page',
          style: { maxWidth: Math.round(scale * 100) + '%' },
          'data-page': id,
          'data-folded': phase === 'folded' ? 'true' : 'false',
          'data-veiled': phase === 'closing' ? 'true' : 'false',
          'data-scale': String(Math.round(scale * 100)),
        },
        h(
          'div',
          { className: 'brm-page-bar' },
          h('h3', { className: 'brm-page-title' }, title),
          h(ScaleControls, { scope: 'page', scale, folded, onZoom, onReset, onToggleFold, t }),
        ),
        hint ? h('header', { className: 'brm-page-head' }, h('p', null, hint)) : null,
        h('div', { className: 'brm-page-body' }, children),
      );
    }

    /**
     * A foldable, scalable **block of content** inside a page.
     *
     * Pages fold as a whole; this folds one part of a page — the collection list in
     * the library, or the detail a collection opens into — without touching the
     * rest of the page. Same two controls, same animation discipline, its own
     * remembered state (`BLOCK_SCALE_KEY` / `BLOCK_FOLD_KEY`), and its own scroll
     * area so a long list stays reachable by the wheel.
     */
    function FoldBlock(props) {
      const { id, title, scale, folded, onZoom, onReset, onToggleFold, t, children } = props;
      const phase = useFoldPhase(folded);
      return h(
        'section',
        {
          className: 'brm-block',
          style: { maxWidth: Math.round(scale * 100) + '%' },
          'data-block': id,
          'data-folded': phase === 'folded' ? 'true' : 'false',
          'data-veiled': phase === 'closing' ? 'true' : 'false',
          'data-scale': String(Math.round(scale * 100)),
        },
        h(
          'div',
          { className: 'brm-block-bar' },
          h('h4', { className: 'brm-block-title' }, title),
          h(ScaleControls, { scope: 'block', scale, folded, onZoom, onReset, onToggleFold, t }),
        ),
        h('div', { className: 'brm-block-body' }, children),
      );
    }

    /**
     * The searchable citation-style picker (R4). It lists built-in styles, local
     * CSL files, EndNote `.ens` files and the official CSL repository in one
     * list, and it says outright when an EndNote style has no CSL counterpart —
     * a pick never claims a match that does not exist.
     */
    function StylePicker(props) {
      const { connection, t, value, onChange } = props;
      const [query, setQuery] = useState('');
      const [open, setOpen] = useState(false);
      const [chosen, setChosen] = useState(null);
      const styles = useAsync((payload) => rpc(connection, 'styles', payload), [connection]);

      // One live search across the official CSL repository and EndNote's online
      // style finder: the backend does the matching, so the whole 10,869-style
      // index is reachable rather than a fixed window of 400. Typing is debounced;
      // an empty box shows the built-ins plus the top of the repository.
      useEffect(() => {
        const queryText = query.trim();
        const timer = setTimeout(() => {
          styles.run(queryText === '' ? { limit: 60 } : { query: queryText, limit: 60 });
        }, queryText === '' ? 0 : 300);
        return () => clearTimeout(timer);
      }, [query, styles.run]);

      const rows = (styles.data && styles.data.catalog) || [];
      const matches = rows.slice(0, 60);

      // What a row renders as. The catalog states it as `value`, because a row is
      // not always a style of its own: an EndNote `.ens` renders with the CSL
      // style it matched, and a row with no match has an empty value and cannot
      // be picked at all. Rows written before that field existed fall back to the
      // built-in/CSL split, so a stale catalog still behaves.
      const valueOf = (row) => (typeof row.value === 'string'
        ? row.value
        : (row.source === 'builtin' ? row.id : (row.slug ? `csl:${row.slug}` : '')));
      const selected = rows.find((row) => row.id === value || valueOf(row) === value);
      // The filtered window is small, so the picked style may leave it; remember
      // its title so the closed picker keeps showing the name, not the raw slug.
      const label = (chosen !== null && chosen.value === value)
        ? chosen.title
        : (selected ? selected.title : (value === '' ? '' : value));

      const tagOf = (row) => {
        if (row.source === 'builtin') return t('format.sourceBuiltin');
        if (row.source === 'local') return t('format.sourceLocal');
        if (row.source === 'ens') return t('format.sourceEn');
        if (row.source === 'ens-web') return t('format.sourceEnsWeb');
        return t('format.sourceCsl');
      };

      return h(
        'div',
        { className: 'brm-picker' },
        h('input', {
          type: 'text',
          value: open ? query : label,
          placeholder: t('format.styleSearch'),
          'aria-label': t('format.style'),
          onFocus: () => { setOpen(true); setQuery(''); },
          onBlur: () => { setTimeout(() => setOpen(false), 150); },
          onChange: (e) => { setQuery(e.target.value); setOpen(true); },
        }),
        styles.busy === true ? h('div', { className: 'brm-picker-sub' }, t('common.loading')) : null,
        open === true
          ? h('div', { className: 'brm-picker-list' },
            matches.length === 0
              ? h('div', { className: 'brm-picker-item', style: { cursor: 'default' } }, t('common.empty'))
              : matches.map((row) => {
                const rowValue = valueOf(row);
                // A style with nothing to render cannot be picked: leaving it
                // enabled would send an empty style and silently fall back.
                const unusable = rowValue === '';
                return h('button', {
                  key: `${row.source}:${row.id || row.slug}:${row.file || ''}`,
                  type: 'button',
                  className: 'brm-picker-item',
                  disabled: unusable,
                  'data-unusable': unusable ? 'true' : 'false',
                  'data-selected': rowValue === value && !unusable ? 'true' : 'false',
                  onMouseDown: (event) => { if (event && typeof event.preventDefault === 'function') event.preventDefault(); },
                  onClick: () => { if (unusable) return; onChange(rowValue); setChosen({ value: rowValue, title: row.title || row.slug || row.id }); setOpen(false); },
                },
                h('span', { className: 'brm-tag' }, tagOf(row)),
                h('span', null, row.title || row.slug || row.id),
                unusable
                  ? h('span', { className: 'brm-picker-sub' }, ` — ${t('format.noCsl')}`)
                  : null,
                !unusable && row.score !== undefined && row.source === 'ens'
                  ? h('span', { className: 'brm-picker-sub' }, ` · ${Math.round(row.score * 100)}%`)
                  : null);
              }))
          : null,
      );
    }

    /**
     * A plain option list with a popup the panel fully controls.
     *
     * It replaces the native `<select>` for the same job — same option data, same
     * `onChange(value)`, same disabled behaviour — because the popup a native
     * select draws belongs to the browser: it can be recoloured at best, never
     * blurred or given the panel's border and shadow. This one paints with the
     * shared `--brm-pop` surface, so it cannot come back white on a dark theme.
     *
     * Keys: Escape closes, Enter/Space opens or picks, Arrow keys move the cursor.
     */
    function Select(props) {
      const { id, t, value, onChange, options, disabled } = props;
      const [open, setOpen] = useState(false);
      const [cursor, setCursor] = useState(-1);
      const box = useRef(null);

      useEffect(() => {
        if (open !== true || typeof document === 'undefined') return undefined;
        const handler = (event) => {
          const node = box.current;
          if (node && event && event.target && typeof node.contains === 'function' && !node.contains(event.target)) {
            setOpen(false);
          }
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
      }, [open]);

      const list = options || [];
      const current = list.filter((option) => option.value === value)[0];
      const label = current
        ? current.label
        : (list.length > 0 ? t('select.choose') : t('select.none'));

      const close = () => { setOpen(false); setCursor(-1); };
      const choose = (option) => { onChange(option.value); close(); };

      const onKeyDown = (event) => {
        const key = event && event.key;
        if (key === 'Escape') { close(); return; }
        if (key === 'Enter' || key === ' ' || key === 'Spacebar') {
          if (event && typeof event.preventDefault === 'function') event.preventDefault();
          if (open === true && cursor >= 0 && list[cursor]) choose(list[cursor]);
          else setOpen(open !== true);
          return;
        }
        if (key !== 'ArrowDown' && key !== 'ArrowUp') return;
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        if (open !== true) { setOpen(true); setCursor(0); return; }
        const step = key === 'ArrowDown' ? 1 : -1;
        setCursor((previous) => (((previous < 0 ? 0 : previous) + step + list.length) % list.length));
      };

      return h(
        'div',
        { className: 'brm-select', ref: box, 'data-select': id || '' },
        h(
          'button',
          {
            type: 'button',
            className: 'brm-select-btn',
            disabled: disabled === true,
            'aria-haspopup': 'listbox',
            'aria-expanded': open === true ? 'true' : 'false',
            'aria-label': t('select.choose'),
            onClick: () => (open === true ? close() : setOpen(true)),
            onKeyDown,
          },
          h('span', { className: 'brm-select-value' }, label),
          h('span', { className: 'brm-select-caret', 'aria-hidden': true }, open === true ? '▴' : '▾'),
        ),
        open === true
          ? h('div', { className: 'brm-pop', role: 'listbox' },
            list.length === 0
              ? h('div', { className: 'brm-pop-head' }, t('select.none'))
              : list.map((option, index) => h('button', {
                key: `${option.value}`,
                type: 'button',
                role: 'option',
                className: 'brm-pop-item',
                disabled: option.disabled === true,
                'data-select-item': option.value,
                'data-selected': option.value === value ? 'true' : 'false',
                'data-disabled': option.disabled === true ? 'true' : 'false',
                'data-cursor': index === cursor ? 'true' : 'false',
                'aria-selected': option.value === value ? 'true' : 'false',
                'aria-disabled': option.disabled === true ? 'true' : 'false',
                onMouseEnter: () => setCursor(index),
                onClick: () => (option.disabled === true ? undefined : choose(option)),
              }, h('span', { className: 'brm-pop-label' }, option.label))))
          : null,
      );
    }

    /** R2: a determinate progress strip for the one-click verification. */
    function Progress(props) {
      const { value, label } = props;
      const percent = Math.max(0, Math.min(100, Math.round(value * 100)));
      return h(
        'div',
        { className: 'brm-progress' },
        h('div', { className: 'brm-progress-track' },
          h('div', { className: 'brm-progress-fill', style: { width: `${percent}%` } })),
        h('span', { className: 'brm-dim' }, `${label} ${percent}%`),
      );
    }

    function Field(props) {
      const { label, children } = props;
      return h('div', { className: 'brm-field' }, h('label', null, label), children);
    }

    function Button(props) {
      const { text, onClick, disabled, primary, danger } = props;
      return h(
        'button',
        {
          type: 'button',
          className: 'brm-btn',
          'data-primary': primary === true ? 'true' : 'false',
          'data-danger': danger === true ? 'true' : 'false',
          disabled: disabled === true,
          onClick,
        },
        text,
      );
    }

    /**
     * A small modal confirm: an overlay plus a dialog, closed by the backdrop,
     * Escape or the cancel button. Used for the destructive collection delete,
     * which no longer dangles as a row under the list. An error is shown inside
     * the dialog so a failed write is visible instead of hiding behind the veil.
     */
    function ConfirmDialog(props) {
      const { title, message, error, confirmLabel, cancelLabel, busy, danger, onConfirm, onCancel } = props;
      useEffect(() => {
        if (typeof document === 'undefined') return undefined;
        const onKey = (event) => {
          if (event && event.key === 'Escape' && busy !== true) onCancel();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }, [busy, onCancel]);
      return h(
        'div',
        {
          className: 'brm-overlay',
          role: 'dialog',
          'aria-modal': 'true',
          onMouseDown: (event) => { if (event && event.target === event.currentTarget && busy !== true) onCancel(); },
        },
        h('div', { className: 'brm-dialog' },
          title ? h('div', { className: 'brm-dialog-title' }, title) : null,
          message ? h('div', { className: 'brm-dialog-body' }, message) : null,
          h(ErrorLine, { error }),
          h('div', { className: 'brm-dialog-actions' },
            h(Button, { text: cancelLabel, disabled: busy === true, onClick: onCancel }),
            h(Button, { text: confirmLabel, primary: true, danger: danger === true, disabled: busy === true, onClick: onConfirm }))),
      );
    }

    function KV(props) {
      return h('div', { className: 'brm-kv' }, h('span', null, props.label), h('span', null, props.value));
    }

    /** One small run of `label: value` pairs. */
    function Grid(props) {
      return h('div', { className: 'brm-grid' }, props.children);
    }

    function Note(props) {
      return h('div', { className: props.error === true ? 'brm-err' : 'brm-note' }, props.children);
    }

    /** A definition list of yes/no capabilities; keeps "cannot" visible. */
    function CanList(props) {
      const { title, items, t } = props;
      if (!items || items.length === 0) return null;
      return h(
        'div',
        { className: 'brm-card' },
        h('h4', { style: { margin: '0 0 6px', fontSize: '13px' } }, title),
        h('ul', { className: 'brm-list' }, items.map((item, i) => h('li', { key: i }, item))),
      );
    }

    /** A compact record list. Metadata only; no attachments exist to link. */
    function RecordTable(props) {
      const { records, t } = props;
      if (!Array.isArray(records) || records.length === 0) return h('div', { className: 'brm-dim' }, t('common.empty'));
      return h(
        'div',
        { className: 'brm-scroll' },
        h(
          'table',
          { className: 'brm-table' },
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              h('th', null, 'Title'),
              h('th', null, 'Author'),
              h('th', null, 'Source'),
              h('th', null, 'Year'),
              h('th', null, 'DOI'),
            ),
          ),
          h(
            'tbody',
            null,
            records.map((record, i) => h(
              'tr',
              { key: record.id || i },
              h('td', null, record.title || t('common.none')),
              h('td', null, record.author || t('common.none')),
              h('td', null, record.container || t('common.none')),
              h('td', null, record.year || t('common.none')),
              h('td', { className: 'brm-mono' }, record.doi || t('common.none')),
            )),
          ),
        ),
      );
    }

    /**
     * A tiny async wrapper: runs `fn` once on mount and exposes
     * `{ data, error, busy, run }`, where `run` re-executes on demand.
     *
     * `fn` is re-read from a ref on every call. A memoized `run` alone would
     * keep the FIRST render's closure, so a button would send the values the
     * form held at mount (an empty textarea, the default style) instead of what
     * the user has since typed — the panel would look right and submit wrong.
     */
    function useAsync(fn, deps) {
      const [state, setState] = useState({ data: undefined, error: undefined, busy: false });
      const alive = useRef(true);
      const latest = useRef(fn);
      latest.current = fn;
      useEffect(() => () => { alive.current = false; }, []);
      const run = useCallback((...args) => {
        setState((prev) => ({ ...prev, busy: true, error: undefined }));
        return Promise.resolve()
          .then(() => latest.current(...args))
          .then((data) => {
            if (alive.current) setState({ data, error: undefined, busy: false });
            return data;
          })
          .catch((error) => {
            if (alive.current) setState({ data: undefined, error, busy: false });
            return undefined;
          });
      // eslint-disable-next-line react-hooks/exhaustive-deps
      }, deps || []);
      return { ...state, run };
    }

    /** Show an error's message, never a stack. */
    function ErrorLine(props) {
      if (!props.error) return null;
      const error = props.error;
      const details = error.details && error.details.collection ? ` (${error.details.collection})` : '';
      return h(Note, { error: true }, `${error.message || String(error)}${details}`);
    }

    /** Copy text to the clipboard and toast; degrades on non-secure contexts. */
    function copyToClipboard(text, t) {
      if (typeof text !== 'string' || text === '') return;
      const announce = () => {
        try { notify(t('common.copied')); } catch { /* no notifier */ }
      };
      const fallback = () => {
        try {
          const area = document.createElement('textarea');
          area.value = text;
          area.setAttribute('readonly', '');
          area.style.position = 'fixed';
          area.style.top = '0';
          area.style.opacity = '0';
          document.body.appendChild(area);
          area.select();
          document.execCommand('copy');
          document.body.removeChild(area);
          announce();
        } catch { /* copying is best-effort */ }
      };
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).then(announce).catch(fallback);
      } else {
        fallback();
      }
    }

    /* ------------------------------------------------------- the modules ---- */

    /**
     * Library: everything stored on this machine, plus the one-identifier
     * resolver. This is the tab that makes the `lookup`, `collection` and
     * `remove` endpoints reachable — without it a user could not resolve a
     * single DOI, open a collection, or delete one.
     */
    function LibraryModule(props) {
      const { connection, t, collections, onChanged } = props;
      const [identifier, setIdentifier] = useState('');
      const [into, setInto] = useState('');
      const [open, setOpen] = useState('');
      const [confirming, setConfirming] = useState('');

      const lookup = useAsync(
        () => rpc(connection, 'lookup', { identifier, into }),
        [connection],
      );
      const detail = useAsync(() => rpc(connection, 'collection', { name: open }), [connection]);
      const remove = useAsync(() => rpc(connection, 'remove', { name: confirming }), [connection]);

      useEffect(() => {
        if (into === '' && collections.length > 0) setInto(collections[0].name);
      }, [collections, into]);

      useEffect(() => {
        if (open !== '') detail.run();
      // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [open]);

      const runLookup = () => lookup.run().then((value) => { if (value && onChanged) onChanged(); });
      const runRemove = () => remove.run().then((value) => {
        if (value) {
          setConfirming('');
          if (open === value.name) setOpen('');
          if (onChanged) onChanged();
        }
      });

      const found = lookup.data;

      /* The collection list and the detail it opens into fold and scale on their
         own, one level below the page. They get their own remembered state, so
         folding the list leaves the detail it opened, and the page, untouched. */
      const blockZoom = useZoom(BLOCK_SCALE_KEY);
      const blockFold = useFold(BLOCK_FOLD_KEY);
      const blockProps = (id) => ({
        key: id,
        id,
        t,
        scale: blockZoom.scaleAt(id),
        folded: blockFold.isFolded(id),
        onZoom: (delta) => blockZoom.zoom(id, delta),
        onReset: () => blockZoom.reset(id),
        onToggleFold: () => blockFold.toggle(id),
      });

      return h(
        'div',
        { className: 'brm-sec' },

        h('h4', { style: { margin: '14px 0 4px', fontSize: '13px' } }, t('library.lookupTitle')),
        h('div', { className: 'brm-row' },
          h(Field, { label: t('library.identifier') },
            h('input', {
              type: 'text',
              value: identifier,
              placeholder: '10.1038/nature12373',
              onChange: (e) => setIdentifier(e.target.value),
            })),
          collections.length > 0
            ? h(Field, { label: t('library.into') },
              h(Select, {
                id: 'library-into',
                t,
                value: into,
                onChange: (value) => setInto(value),
                options: collections.map((c) => ({ value: c.name, label: `${c.name} (${c.count})` })),
              }))
            : null,
          h(Button, {
            text: t('library.lookup'),
            primary: true,
            disabled: lookup.busy || identifier.trim() === '',
            onClick: runLookup,
          })),
        lookup.busy === true ? h('div', { className: 'brm-wait' }, t('common.loading')) : null,
        h(ErrorLine, { error: lookup.error }),
        found
          ? h('div', { className: 'brm-card' },
            h(Grid, null,
              h(KV, { label: t('library.resolved'), value: found.kind }),
              h(KV, { label: t('library.sources'), value: (found.sources || []).join(', ') || t('common.none') }),
              h(KV, { label: t('library.conflicts'), value: String(found.conflicts || 0) }),
              h(KV, { label: t('library.missing'), value: (found.missing || []).join(', ') || t('common.none') })),
            h(RecordTable, { records: found.records, t }),
            found.saved
              ? h('div', { style: { marginTop: '8px' } },
                `${t('library.into')}: ${found.saved.collection} (+${found.saved.added} / ${found.saved.total})`)
              : null)
          : null,

        h(FoldBlock, Object.assign({}, blockProps('collections'), { title: t('library.collectionsTitle') }),
          collections.length === 0
            ? h(Note, null, t('library.empty'))
            : h('div', { className: 'brm-card' },
              h('table', { className: 'brm-table' }, [
                h('thead', { key: 'head' }, h('tr', null, [
                  h('th', { key: 'n' }, t('format.collection')),
                  h('th', { key: 'c' }, t('common.records')),
                  h('th', { key: 'o' }, ''),
                ])),
                h('tbody', { key: 'body' }, collections.map((c) => h('tr', { key: c.slug }, [
                  h('td', { key: 'n' }, c.name),
                  h('td', { key: 'c' }, String(c.count)),
                  h('td', { key: 'o' },
                    h(Button, {
                      key: 'open',
                      text: open === c.name ? t('common.cancel') : t('library.open'),
                      onClick: () => setOpen(open === c.name ? '' : c.name),
                    }),
                    h('button', {
                      key: 'del',
                      type: 'button',
                      className: 'brm-btn',
                      style: { marginLeft: '6px' },
                      onClick: () => setConfirming(c.name),
                    }, t('library.delete'))),
                ]))),
              ]),
              h(ErrorLine, { error: remove.error }))),

        open !== ''
          ? h(FoldBlock, Object.assign({}, blockProps('detail'), {
            title: detail.data && detail.data.name
              ? `${t('library.detailTitle')} · ${detail.data.name}`
              : t('library.detailTitle'),
          }),
            detail.busy === true ? h('div', { className: 'brm-wait' }, t('common.loading')) : null,
            h(ErrorLine, { error: detail.error }),
            detail.data
              ? h('div', null,
                h(Grid, null,
                  h(KV, { label: t('format.collection'), value: detail.data.name }),
                  h(KV, { label: t('common.records'), value: String(detail.data.count) })),
                h(RecordTable, { records: detail.data.records, t }))
              : null)
          : null,

        confirming !== ''
          ? h(ConfirmDialog, {
            title: `${t('library.deleteTitle')} · ${confirming}`,
            message: t('library.deleteConfirm'),
            error: remove.error,
            confirmLabel: t('library.delete'),
            cancelLabel: t('common.cancel'),
            danger: true,
            busy: remove.busy === true,
            onConfirm: runRemove,
            onCancel: () => setConfirming(''),
          })
          : null,
      );
    }

    /**
     * Format: pick a stored collection and a style, get the whole list back
     * reordered and re-rendered. One action, no per-entry editing.
     */
    function FormatModule(props) {
      const { connection, t, collections, onChanged, onInsert } = props;
      const [collection, setCollection] = useState('');
      const [style, setStyle] = useState('vancouver');
      const [template, setTemplate] = useState('');
      const [preview, setPreview] = useState(20);

      useEffect(() => {
        if (collection === '' && collections.length > 0) setCollection(collections[0].name);
      }, [collections, collection]);

      const result = useAsync(
        () => rpc(connection, 'format', {
          collection,
          style,
          template,
          preview: Number(preview) || 20,
        }),
        [connection],
      );

      /* Selected-entry citation: tick entries in the list and their combined
         inline citation is rendered on demand, one entry or several at once. */
      const [selected, setSelected] = useState([]);
      const cite = useAsync(
        (indices) => rpc(connection, 'citation', { collection, style, template, indices }),
        [connection],
      );
      const toggleEntry = (index) => {
        const next = selected.includes(index)
          ? selected.filter((n) => n !== index)
          : [...selected, index].sort((a, b) => a - b);
        setSelected(next);
        if (next.length === 0) return;
        cite.run(next);
      };
      /* One inline-citation output: the ticked entries' when anything is ticked,
         otherwise the whole list's — so the two never overlap on screen. */
      const inlineCitation = (cite.data && cite.data.inlineCitation)
        ? cite.data.inlineCitation
        : (result.data && result.data.inlineCitation) || '';

      /* Live preview: re-format automatically (debounced) as the style or
         template changes, once a collection is selected. The one-click button
         below stays for an explicit full run. */
      const autoRef = useRef(null);
      useEffect(() => {
        if (collection === '') return undefined;
        if (autoRef.current) clearTimeout(autoRef.current);
        autoRef.current = setTimeout(() => { result.run(); }, 450);
        return () => { if (autoRef.current) clearTimeout(autoRef.current); };
      // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [style, template, collection]);

      if (collections.length === 0) {
        return h('div', { className: 'brm-sec' }, h(Note, null, t('format.noCollections')));
      }

      return h(
        'div',
        { className: 'brm-sec' },
        h(
          'div',
          { className: 'brm-row' },
          h(Field, { label: t('format.collection') },
            h(Select, {
              id: 'format-collection',
              t,
              value: collection,
              onChange: (value) => setCollection(value),
              options: collections.map((c) => ({ value: c.name, label: `${c.name} (${c.count})` })),
            })),
          h(Field, { label: t('format.style') },
            h(StylePicker, { connection, t, value: style, onChange: setStyle })),
          h(Field, { label: t('format.preview') },
            h('input', { type: 'number', min: 1, max: 200, value: preview, onChange: (e) => setPreview(e.target.value) })),
        ),
        h(Note, null,
          t('format.styleHelp'), ' ',
          h('a', { href: 'https://www.zotero.org/styles', target: '_blank', rel: 'noreferrer' }, 'https://www.zotero.org/styles'),
          ' · ',
          h('a', { href: 'https://endnote.com/downloads/styles/', target: '_blank', rel: 'noreferrer' }, 'https://endnote.com/downloads/styles/')),
        h(Note, null, t('format.templateHelp')),
        h(Field, { label: t('format.template') },
          h('textarea', {
            className: 'brm-template-box',
            value: template,
            placeholder: t('format.templateExample'),
            onChange: (e) => setTemplate(e.target.value),
          })),
        h('div', { className: 'brm-row', style: { marginTop: '8px' } },
          h(Button, { text: t('format.run'), primary: true, disabled: result.busy || collection === '', onClick: () => result.run() })),
        result.busy === true ? h('div', { className: 'brm-wait' }, t('common.loading')) : null,
        h(ErrorLine, { error: result.error }),
        result.data
          ? h(
            'div',
            { className: 'brm-card' },
            h(Grid, null,
              h(KV, { label: t('format.style'), value: result.data.styleTitle || result.data.style }),
              h(KV, { label: t('common.records'), value: String(result.data.count) }),
              h(KV, { label: 'Kind', value: result.data.kind || t('common.none') })),
            h('div', { className: 'brm-section' },
              h('h4', { className: 'brm-section-title' }, t('format.bibliography')),
              h(Note, null, t('format.selectHint')),
              result.data.entries && result.data.entries.length > 0
                ? h('div', { className: 'brm-entry-list' },
                  result.data.entries.map((entry) => h('label', {
                    key: entry.index,
                    className: 'brm-entry-row',
                  },
                    h('input', {
                      type: 'checkbox',
                      className: 'brm-entry-check',
                      checked: selected.includes(entry.index),
                      onChange: () => toggleEntry(entry.index),
                    }),
                    h('span', { className: 'brm-entry-num' }, `[${entry.index}]`),
                    h('span', { className: 'brm-entry-text' }, entry.text))))
                : null,
              h('div', { className: 'brm-row', style: { marginTop: '8px' } },
                h(Button, { text: t('common.copy'), onClick: () => copyToClipboard(result.data.bibliography, t) }))),
            h('div', { className: 'brm-section' },
              h('h4', { className: 'brm-section-title' }, t('format.inline')),
              cite.busy === true ? h('div', { className: 'brm-wait' }, t('common.loading')) : null,
              h(ErrorLine, { error: cite.error }),
              h('div', { className: 'brm-pre' }, inlineCitation),
              h('div', { className: 'brm-row', style: { marginTop: '8px' } },
                h(Button, { text: t('common.copy'), onClick: () => copyToClipboard(inlineCitation, t) })),
              h(Note, null, t('format.inlineHint'))),
            onInsert && result.data.bibliography
              ? h('div', { style: { marginTop: '10px' } },
                h(Button, {
                  text: t('insert.draft'),
                  onClick: () => { onInsert(result.data.bibliography); notify(t('insert.done')); },
                }))
              : null,
          )
          : null,
      );
    }

    /**
     * Write stored records back out as a reference list: one numbered line per
     * record, ending in its DOI. The DOI matters — an entry that prints one is
     * verified by identifier, which is the strict verdict, while an entry that
     * does not can only be matched by title.
     * @param {object[]} records brief records from the `collection` endpoint.
     * @returns {string} the list, ready for the splitter.
     */
    function referenceLinesOf(records) {
      const list = Array.isArray(records) ? records : [];
      const bodies = list.map((record) => {
        const parts = [record.author, record.title, record.container, record.year]
          .map((value) => String(value === undefined || value === null ? '' : value).trim())
          /* A brief author already ends in a period ("Kucsko G et al."), and the
             join adds another; strip the trailing mark so the line reads once. */
          .map((value) => value.replace(/[\s.;,]+$/u, ''))
          .filter((value) => value !== '');
        if (record.doi) parts.push(`doi:${record.doi}`);
        return parts.join('. ');
      }).filter((body) => body !== '');
      return bodies.map((body, index) => `${index + 1}. ${body}`).join('\n');
    }

    /**
     * Check: verify a reference list against the authoritative sources. This is
     * the tab that serves both an AI-written draft and a manuscript's own
     * reference section.
     *
     * The list arrives one of two ways. Pasting it is still how a draft comes
     * over from outside the application. A list produced *inside* the
     * application — the references of a document the agent just wrote — is
     * normally saved as a collection first, so the box fills itself from the
     * most recently saved collection: open the page and the one-click verify is
     * already holding the right entries. Nothing is typed, and nothing is
     * silently verified before a person presses the button.
     */
    function CheckModule(props) {
      const { connection, t, onChanged, collections } = props;
      const [text, setText] = useState('');
      const [into, setInto] = useState('checked-list');
      const [limit, setLimit] = useState(25);
      const [titleSearch, setTitleSearch] = useState(true);
      const [phase, setPhase] = useState('');
      const [source, setSource] = useState('');
      const [picked, setPicked] = useState('');
      /* The latest text as rendered, so a fill that lands late can tell whether
         the box is still empty instead of overwriting what was typed into it. */
      const textRef = useRef('');
      textRef.current = text;

      const library = Array.isArray(collections) ? collections : [];
      const newest = library.slice().sort((a, b) => String(b.updatedAt || '')
        .localeCompare(String(a.updatedAt || '')))[0];
      const chosen = picked !== '' ? picked : (newest === undefined ? '' : newest.name);

      const loader = useAsync((name) => rpc(connection, 'collection', { name }), [connection]);
      /**
       * Fill the box from one stored collection, and point the save-as field at
       * that same collection: re-verifying a saved list should refresh the list
       * it came from, not quietly pile a second copy into another one.
       */
      const fillFrom = (name) => loader.run(name).then((value) => {
        if (!value || !Array.isArray(value.records) || value.records.length === 0) return;
        setText(referenceLinesOf(value.records));
        setSource(value.name || name);
        setInto(value.name || name);
      });

      const run = useAsync(
        () => rpc(connection, 'check', {
          text,
          into,
          limit: Number(limit) || 25,
          checkTitleMatches: titleSearch,
        }),
        [connection],
      );
      const recheck = useAsync(
        (identifier) => rpc(connection, 'check', { text: identifier, limit: Number(limit) || 25, checkTitleMatches: titleSearch }),
        [connection],
      );
      const detect = useAsync(() => rpc(connection, 'detect', { text }), [connection]);
      const [detected, setDetected] = useState(undefined);
      const detectFromDocument = () => detect.run().then((value) => {
        if (!value) return;
        if (value.detected === true && typeof value.referenceText === 'string' && value.referenceText.trim() !== '') {
          setText(value.referenceText);
          setSource('');
        }
        setDetected(value);
      });

      const start = () => {
        setPhase(t('check.progressSplitting'));
        const timer = setTimeout(() => setPhase(t('check.progressChecking')), 350);
        return run.run()
          .then((value) => { if (value && onChanged) onChanged(); })
          .finally(() => { clearTimeout(timer); setPhase(''); });
      };

      /* Fill from the most recently saved collection, once per mount, and only
         while the box is still empty. Opening the page after a document was
         written is the case this serves: the entries are already on screen. */
      const filled = useRef(false);
      useEffect(() => {
        if (filled.current === true) return;
        if (newest === undefined) return;
        filled.current = true;
        if (textRef.current.trim() === '') fillFrom(newest.name);
      // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [newest === undefined ? '' : newest.name]);

      const busy = run.busy || recheck.busy;
      const value = recheck.data || run.data;
      const summary = (value && value.summary) || undefined;
      const done = (value && value.count) || 0;
      const total = (summary && summary.total) || done;
      const progress = recheck.busy ? 0.5 : (phase === t('check.progressChecking') ? 0.7 : (run.busy ? 0.35 : 1));
      const outcomes = (value && value.outcomes) || [];

      const statusLabel = (status) => {
        if (status === 'verified') return t('check.statusVerified');
        if (status === 'matched') return t('check.statusMatched');
        if (status === 'dead-doi') return t('check.statusDead');
        if (status === 'unverifiable') return t('check.statusUnverifiable');
        return t('check.statusUnmatched');
      };

      return h(
        'div',
        { className: 'brm-sec' },
        library.length > 0
          ? h(
            'div',
            { className: 'brm-row', style: { marginBottom: '4px' } },
            h(Field, { label: t('check.fromLibrary') },
              h(Select, {
                id: 'check-source',
                t,
                value: chosen,
                onChange: (next) => { setPicked(next); fillFrom(next); },
                options: library.map((entry) => ({
                  value: entry.name,
                  label: `${entry.name} (${entry.count})`,
                })),
              })),
            text.trim() !== ''
              ? h(Button, {
                text: t('check.clearBox'),
                onClick: () => { setText(''); setSource(''); },
              })
              : null,
          )
          : null,
        source !== ''
          ? h(Note, null, `${t('check.loadedFrom')}: ${source}`)
          : null,
        h(ErrorLine, { error: loader.error }),
        h(Field, { label: t('check.text') },
          h('textarea', {
            className: 'brm-textarea',
            rows: 10,
            value: text,
            placeholder: t('check.placeholder'),
            onChange: (e) => setText(e.target.value),
          })),
        detected
          ? h(Note, null, `${t('check.detectedFrom')}: ${detected.count}`)
          : null,
        h(ErrorLine, { error: detect.error }),
        h(
          'div',
          { className: 'brm-row', style: { marginTop: '10px' } },
          h(Field, { label: t('check.saveAs') },
            h('input', { type: 'text', value: into, onChange: (e) => setInto(e.target.value) })),
          h(Field, { label: t('check.limit') },
            h('input', { type: 'number', min: 0, max: 500, value: limit, onChange: (e) => setLimit(e.target.value) })),
          h(Field, { label: t('check.titleSearch') },
            h('label', { className: 'brm-check' },
              h('input', { type: 'checkbox', checked: titleSearch, onChange: (e) => setTitleSearch(e.target.checked) }))),
        ),
        h(
          'div',
          { className: 'brm-row' },
          h(Button, {
            text: t('check.detect'),
            disabled: busy || detect.busy || text.trim() === '',
            onClick: detectFromDocument,
          }),
          h(Button, {
            text: t('check.run'),
            primary: true,
            disabled: busy || text.trim() === '',
            onClick: start,
          }),
        ),
        busy ? h(Progress, { value: progress, label: phase || t('common.loading') }) : null,
        h(ErrorLine, { error: run.error }),
        h(ErrorLine, { error: recheck.error }),

        summary
          ? h(
            'div',
            { className: 'brm-card' },
            h(Grid, null,
              h(KV, { label: t('check.records'), value: String(summary.total) }),
              h(KV, { label: t('check.verified'), value: String(summary.verified) }),
              h(KV, { label: t('check.matched'), value: String(summary.matched) }),
              h(KV, { label: t('check.deadDoi'), value: String(summary.deadDoi) }),
              h(KV, { label: t('check.unverifiable'), value: String(summary.unverifiable) }),
              h(KV, { label: t('check.unmatched'), value: String(summary.unmatched) }),
              h(KV, { label: t('check.skipped'), value: String(summary.skipped) })),
            summary.deadDoi > 0 ? h(Note, { error: true }, t('check.deadTitle')) : null,
            summary.unverifiable > 0 ? h(Note, null, t('check.unverifiableTitle')) : null,
            value.saved
              ? h('div', { style: { marginTop: '8px' } },
                `${t('check.saveAs')}: ${value.saved.collection} (+${value.saved.added} / ${value.saved.total})`)
              : null,
          )
          : null,

        outcomes.length > 0
          ? h('div', { className: 'brm-card' }, [
            h('h4', { key: 'h', style: { margin: '0 0 6px', fontSize: '13px' } }, t('check.records')),
            h('div', { key: 'b', className: 'brm-scroll' }, h('table', { className: 'brm-table' }, [
              h('thead', { key: 'head' }, h('tr', null, [
                h('th', { key: 's' }, ''),
                h('th', { key: 't' }, 'Title'),
                h('th', { key: 'd' }, 'DOI'),
                h('th', { key: 'n' }, 'Note'),
                h('th', { key: 'r' }, ''),
              ])),
              h('tbody', { key: 'body' }, outcomes.map((outcome, i) => h('tr', { key: outcome.id || i }, [
                h('td', { key: 's' },
                  h('span', {
                    key: 'p',
                    className: 'brm-pill',
                    'data-status': outcome.status,
                  }, statusLabel(outcome.status))),
                h('td', { key: 't' }, outcome.title || (outcome.raw ? String(outcome.raw).slice(0, 90) : t('common.none'))),
                h('td', { key: 'd', className: 'brm-mono' }, outcome.DOI || t('common.none')),
                h('td', { key: 'n' }, outcome.note || (outcome.score !== undefined ? String(outcome.score) : t('common.none'))),
                h('td', { key: 'r' },
                  outcome.DOI
                    ? h(Button, {
                      text: t('check.recheck'),
                      disabled: recheck.busy,
                      onClick: () => recheck.run(outcome.DOI),
                    })
                    : null),
              ]))),
            ])),
            h(Note, { key: 'f' }, t('check.thenFormat')),
          ])
          : null,
      );
    }

    /**
     * Zotero branch. Reads only; states the one prerequisite it cannot satisfy
     * itself (the user must enable the local API) and the writes it will not do.
     */
    function ZoteroModule(props) {
      const { connection, t, onChanged, prefill, collections: storedCollections } = props;
      const [collection, setCollection] = useState('');
      const [query, setQuery] = useState('');
      const [limit, setLimit] = useState(200);
      const [into, setInto] = useState(prefill || 'zotero-import');
      const [writeCollection, setWriteCollection] = useState('');
      const [writeSource, setWriteSource] = useState('');

      const status = useAsync(() => rpc(connection, 'zoteroStatus'), [connection]);
      useEffect(() => { status.run(); }, [status.run]);

      const collections = useAsync(() => rpc(connection, 'zoteroCollections'), [connection]);
      useEffect(() => { if (status.data && status.data.available === true) collections.run(); }, [status.data, collections.run]);

      const read = useAsync(
        () => rpc(connection, 'zoteroRead', {
          collection, query, limit: Number(limit) || 200, into,
        }),
        [connection],
      );

      const authorize = useAsync(() => rpc(connection, 'zoteroAuthorize', {}), [connection]);
      const forget = useAsync(() => rpc(connection, 'zoteroForget', {}), [connection]);
      const write = useAsync(
        (payload) => rpc(connection, 'zoteroWrite', payload),
        [connection],
      );

      const s = status.data || {};
      const list = (collections.data && collections.data.collections) || [];
      const authorized = s.authorized === true;

      const refreshStatus = () => status.run();

      return h(
        'div',
        { className: 'brm-sec' },
        h('h3', null, t('zotero.statusTitle')),
        h(
          'div',
          { className: 'brm-card' },
          h(Grid, null,
            h(KV, { label: t('zotero.running'), value: s.running === true ? '✓' : t('common.none') }),
            h(KV, { label: t('zotero.available'), value: s.available === true ? '✓' : t('common.none') }),
            h(KV, { label: t('zotero.version'), value: s.version || t('common.none') }),
            h(KV, { label: t('zotero.items'), value: s.items === undefined ? t('common.none') : String(s.items) })),
          s.available !== true ? h(Note, { error: true }, t('zotero.remedy')) : null,
          h('div', { className: 'brm-row', style: { marginTop: '10px', marginBottom: 0 } },
            h(Button, { text: t('common.refresh'), disabled: status.busy, onClick: () => { status.run(); if (s.available === true) collections.run(); } })),
        ),

        list.length > 0
          ? h('div', { className: 'brm-card' }, [
            h('h4', { key: 'h', style: { margin: '0 0 6px', fontSize: '13px' } }, t('zotero.collectionsTitle')),
            h('div', { key: 'b', className: 'brm-scroll' }, h('table', { className: 'brm-table' }, [
              h('thead', { key: 'head' }, h('tr', null, [
                h('th', { key: 'n' }, 'Name'),
                h('th', { key: 'c' }, t('common.records')),
              ])),
              h('tbody', { key: 'body' }, list.map((c) => h('tr', { key: c.key }, [
                h('td', { key: 'n' }, c.name || c.key),
                h('td', { key: 'c' }, String(c.items)),
              ]))),
            ])),
          ])
          : null,

        h('h3', { style: { marginTop: '18px' } }, t('zotero.readTitle')),
        h(
          'div',
          { className: 'brm-row' },
          h(Field, { label: t('zotero.collection') },
            h(Select, {
              id: 'zotero-read-collection',
              t,
              value: collection,
              onChange: (value) => setCollection(value),
              options: [{ value: '', label: t('zotero.wholeLibrary') }]
                .concat(list.map((c) => ({ value: c.key, label: `${c.name} (${c.items})` }))),
            })),
          h(Field, { label: t('zotero.query') },
            h('input', { type: 'text', value: query, onChange: (e) => setQuery(e.target.value) })),
          h(Field, { label: t('zotero.limit') },
            h('input', { type: 'number', min: 1, max: 5000, value: limit, onChange: (e) => setLimit(e.target.value) })),
          h(Field, { label: t('zotero.into') },
            h('input', { type: 'text', value: into, onChange: (e) => setInto(e.target.value) })),
          h(Button, {
            text: t('zotero.read'),
            primary: true,
            disabled: read.busy || s.available !== true,
            onClick: () => read.run().then((value) => { if (value && onChanged) onChanged(); }),
          }),
        ),
        read.busy === true ? h('div', { className: 'brm-wait' }, t('common.loading')) : null,
        h(ErrorLine, { error: read.error }),
        read.data
          ? h('div', null, [
            h(Grid, { key: 'g' }, [
              h(KV, { key: 'r', label: t('common.records'), value: String(read.data.returned) }),
              h(KV, { key: 't', label: 'Total', value: String(read.data.total) }),
              h(KV, { key: 's', label: 'Skipped', value: String(read.data.skipped) }),
              read.data.saved
                ? h(KV, { key: 'i', label: t('zotero.into'), value: `${read.data.saved.collection} (+${read.data.saved.added})` })
                : null,
            ]),
          ])
          : null,

        h(CanList, { title: t('zotero.canTitle'), items: [t('zotero.can1'), t('zotero.can2'), t('zotero.can3'), t('zotero.can4')] }),

        /* R5: write the agent's records back into the user's Zotero library. The
           key comes from a single dialog in Zotero; "Always Allow" makes it
           persistent, so later writes need no prompt. */
        h('h3', { style: { marginTop: '18px' } }, t('zotero.writeTitle')),
        h(Note, null, t('zotero.writeHint')),
        h(
          'div',
          { className: 'brm-row' },
          h(Field, { label: t('zotero.writeTarget') },
            h(Select, {
              id: 'zotero-write-target',
              t,
              value: writeCollection,
              onChange: (value) => setWriteCollection(value),
              options: [{ value: '', label: t('zotero.wholeLibrary') }]
                .concat(list.map((c) => ({ value: c.key, label: c.name }))),
            })),
          authorized
            ? h(Button, { text: t('zotero.forget'), onClick: () => forget.run().then(refreshStatus) })
            : h(Button, {
              text: t('zotero.authorize'),
              primary: true,
              disabled: authorize.busy || s.available !== true,
              onClick: () => authorize.run().then(refreshStatus),
            }),
        ),
        h('div', { className: 'brm-row' },
          h(KV, {
            label: t('zotero.authorized'),
            value: authorized ? t('zotero.authorizedYes') : t('zotero.notAuthorized'),
          })),
        h(Field, { label: t('zotero.writeSource') },
          h(Select, {
            id: 'zotero-write-source',
            t,
            value: writeSource,
            onChange: (value) => setWriteSource(value),
            options: (Array.isArray(storedCollections) ? storedCollections : [])
              .map((c) => ({ value: c.name, label: `${c.name} (${c.count})` })),
          })),
        h('div', { className: 'brm-row' },
          h(Button, {
            text: t('zotero.writeRun'),
            primary: true,
            disabled: write.busy || writeSource === '',
            onClick: () => write.run({ collection: writeSource, targetCollection: writeCollection })
              .then((v) => { if (v) notify(t('toast.written').replace('{n}', String(v.written))); }),
          })),
        authorize.busy === true ? h('div', { className: 'brm-wait' }, t('zotero.authorizeWait')) : null,
        h(ErrorLine, { error: authorize.error }),
        h(ErrorLine, { error: forget.error }),
        h(ErrorLine, { error: write.error }),
        write.data
          ? h('div', { className: 'brm-card' },
            h(Grid, null,
              h(KV, { label: t('zotero.writtenOf'), value: `${write.data.written} / ${write.data.total}` }),
              h(KV, { label: t('zotero.writeFailed'), value: String(write.data.failed) }),
              h(KV, { label: 'Remembered', value: write.data.remembered === true ? '✓' : t('common.none') })),
            write.data.failedDetail && write.data.failedDetail.length > 0
              ? h('div', { className: 'brm-pre', style: { marginTop: '8px' } },
                write.data.failedDetail.map((d) => `#${d.index}: ${d.message}`).join('\n'))
              : null)
          : null,
      );
    }

    /**
     * EndNote branch. EndNote has no local API, so this branch reads the library
     * file itself and says exactly that — no real-time connection is implied.
     */
    function EndNoteModule(props) {
      const { connection, t, onChanged, prefill } = props;
      const [library, setLibrary] = useState('');
      const [query, setQuery] = useState('');
      const [limit, setLimit] = useState(200);
      const [into, setInto] = useState(prefill || 'endnote-import');
      const [trashed, setTrashed] = useState(false);

      const libraries = useAsync(() => rpc(connection, 'endnoteLibraries'), [connection]);
      useEffect(() => { libraries.run(); }, [libraries.run]);

      const read = useAsync(
        () => rpc(connection, 'endnoteRead', {
          library, query, limit: Number(limit) || 200, into, includeTrashed: trashed,
        }),
        [connection],
      );

      const list = (libraries.data && libraries.data.libraries) || [];
      useEffect(() => {
        if (library === '' && list.length > 0) {
          const best = list.find((item) => item.readable === true) || list[0];
          setLibrary(best.file);
        }
      }, [list, library]);

      if (list.length === 0 && libraries.data !== undefined) {
        return h('div', { className: 'brm-sec' }, h('h3', null, t('tabs.endnote')), h(Note, null, t('endnote.noLibraries')));
      }

      return h(
        'div',
        { className: 'brm-sec' },
        h(
          'div',
          { className: 'brm-card' },
          h('div', { className: 'brm-scroll' }, h('table', { className: 'brm-table' }, [
            h('thead', { key: 'head' }, h('tr', null, [
              h('th', { key: 'n' }, t('endnote.library')),
              h('th', { key: 'r' }, t('endnote.records')),
              h('th', { key: 'd' }, t('endnote.withDoi')),
              h('th', { key: 's' }, t('endnote.source')),
            ])),
            h('tbody', { key: 'body' }, list.map((item) => h('tr', { key: item.file }, [
              h('td', { key: 'n' }, [
                h('div', { key: 'name' }, item.name),
                h('div', { key: 'path', className: 'brm-mono brm-dim' }, item.file),
                item.readable !== true ? h('div', { key: 'err', className: 'brm-dim' }, item.error || 'unreadable') : null,
              ]),
              h('td', { key: 'r' }, item.readable === true ? String(item.records) : t('common.none')),
              h('td', { key: 'd' }, item.readable === true ? String(item.withDoi || 0) : t('common.none')),
              h('td', { key: 's' }, item.source === 'shadow'
                ? h('span', { className: 'brm-pill' }, t('endnote.shadow'))
                : h('span', { className: 'brm-pill' }, t('endnote.libraryFile'))),
            ]))),
          ])),
          h('div', { className: 'brm-row', style: { marginTop: '10px', marginBottom: 0 } },
            h(Button, { text: t('common.refresh'), disabled: libraries.busy, onClick: () => libraries.run() })),
        ),

        h('h3', { style: { marginTop: '18px' } }, t('endnote.readTitle')),
        h(
          'div',
          { className: 'brm-row' },
          h(Field, { label: t('endnote.library') },
            h(Select, {
              id: 'endnote-library',
              t,
              value: library,
              onChange: (value) => setLibrary(value),
              options: list.map((item) => ({
                value: item.file,
                label: `${item.name} (${item.readable === true ? item.records : '—'})`,
                disabled: item.readable !== true,
              })),
            })),
          h(Field, { label: t('endnote.query') },
            h('input', { type: 'text', value: query, onChange: (e) => setQuery(e.target.value) })),
          h(Field, { label: t('endnote.limit') },
            h('input', { type: 'number', min: 1, max: 5000, value: limit, onChange: (e) => setLimit(e.target.value) })),
          h(Field, { label: t('endnote.into') },
            h('input', { type: 'text', value: into, onChange: (e) => setInto(e.target.value) })),
          h(Field, { label: ' ' },
            h('label', { className: 'brm-check' },
              h('input', { type: 'checkbox', checked: trashed, onChange: (e) => setTrashed(e.target.checked) }),
              ' ' + t('endnote.includeTrashed'))),
          h(Button, {
            text: t('endnote.read'),
            primary: true,
            disabled: read.busy || library === '',
            onClick: () => read.run().then((value) => { if (value && onChanged) onChanged(); }),
          }),
        ),
        read.busy === true ? h('div', { className: 'brm-wait' }, t('common.loading')) : null,
        h(ErrorLine, { error: read.error }),
        read.data
          ? h('div', null, [
            h(Grid, { key: 'g' }, [
              h(KV, { key: 'r', label: t('common.records'), value: String(read.data.returned) }),
              h(KV, { key: 't', label: 'Total', value: String(read.data.total) }),
              h(KV, { key: 's', label: 'Skipped', value: String(read.data.skipped) }),
              read.data.saved
                ? h(KV, { key: 'i', label: t('endnote.into'), value: `${read.data.saved.collection} (+${read.data.saved.added})` })
                : null,
            ]),
          ])
          : null,

        h(CanList, { title: t('endnote.canTitle'), items: [t('endnote.can1'), t('endnote.can2'), t('endnote.can3'), t('endnote.can4')] }),
      );
    }

    /** Sync status: one button that re-reads both sides' reachability. */
    function SyncModule(props) {
      const { connection, t } = props;
      const status = useAsync(() => rpc(connection, 'syncStatus'), [connection]);
      useEffect(() => { status.run(); }, [status.run]);

      const data = status.data;
      return h(
        'div',
        { className: 'brm-sec' },
        h('div', { className: 'brm-row' },
          h(Button, { text: t('sync.refresh'), primary: true, disabled: status.busy, onClick: () => status.run() })),
        status.busy === true ? h('div', { className: 'brm-wait' }, t('common.loading')) : null,
        h(ErrorLine, { error: status.error }),
        data
          ? h('div', null,
            h('div', { className: 'brm-card' },
              h(Grid, null, h(KV, { label: t('sync.direction'), value: data.direction || t('sync.readonly') })),
              h('p', { className: 'brm-dim', style: { margin: '8px 0 0' } }, data.note || '')),

            h('div', { className: 'brm-card' },
              h('h4', { style: { margin: '0 0 6px', fontSize: '13px' } }, t('sync.zotero')),
              h(Grid, null,
                h(KV, { label: t('zotero.running'), value: data.zotero.running ? '✓' : t('common.none') }),
                h(KV, { label: t('zotero.available'), value: data.zotero.available ? '✓' : t('common.none') }),
                h(KV, { label: t('zotero.version'), value: data.zotero.version || t('common.none') }),
                h(KV, { label: t('zotero.items'), value: data.zotero.items === undefined ? t('common.none') : String(data.zotero.items) }),
                h(KV, { label: t('sync.writable'), value: data.zotero.writable === true ? '✓' : t('common.none') })),
              data.zotero.remedy ? h(Note, { error: true }, data.zotero.remedy) : null),

            h('div', { className: 'brm-card' },
              h('h4', { style: { margin: '0 0 6px', fontSize: '13px' } }, t('sync.endnote')),
              h(Grid, null,
                h(KV, { label: t('endnote.library'), value: String(data.endnote.libraries) }),
                h(KV, { label: 'Readable', value: String(data.endnote.readable) }),
                h(KV, { label: t('endnote.records'), value: String(data.endnote.records) }),
                h(KV, { label: t('sync.withDoi'), value: String(data.endnote.withDoi) }),
                h(KV, { label: t('sync.lockedFallback'), value: String(data.endnote.lockedFallback) }))),

            h('div', { className: 'brm-card' },
              h('h4', { style: { margin: '0 0 6px', fontSize: '13px' } }, t('sync.local')),
              h(Grid, null,
                h(KV, { label: t('sync.collections'), value: String(data.local.collections) })),
              h('div', { className: 'brm-mono brm-dim', style: { marginTop: '6px' } }, data.local.dataDir || '')))
          : null,
      );
    }

    /** Format an ISO timestamp as `YYYY/M/D HH:mm`, or blank. */
    function formatModified(iso) {
      if (typeof iso !== 'string' || iso === '') return '';
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      const pad = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }

    /** Split a path into navigable crumbs for the address bar. */
    function breadcrumbOf(current) {
      if (current === '') return [];
      const sep = current.includes('\\') ? '\\' : '/';
      const parts = current.split(/[\\/]+/).filter((part) => part !== '');
      const crumbs = [];
      if (parts.length > 0 && /^[A-Za-z]:$/.test(parts[0])) {
        const root = parts[0] + sep;
        crumbs.push({ label: root, path: root });
        let acc = root;
        for (let i = 1; i < parts.length; i += 1) {
          acc = acc + sep + parts[i];
          crumbs.push({ label: parts[i], path: acc });
        }
        return crumbs;
      }
      let acc = '';
      for (const part of parts) {
        acc = acc + sep + part;
        crumbs.push({ label: part, path: acc });
      }
      return crumbs;
    }

    /** A modal folder browser for the export location, in the shape of a
     *  Windows Explorer dialog: a navigation pane, a breadcrumb bar, a column
     *  list and a footer holding the folder field and the actions. */
    function FolderPicker(props) {
      const { connection, t, initial, onPick, onClose } = props;
      const [current, setCurrent] = useState(typeof initial === 'string' && initial !== '' ? initial : '');
      const [typed, setTyped] = useState(current);
      const listing = useAsync((path) => rpc(connection, 'listDirectory', { path: path ?? '' }), [connection]);
      const home = useAsync(() => rpc(connection, 'homeDirectories'), [connection]);
      const drives = useAsync(() => rpc(connection, 'listDirectory', { path: '' }), [connection]);

      useEffect(() => { listing.run(current); }, [listing.run, current]);
      useEffect(() => { home.run(); }, [home.run]);
      useEffect(() => { drives.run(); }, [drives.run]);
      useEffect(() => { setTyped(current); }, [current]);
      useEffect(() => {
        if (typeof document === 'undefined') return undefined;
        const onKey = (event) => { if (event && event.key === 'Escape') onClose(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }, [onClose]);

      const data = listing.data;
      const dirs = data && Array.isArray(data.dirs) ? data.dirs : [];
      const selectable = data && typeof data.path === 'string' && data.path !== '';
      const canGoUp = selectable && typeof data.parent === 'string' && data.parent !== '';
      const goUp = () => { if (canGoUp) setCurrent(data.parent); };
      const go = () => {
        const value = (typed || '').trim();
        if (value !== '') setCurrent(value);
      };
      const homeLabel = (key) => {
        const label = t('folder.' + key);
        return label === 'folder.' + key ? key : label;
      };
      const crumbs = breadcrumbOf(current);
      const crumbNodes = [];
      if (crumbs.length === 0) {
        crumbNodes.push(h('span', { key: 'root', className: 'brm-folder-crumb', style: { opacity: 0.75 } }, t('folder.home')));
      } else {
        crumbs.forEach((crumb, index) => {
          if (index > 0) crumbNodes.push(h('span', { key: 'sep' + index, className: 'brm-folder-sep' }, '›'));
          crumbNodes.push(h('button', {
            key: 'crumb' + index,
            type: 'button',
            className: 'brm-folder-crumb',
            disabled: index === crumbs.length - 1,
            onClick: () => setCurrent(crumb.path),
          }, crumb.label));
        });
      }
      const homeLocations = home.data && Array.isArray(home.data.locations) ? home.data.locations : [];
      const driveDirs = drives.data && Array.isArray(drives.data.dirs) ? drives.data.dirs : [];

      return h('div', {
        className: 'brm-overlay',
        role: 'dialog',
        'aria-modal': 'true',
        onMouseDown: (event) => { if (event && event.target === event.currentTarget) onClose(); },
      },
        h('div', { className: 'brm-folder-dialog' },
          h('div', { className: 'brm-folder-head' },
            h('span', { className: 'brm-folder-title' }, t('folder.title')),
            h('button', { type: 'button', className: 'brm-folder-back', onClick: onClose, 'aria-label': t('common.close') }, '×')),
          h('div', { className: 'brm-folder-nav' },
            h('button', { type: 'button', className: 'brm-folder-back', title: t('folder.back'), disabled: !canGoUp, onClick: goUp }, '←'),
            h('div', { className: 'brm-folder-crumbs' }, ...crumbNodes)),
          h('div', { className: 'brm-folder-body' },
            h('div', { className: 'brm-folder-side' },
              h('div', { className: 'brm-folder-sidehead' }, t('folder.home')),
              h('button', { type: 'button', className: 'brm-folder-sideitem', 'data-active': current === '' ? 'true' : 'false', onClick: () => setCurrent('') }, t('folder.home')),
              homeLocations.length > 0 ? h('div', { className: 'brm-folder-sidediv' }) : null,
              homeLocations.map((loc) => h('button', {
                key: loc.key,
                type: 'button',
                className: 'brm-folder-sideitem',
                'data-active': current === loc.path ? 'true' : 'false',
                onClick: () => setCurrent(loc.path),
              }, homeLabel(loc.key))),
              h('div', { className: 'brm-folder-sidediv' }),
              driveDirs.map((drive) => h('button', {
                key: drive.path,
                type: 'button',
                className: 'brm-folder-sideitem',
                'data-active': current === drive.path ? 'true' : 'false',
                onClick: () => setCurrent(drive.path),
              }, drive.name))),
            h('div', { className: 'brm-folder-main' },
              h('div', { className: 'brm-folder-cols' },
                h('span', { className: 'brm-folder-cell' }, t('folder.name')),
                h('span', { className: 'brm-folder-cell' }, t('folder.modified')),
                h('span', { className: 'brm-folder-cell' }, t('folder.type')),
                h('span', { className: 'brm-folder-cell' }, t('folder.size'))),
              h('div', { className: 'brm-folder-list' },
                listing.busy === true ? h('div', { className: 'brm-folder-empty' }, t('common.loading')) : null,
                h(ErrorLine, { error: listing.error }),
                listing.busy !== true && !listing.error && data && dirs.length === 0
                  ? h('div', { className: 'brm-folder-empty' }, t('folder.empty'))
                  : null,
                dirs.map((dir) => h('button', {
                  key: dir.path,
                  type: 'button',
                  className: 'brm-folder-row',
                  onClick: () => setCurrent(dir.path),
                },
                  h('span', { className: 'brm-folder-cell' }, dir.name),
                  h('span', { className: 'brm-folder-cell', 'data-muted': 'true' }, formatModified(dir.modified)),
                  h('span', { className: 'brm-folder-cell', 'data-muted': 'true' }, t('folder.typeFolder')),
                  h('span', { className: 'brm-folder-cell', 'data-muted': 'true' }, '')))))),
          h('div', { className: 'brm-folder-footer' },
            h('div', { className: 'brm-folder-pathrow' },
              h('span', { className: 'brm-folder-pathlabel' }, t('folder.pathLabel')),
              h('input', {
                className: 'brm-input',
                type: 'text',
                value: typed,
                placeholder: t('folder.pathPlaceholder'),
                spellCheck: false,
                onChange: (event) => setTyped(event.target.value),
                onKeyDown: (event) => { if (event && event.key === 'Enter') go(); },
              })),
            h('div', { className: 'brm-dialog-actions' },
              h(Button, { text: t('common.close'), onClick: onClose }),
              h(Button, { text: t('folder.select'), primary: true, disabled: selectable !== true, onClick: () => onPick(data.path) })))),
      );
    }

    /** Export: write the metadata-only pack and show where it landed. */
    function ExportModule(props) {
      const { connection, t, collections, onChanged } = props;
      const [collection, setCollection] = useState('');
      const [name, setName] = useState('');
      const [style, setStyle] = useState('vancouver');
      const [outputDir, setOutputDir] = useState(() => {
        if (typeof window === 'undefined' || !window.localStorage) return '';
        try { return window.localStorage.getItem('dsh-bohrium-refman/export-dir') || ''; } catch { return ''; }
      });
      const [verify, setVerify] = useState(true);
      const [zip, setZip] = useState(true);
      const [pickerOpen, setPickerOpen] = useState(false);

      useEffect(() => {
        if (typeof window === 'undefined' || !window.localStorage) return;
        try { window.localStorage.setItem('dsh-bohrium-refman/export-dir', outputDir); } catch { /* storage may be full */ }
      }, [outputDir]);

      useEffect(() => {
        if (collection === '' && collections.length > 0) {
          setCollection(collections[0].name);
          setName(collections[0].name);
        }
      }, [collections, collection]);

      const result = useAsync(
        () => rpc(connection, 'export', { collection, name, style, outputDir, verify, zip }),
        [connection],
      );

      if (collections.length === 0) {
        return h('div', { className: 'brm-sec' }, h(Note, null, t('format.noCollections')));
      }

      return h(
        'div',
        { className: 'brm-sec' },
        h(
          'div',
          { className: 'brm-row' },
          h(Field, { label: t('export.collection') },
            h(Select, {
              id: 'export-collection',
              t,
              value: collection,
              onChange: (value) => { setCollection(value); setName(value); },
              options: collections.map((c) => ({ value: c.name, label: `${c.name} (${c.count})` })),
            })),
          h(Field, { label: t('export.name') },
            h('input', { type: 'text', value: name, onChange: (e) => setName(e.target.value) })),
          h(Field, { label: t('export.style') },
            h(StylePicker, { connection, t, value: style, onChange: setStyle })),
        ),
        h(Note, null,
          t('format.styleHelp'), ' ',
          h('a', { href: 'https://www.zotero.org/styles', target: '_blank', rel: 'noreferrer' }, 'https://www.zotero.org/styles'),
          ' · ',
          h('a', { href: 'https://endnote.com/downloads/styles/', target: '_blank', rel: 'noreferrer' }, 'https://endnote.com/downloads/styles/')),
        h(
          'div',
          { className: 'brm-row' },
          h(Field, { label: t('export.dirLabel') },
            h('input', {
              type: 'text',
              value: outputDir,
              placeholder: t('export.dirPlaceholder'),
              onChange: (e) => setOutputDir(e.target.value),
            })),
          h(Button, { text: t('export.dirBrowse'), onClick: () => setPickerOpen(true) }),
        ),
        h('div', { className: 'brm-row' },
          h('label', null, h('input', { type: 'checkbox', checked: verify, onChange: (e) => setVerify(e.target.checked) }), ' ' + t('export.verify')),
          h('label', null, h('input', { type: 'checkbox', checked: zip, onChange: (e) => setZip(e.target.checked) }), ' ' + t('export.zip')),
          h(Button, { text: t('export.run'), primary: true, disabled: result.busy, onClick: () => result.run().then((v) => { if (v && onChanged) onChanged(); if (v && v.dir) notify(t('toast.exported').replace('{dir}', v.dir)); }) })),
        result.busy === true ? h('div', { className: 'brm-wait' }, t('common.loading')) : null,
        h(ErrorLine, { error: result.error }),
        result.data
          ? h('div', { className: 'brm-card' },
            h('h4', { style: { margin: '0 0 6px', fontSize: '13px' } }, t('export.result')),
            h(Grid, null,
              h(KV, { label: t('export.records'), value: String(result.data.recordCount) }),
              h(KV, { label: t('export.verified'), value: result.data.verified ? `${result.data.verifiedCount}` : t('common.none') }),
              h(KV, { label: t('export.corrections'), value: String((result.data.corrections || []).length) })),
            h('div', { className: 'brm-kv', style: { marginTop: '8px' } },
              h('span', null, t('export.dir')),
              h('span', { className: 'brm-mono' }, result.data.dir || '')),
            result.data.zipPath
              ? h('div', { className: 'brm-kv' },
                h('span', null, t('export.zipPath')),
                h('span', { className: 'brm-mono' }, result.data.zipPath))
              : null,
            h('div', { style: { marginTop: '8px' } },
              h('span', { className: 'brm-dim' }, t('export.files') + ': '),
              (result.data.files || []).map((file) => h('span', { key: file.name, className: 'brm-pill', style: { marginRight: '6px' } }, file.name))),
            h(Note, null, result.data.note || ''))
          : null,
        pickerOpen
          ? h(FolderPicker, {
            connection, t,
            initial: outputDir,
            onPick: (dir) => { setOutputDir(dir); setPickerOpen(false); },
            onClose: () => setPickerOpen(false),
          })
          : null,
      );
    }

    /* ------------------------------------------------------------- panel ---- */

    const TABS = ['check', 'library', 'format', 'zotero', 'endnote', 'sync', 'export'];

    /** Each page's one-line description, shown under its heading. */
    const PAGE_HINT = {
      check: 'check.hint',
      library: 'library.hint',
      format: 'format.hint',
      zotero: 'zotero.hint',
      endnote: 'endnote.hint',
      sync: 'sync.hint',
      export: 'export.hint',
    };

    /**
     * The central panel: **one page per module**, seven pages in all, selected
     * from the rail at the top. Exactly one module is on screen at a time, so a
     * module owns the whole width and its own scrolling — nothing is rendered
     * beside anything else, and nothing has to be moved out of the way first.
     *
     * Only the selected page's module is rendered, so a module that fails to load
     * cannot take the other pages down with it.
     */
    function Panel(props) {
      const { t, connection, workspace, onInsert } = props;
      const pager = usePager(TABS);
      const zoom = useZoom();
      const fold = useFold();
      /* Which scheme the app is in. It rides on the root as `data-scheme` and as
         `color-scheme`, so the literals behind the tokens and every native control
         the panel cannot style follow the app instead of the browser default. */
      const scheme = useScheme();

      const collections = useAsync(() => rpc(connection, 'collections'), [connection]);
      useEffect(() => { collections.run(); }, [collections.run]);

      const list = (collections.data && collections.data.collections) || [];
      const reload = useCallback(() => collections.run(), [collections.run]);

      const modules = {
        library: h(LibraryModule, { key: 'library', connection, t, collections: list, onChanged: reload }),
        check: h(CheckModule, { key: 'check', connection, t, collections: list, onChanged: reload }),
        format: h(FormatModule, { key: 'format', connection, t, collections: list, onChanged: reload, onInsert }),
        zotero: h(ZoteroModule, { key: 'zotero', connection, t, collections: list, onChanged: reload }),
        endnote: h(EndNoteModule, { key: 'endnote', connection, t, onChanged: reload }),
        sync: h(SyncModule, { key: 'sync', connection, t }),
        export: h(ExportModule, { key: 'export', connection, t, collections: list, onChanged: reload, workspace }),
      };

      const active = pager.active;

      return h(
        'div',
        {
          className: 'brm-root',
          'data-scheme': scheme,
          style: { colorScheme: scheme === 'light' ? 'light' : 'dark' },
        },
        h('div', { className: 'brm-head' },
          h('h2', null, t('panel.title')),
          h('p', null, t('panel.subtitle'))),
        /* The rail is the page chooser: one entry per module, in page order. */
        h('nav', { className: 'brm-rail', role: 'tablist' },
          TABS.map((id) => h('button', {
            key: id,
            type: 'button',
            role: 'tab',
            className: 'brm-rail-item',
            'data-page-target': id,
            'data-active': id === active ? 'true' : 'false',
            'aria-selected': id === active ? 'true' : 'false',
            onClick: () => pager.select(id),
          }, t('tabs.' + id)))),
        h(ErrorLine, { error: collections.error }),
        h(Page, {
          key: active,
          id: active,
          title: t('tabs.' + active),
          hint: t(PAGE_HINT[active]),
          scale: zoom.scaleAt(active),
          folded: fold.isFolded(active),
          onZoom: (delta) => zoom.zoom(active, delta),
          onReset: () => zoom.reset(active),
          onToggleFold: () => fold.toggle(active),
          t,
        }, modules[active]),
      );
    }

    /** Sidebar icon: a small stack of citation cards. */
    function SidebarIcon(props) {
      const size = typeof props.size === 'number' && props.size > 0 ? props.size : 18;
      const opacity = props.active === true ? 1 : 0.7;
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.7,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          style: { opacity, display: 'block' },
          'aria-hidden': true,
        },
        h('rect', { x: 3.5, y: 3.5, width: 13, height: 16, rx: 2 }),
        h('path', { d: 'M7.5 8h5M7.5 11.5h5M7.5 15h3' }),
        h('path', { d: 'M19.5 6.5v12a2 2 0 0 1-2 2' }),
      );
    }

    /* ------------------------------------------- extra client seats ---- */

    /**
     * Theme scope for seats that mount outside `.brm-root`.
     *
     * The panel defines its `--brm-*` tokens on `.brm-root`; the right-rail tab
     * reuses that same root, but the file preview, Settings section and tool card
     * mount as their own seats with no `.brm-root` ancestor, so the tokens would
     * resolve to nothing there. `brm-scope` carries the same palette, and
     * `data-scheme`/`color-scheme` keep the native controls and status colours on
     * the app's theme.
     */
    function scopeProps(scheme) {
      return { 'data-scheme': scheme, style: { colorScheme: scheme === 'light' ? 'light' : 'dark', minWidth: 0 } };
    }

    function Scoped(props) {
      const scheme = useScheme();
      return h('div', Object.assign({ className: 'brm-scope' }, scopeProps(scheme)), props.children);
    }

    /** Pull a check summary out of whatever the tool-card block carries. */
    function extractCheckSummary(block) {
      if (!block) return undefined;
      const result = block.result || block.output || block.data || block.content || block;
      const summary = result && typeof result === 'object' ? (result.summary || (result.data && result.data.summary)) : undefined;
      if (summary && typeof summary === 'object' && (summary.verified !== undefined || summary.deadDoi !== undefined)) return summary;
      return undefined;
    }

    /** The right-rail tab body: the same panel, docked beside the conversation. */
    function RefmanRightRail(props) {
      return h(Panel, props);
    }

    /** A `.bib`/`.ris`/`.enw`/`.csl` file preview: parse and offer to save. */
    function RefmanFilePreview(props) {
      const { content, resourceAddress, t, connection } = props;
      const textContent = content && content.kind === 'text' ? (content.text || '') : '';
      const name = resourceAddress ? String(resourceAddress).split('/').pop() : '';
      const parsed = useAsync(() => rpc(connection, 'importText', { text: textContent, name }), [connection]);
      useEffect(() => { parsed.run(); }, [parsed.run, textContent]);

      const [into, setInto] = useState('imported-file');
      const save = useAsync(
        (collectionName) => rpc(connection, 'importText', { text: textContent, name, into: collectionName }),
        [connection],
      );

      let body;
      if (textContent.trim() === '') {
        body = h(Note, null, t('preview.noRecords'));
      } else if (parsed.busy) {
        body = h('div', { className: 'brm-wait' }, t('common.loading'));
      } else if (parsed.error) {
        body = h(ErrorLine, { error: parsed.error });
      } else {
        const records = (parsed.data && parsed.data.records) || [];
        body = [
          h(Grid, { key: 'g' },
            h(KV, { label: t('preview.format'), value: parsed.data ? parsed.data.format : t('common.none') }),
            h(KV, { label: t('preview.parsed'), value: String(parsed.data ? parsed.data.count : 0) })),
          h(Note, { key: 'n' }, t('preview.importHint')),
          h(Field, { key: 'f', label: t('preview.import') },
            h('input', { type: 'text', value: into, onChange: (e) => setInto(e.target.value) })),
          h('div', { key: 'r', className: 'brm-row' },
            h(Button, {
              text: t('preview.import'),
              primary: true,
              disabled: save.busy || records.length === 0,
              onClick: () => save.run(into),
            })),
          h(ErrorLine, { key: 'e', error: save.error }),
          save.data && save.data.saved
            ? h(Note, { key: 's' }, `${t('preview.import')}: ${save.data.saved.collection} (+${save.data.saved.added})`)
            : null,
          h(RecordTable, { key: 't', records, t }),
        ];
      }

      return h(Scoped, null, h('div', { className: 'brm-sec' }, body));
    }

    /** A small composer-dock control that opens the right-rail references tab. */
    function RefmanDockControl(props) {
      const { t, onOpen } = props;
      return h('button', { type: 'button', className: 'brm-dock-btn', onClick: onOpen }, t('dock.label'));
    }

    /** A Settings section: Zotero status and its one-time authorization. */
    function RefmanSettingsSection(props) {
      const { t, connection } = props;
      const status = useAsync(() => rpc(connection, 'zoteroStatus'), [connection]);
      useEffect(() => { status.run(); }, [status.run]);
      const authorize = useAsync(() => rpc(connection, 'zoteroAuthorize', {}), [connection]);
      const forget = useAsync(() => rpc(connection, 'zoteroForget', {}), [connection]);

      const s = status.data || {};
      const authorized = s.authorized === true;
      return h(Scoped, null, h('div', { className: 'brm-sec' },
        h('h3', { style: { margin: '0 0 8px', fontSize: '13px' } }, t('settings.zotero')),
        h(Grid, null,
          h(KV, { label: t('zotero.running'), value: s.running === true ? '✓' : t('common.none') }),
          h(KV, { label: t('zotero.available'), value: s.available === true ? '✓' : t('common.none') }),
          h(KV, { label: t('zotero.authorized'), value: authorized ? t('zotero.authorized') : t('zotero.notAuthorized') })),
        s.available !== true ? h(Note, { error: true }, t('zotero.remedy')) : null,
        h(Note, null, t('settings.authorizeHint')),
        h('div', { className: 'brm-row' },
          h(Button, { text: t('common.refresh'), disabled: status.busy, onClick: () => status.run() }),
          authorized
            ? h(Button, { text: t('zotero.forget'), onClick: () => forget.run().then(() => status.run()) })
            : h(Button, {
              text: t('zotero.authorize'),
              primary: true,
              disabled: authorize.busy || s.available !== true,
              onClick: () => authorize.run().then(() => status.run()),
            })),
        h(ErrorLine, { error: authorize.error }),
        h(ErrorLine, { error: forget.error }),
      ));
    }

    /** Inline tool card for `ref_check`: the four verdicts at a glance. */
    function RefmanCheckToolCard(props) {
      const { block, t } = props;
      const scheme = useScheme();
      const summary = extractCheckSummary(block);
      const rootProps = Object.assign({ className: 'brm-toolcard brm-scope' }, scopeProps(scheme));
      if (!summary) return h('div', rootProps, t('check.title'));
      return h('div', rootProps,
        h('div', { className: 'brm-toolcard-title' }, t('check.title')),
        h('div', { className: 'brm-toolcard-pills' },
          h('span', { className: 'brm-pill', 'data-status': 'verified' }, `${t('check.verified')} ${summary.verified}`),
          h('span', { className: 'brm-pill', 'data-status': 'matched' }, `${t('check.matched')} ${summary.matched}`),
          h('span', { className: 'brm-pill', 'data-status': 'dead-doi' }, `${t('check.deadDoi')} ${summary.deadDoi}`),
          h('span', { className: 'brm-pill', 'data-status': 'unverifiable' }, `${t('check.unverifiable')} ${summary.unverifiable}`),
          h('span', { className: 'brm-pill', 'data-status': 'unmatched' }, `${t('check.unmatched')} ${summary.unmatched}`)),
        summary.deadDoi > 0 ? h(Note, { error: true }, t('check.deadTitle')) : null,
      );
    }

    /* ------------------------------------------------ @ draft references ---- */

    const REF_RESOLVE_PREFIX = 'refman:resolve:';
    const REF_SEARCH_PREFIX = 'refman:search:';

    /** A document-with-lines glyph, distinct from the built-in file/folder/session icons. */
    function RefGlyph(props) {
      const size = props && typeof props.size === 'number' ? props.size : 16;
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': true,
        style: { display: 'block', flex: 'none' },
      },
        h('path', {
          d: 'M4 1.5h8A1.5 1.5 0 0 1 13.5 3v10A1.5 1.5 0 0 1 12 14.5H4A1.5 1.5 0 0 1 2.5 13V3A1.5 1.5 0 0 1 4 1.5Z',
          fill: 'currentColor',
          opacity: 0.18,
        }),
        h('path', {
          d: 'M4 1.5h8A1.5 1.5 0 0 1 13.5 3v10A1.5 1.5 0 0 1 12 14.5H4A1.5 1.5 0 0 1 2.5 13V3A1.5 1.5 0 0 1 4 1.5Z',
          stroke: 'currentColor',
          'stroke-width': 1.1,
          fill: 'none',
        }),
        h('path', {
          d: 'M5 5.5h6M5 8h6M5 10.5h3.5',
          stroke: 'currentColor',
          'stroke-width': 1.2,
          'stroke-linecap': 'round',
          fill: 'none',
        }));
    }

    /** Whether a typed query names a resolvable identifier. */
    function detectIdentifierKind(query) {
      const q = String(query ?? '').trim();
      if (q === '') return null;
      if (/^(https?:\/\/)?(dx\.)?doi\.org\//i.test(q) || /^10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+$/.test(q)) return 'doi';
      if (/^arxiv:/i.test(q) || /^\d{4}\.\d{4,5}(?:v\d+)?$/i.test(q)) return 'arxiv';
      if (/^pmid:\d+$/i.test(q)) return 'pmid';
      return null;
    }

    /** Clipboard projection of a draft reference: readable before submit. */
    function refClipboard(ref) {
      if (typeof ref !== 'string') return '';
      if (ref.startsWith(REF_RESOLVE_PREFIX)) return ref.slice(REF_RESOLVE_PREFIX.length);
      if (ref.startsWith(REF_SEARCH_PREFIX)) return ref.slice(REF_SEARCH_PREFIX.length);
      return ref;
    }

    /**
     * Build the `@` reference source: search stored collections locally, offer an
     * identifier resolve, and a free-text online search that runs only on pick.
     * A pick inserts an atomic inline reference; its `serialize` resolves the
     * citation at submit time.
     */
    function buildRefSource(deps) {
      const t = deps.t;
      const connection = deps.connection;

      const serialize = (ref, signal) => {
        if (typeof ref !== 'string') return Promise.resolve('');
        if (ref.startsWith(REF_RESOLVE_PREFIX)) {
          const identifier = ref.slice(REF_RESOLVE_PREFIX.length);
          return rpc(connection, 'lookup', { identifier }, signal).then((value) =>
            (value && typeof value.citation === 'string' && value.citation !== '') ? value.citation : identifier);
        }
        if (ref.startsWith(REF_SEARCH_PREFIX)) {
          const query = ref.slice(REF_SEARCH_PREFIX.length);
          return rpc(connection, 'searchOnline', { query }, signal).then((value) => {
            if (value && typeof value.citation === 'string' && value.citation !== '') return value.citation;
            throw new Error('no online match for: ' + query);
          });
        }
        return Promise.resolve(ref);
      };

      return {
        trigger: '@',
        name: 'refman',
        showGroupTitle: false,
        async candidates(session, req) {
          const query = String(req?.query ?? '').trim();
          const signal = req?.signal;
          const rows = [];
          if (query === '') return rows;

          const kind = detectIdentifierKind(query);
          if (kind !== null) {
            rows.push({
              name: 'refman-resolve-' + kind,
              label: t('ref.resolvePrefix') + query,
              description: t('ref.resolveHint'),
              icon: RefGlyph,
              section: t('ref.section'),
              value: REF_RESOLVE_PREFIX + query,
            });
          }

          try {
            const found = await rpc(connection, 'search', { query, limit: 6 }, signal);
            for (const rec of (found && found.records) || []) {
              const citation = typeof rec.citation === 'string' ? rec.citation : '';
              const title = typeof rec.title === 'string' && rec.title !== '' ? rec.title : '(untitled)';
              const meta = [rec.author, rec.year, rec.container]
                .filter((part) => typeof part === 'string' && part !== '')
                .join(' · ');
              rows.push({
                name: title,
                label: title,
                ...(meta !== '' ? { description: meta } : {}),
                icon: RefGlyph,
                section: t('ref.section'),
                value: citation !== '' ? citation : title,
              });
            }
          } catch (error) {
            if (signal && signal.aborted) return rows;
            /* Candidate-domain failure is intentionally quiet, like the built-in @ source. */
          }

          if (kind === null) {
            rows.push({
              name: 'refman-search',
              label: t('ref.searchPrefix') + query,
              description: t('ref.searchHint'),
              icon: RefGlyph,
              section: t('ref.section'),
              value: REF_SEARCH_PREFIX + query,
            });
          }
          return rows;
        },
        onPick(pick) {
          if (pick.action === 'drill') return undefined;
          const candidate = pick.candidate;
          const ref = candidate && candidate.value;
          if (typeof ref !== 'string' || ref === '') return undefined;
          return {
            insert: {
              source: 'refman',
              ref,
              label: candidate.label || candidate.name,
              clipboardText: refClipboard(ref),
            },
          };
        },
        codec: {
          clipboardText: refClipboard,
          serialize,
        },
      };
    }

    /**
     * EndNote-style citation picker: search saved collections, search online,
     * or resolve an identifier, then insert the chosen citation into the draft.
     */
    function CitationPicker(props) {
      const { t, connection, onInsert, onClose } = props;
      const [query, setQuery] = useState('');
      const [localRecords, setLocalRecords] = useState([]);
      const [localBusy, setLocalBusy] = useState(false);
      const [localError, setLocalError] = useState(undefined);
      const online = useAsync((q) => rpc(connection, 'searchOnline', { query: q }), [connection]);
      const resolve = useAsync((id) => rpc(connection, 'lookup', { identifier: id }), [connection]);

      useEffect(() => {
        const q = query.trim();
        if (q === '') {
          setLocalRecords([]);
          setLocalBusy(false);
          setLocalError(undefined);
          return undefined;
        }
        let alive = true;
        setLocalBusy(true);
        const timer = setTimeout(() => {
          rpc(connection, 'search', { query: q, limit: 10 })
            .then((value) => {
              if (!alive) return;
              setLocalRecords(value && Array.isArray(value.records) ? value.records : []);
              setLocalBusy(false);
              setLocalError(undefined);
            })
            .catch((error) => {
              if (!alive) return;
              setLocalRecords([]);
              setLocalBusy(false);
              setLocalError(error);
            });
        }, 200);
        return () => {
          alive = false;
          clearTimeout(timer);
        };
      }, [query, connection]);

      useEffect(() => {
        if (typeof document === 'undefined') return undefined;
        const onKey = (event) => {
          if (event && event.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
      }, [onClose]);

      const insertCitation = (citation) => {
        const text = typeof citation === 'string' && citation !== '' ? citation : '';
        if (text === '') return;
        let ok = true;
        if (typeof onInsert === 'function') {
          try {
            ok = onInsert(text);
          } catch {
            ok = false;
          }
        }
        if (ok !== false) onClose();
      };

      const renderRow = (rec, index) => {
        const title = typeof rec.title === 'string' && rec.title !== '' ? rec.title : '(untitled)';
        const meta = [rec.author, rec.year, rec.container]
          .filter((part) => typeof part === 'string' && part !== '')
          .join(' · ');
        const citation = typeof rec.citation === 'string' && rec.citation !== '' ? rec.citation : title;
        return h('div', { key: index, className: 'brm-cite-item', onClick: () => insertCitation(citation) },
          h('div', null,
            h('div', { className: 'brm-cite-item-title' }, title),
            meta !== '' ? h('div', { className: 'brm-cite-item-meta' }, meta) : null),
          h('button', {
            type: 'button',
            className: 'brm-cite-item-insert',
            onClick: (event) => { if (event) event.stopPropagation(); insertCitation(citation); },
          }, t('cite.insert')));
      };

      const q = query.trim();
      const isIdentifier = detectIdentifierKind(q) !== null;
      const onlineRecords = online.data && Array.isArray(online.data.candidates) ? online.data.candidates : [];
      const resolvedCitation = resolve.data && typeof resolve.data.citation === 'string' ? resolve.data.citation : '';
      const resolvedRecord = resolve.data && Array.isArray(resolve.data.records) && resolve.data.records.length > 0 ? resolve.data.records[0] : null;

      let localBody;
      if (q === '') localBody = h(Note, null, t('cite.empty'));
      else if (localBusy) localBody = h(Note, null, t('cite.searching'));
      else if (localError) localBody = h(ErrorLine, { error: localError });
      else if (localRecords.length === 0) localBody = h(Note, null, t('cite.noResults'));

      return h('div', {
        className: 'brm-overlay',
        role: 'dialog',
        'aria-modal': 'true',
        onMouseDown: (event) => { if (event && event.target === event.currentTarget) onClose(); },
      },
        h('div', { className: 'brm-dialog brm-dialog-wide' },
          h('div', { className: 'brm-dialog-title' }, t('cite.title')),
          h('input', {
            className: 'brm-cite-search',
            type: 'text',
            autoFocus: true,
            placeholder: t('cite.searchPlaceholder'),
            value: query,
            onChange: (event) => setQuery(event.target.value),
          }),

          localRecords.length > 0 ? h('div', { className: 'brm-cite-section' }, t('cite.local')) : null,
          localRecords.length > 0 ? h('div', { className: 'brm-cite-list' }, localRecords.map(renderRow)) : null,
          localBody,

          onlineRecords.length > 0 ? h('div', { className: 'brm-cite-section' }, t('cite.online')) : null,
          onlineRecords.length > 0 ? h('div', { className: 'brm-cite-list' }, onlineRecords.map(renderRow)) : null,

          resolvedCitation !== '' ? h('div', { className: 'brm-cite-list' }, [renderRow({ ...(resolvedRecord || {}), citation: resolvedCitation }, 'resolved')]) : null,

          h(ErrorLine, { error: online.error }),
          h(ErrorLine, { error: resolve.error }),

          h('div', { className: 'brm-cite-actions' },
            h(Button, { text: t('cite.online'), disabled: q === '' || online.busy, onClick: () => online.run(q) }),
            isIdentifier ? h(Button, { text: t('cite.resolve'), disabled: resolve.busy, onClick: () => resolve.run(q) }) : null,
            h(Button, { text: t('common.close'), onClick: onClose }))));
    }

    /** One visible "引用" trigger: the button plus its picker, wired to the draft. */
    function CiteTrigger(props) {
      const { t, connection, inputActions } = props;
      const [open, setOpen] = useState(false);
      const insertText = (text) => {
        const actions = inputActions;
        if (actions && typeof actions.insertText === 'function') {
          try {
            actions.insertText(text, typeof actions.captureInsertion === 'function' ? actions.captureInsertion() : undefined);
            return true;
          } catch { /* the composer may not be mounted */ }
        }
        return false;
      };
      return [
        h('button', {
          key: 'btn',
          type: 'button',
          className: 'brm-dock-btn brm-dock-cite',
          title: t('cite.title'),
          onClick: () => setOpen(true),
        }, t('cite.label')),
        open ? h(CitationPicker, {
          key: 'picker', t, connection,
          onInsert: insertText,
          onClose: () => setOpen(false),
        }) : null,
      ];
    }

    /* -------------------------------------------------------------- apply ---- */

    const apply = function apply(ctx) {
      const dictionaries = { en: DICTS.en, zh: DICTS.zh };
      let t = function (key) { return DICTS.en[key] !== undefined ? DICTS.en[key] : key; };

      if (ctx.locale && typeof ctx.locale.register === 'function') {
        ctx.effect(
          () => ctx.locale.register(NS, dictionaries),
          'bohrium-refman: dictionaries',
        );
        if (typeof ctx.locale.bind === 'function') t = ctx.locale.bind(NS);
      }

      ctx.effect(
        () => installStyles(CSS, 'styles'),
        'bohrium-refman: panel styles',
      );

      const connection = connectionOf(ctx);
      const workspace = (function () {
        try {
          if (typeof ctx.get === 'function') return ctx.get('uiWorkspace') || undefined;
        } catch { /* the service may not be present */ }
        return ctx.uiWorkspace || undefined;
      })();

      /* Follow the app's colour scheme. Read it once, then let `theme/change`
         keep it current — that event is the only continuous sync the theme
         offers. Either step may be missing, and the scheme simply stays dark. */
      const theme = (function () {
        try {
          if (typeof ctx.get === 'function') return ctx.get('theme') || undefined;
        } catch { /* the service may not be present */ }
        return ctx.theme || undefined;
      })();
      if (theme && typeof theme.getTheme === 'function') {
        try {
          setScheme(schemeOf(theme.getTheme()));
        } catch { /* keep the dark default */ }
      }
      if (typeof ctx.on === 'function') {
        ctx.effect(
          () => ctx.on('theme/change', (snapshot) => setScheme(schemeOf(snapshot))),
          'bohrium-refman: theme scheme',
        );
      }

      /* Sidebar entry. The sidebar draws the row and resolves its label here;
         the id is what makes the matching `main` cell reachable from it. */
      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
        {
          name: 'sidebar.panellist',
          id: 'bohrium-refman',
          order: 30,
          label: () => t('nav.label'),
        },
        function SidebarRefmanEntry(props) {
          return h(SidebarIcon, props || {});
        },
      ));

      /* The panel itself, dispatched by the same id. */
      ctx.slots.inject('main', () => ctx.slots.register(
        { name: 'main', key: 'bohrium-refman' },
        function RefmanPanel(props) {
          return h(Panel, Object.assign({}, props, {
            t,
            connection,
            workspace,
          }));
        },
      ));

      /* Wire toast notifications to the scix notifier when it is present. */
      if (typeof ctx.inject === 'function') {
        ctx.inject(['scix'], (scix) => {
          if (scix && typeof scix.notify === 'function') notify = scix.notify;
        });
      }

      /* Right-side tab: the same panel, docked beside the conversation. */
      if (ctx.sidebarRightTabs && typeof ctx.sidebarRightTabs.register === 'function') {
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: 'bohrium-refman',
          kind: 'bohrium-refman',
          title: () => t('panel.title'),
          guide: [{ id: 'open', title: () => t('panel.title') }],
        }));
      }
      ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
        { name: 'sidebar.right.pane.tab', key: 'bohrium-refman' },
        function RefmanRightRailBody(props) {
          const actions = props && props.inputActions;
          const insert = (text) => {
            if (actions && typeof actions.insertText === 'function') {
              try {
                actions.insertText(text, typeof actions.captureInsertion === 'function' ? actions.captureInsertion() : undefined);
                return true;
              } catch { /* the composer may not be mounted */ }
            }
            return false;
          };
          return h(RefmanRightRail, { t, connection, workspace, onInsert: insert });
        },
      ));

      /* File previewer for reference files. */
      if (ctx.documentPreviews && typeof ctx.documentPreviews.register === 'function') {
        ctx.effect(() => ctx.documentPreviews.register({
          id: 'bohrium-refman-preview',
          extensions: ['bib', 'bibtex', 'ris', 'enw'],
          title: () => t('preview.title'),
          loading: 'text-pages',
        }));
      }
      ctx.slots.inject('sidebar.right.tab.document', () => ctx.slots.register(
        { name: 'sidebar.right.tab.document', key: 'bohrium-refman-preview' },
        function RefmanFilePreviewBody(props) {
          return h(RefmanFilePreview, Object.assign({}, props, { t, connection }));
        },
      ));

      /* Composer dock control that opens the references tab. */
      ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register(
        { name: 'conversation.composer.dock', id: 'bohrium-refman', order: 10 },
        function RefmanDock() {
          const open = () => {
            try {
              if (ctx.sidebarRight && typeof ctx.sidebarRight.openTab === 'function') ctx.sidebarRight.openTab('bohrium-refman');
            } catch { /* no session on screen */ }
          };
          return h(RefmanDockControl, { t, onOpen: open });
        },
      ));

      /* Settings section: Zotero status and authorization. */
      ctx.slots.inject('settings.section', () => ctx.slots.register(
        { name: 'settings.section', id: 'bohrium-refman', label: () => t('settings.title'), order: 40 },
        function RefmanSettings() {
          return h(RefmanSettingsSection, { t, connection });
        },
      ));

      /* Inline tool card for `ref_check`: the four verdicts at a glance. */
      ctx.slots.inject('tool.call.toolview', () => ctx.slots.register(
        { name: 'tool.call.toolview', key: 'ref_check' },
        function RefmanCheckCard(props) {
          return h(RefmanCheckToolCard, Object.assign({}, props, { t }));
        },
      ));
    };

    return { inject: ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight', 'documentPreviews'], apply };
  },
});
