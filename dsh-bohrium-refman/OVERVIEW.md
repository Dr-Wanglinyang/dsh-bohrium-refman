# 参考文献 Agent 功能总览

一款以 **agent 工具 + 图形面板** 两种形式提供同一套能力的参考文献管理插件。目标运行载体是 **玻尔（Bohrium）**，当前先在 **DSH 客户端** 部署验证。

- 包名：`dsh-bohrium-refman`
- 版本：`0.1.0`，文献包格式 `PACK_VERSION 1.1`
- 代码结构：`lib/`（17 个纯 Node 模块，零平台依赖）、`index.js`（DSH 工具面）、`lib/service.js`（RPC 端点表）、`client.js`（浏览器面板）、`vendor/`（citeproc-js 引擎）
- 验收：离线 **319/319**，联网 **323/323**

---

## 一、一句话定位

**从一段文字或一个本地库出发，把参考文献校准到权威源，按任意引用样式重排，产出一个 Zotero 和 EndNote 都能直接打开的纯元数据文献包。**

四件事，一件不缺：**读进来 → 校准 → 重排 → 交出去**。

---

## 二、核心点

### 1. 内部只有一个模型：CSL-JSON

所有输入（RIS、BibTeX、EndNote XML、Crossref、OpenAlex、PubMed、arXiv、Zotero）都映射进 CSL-JSON，所有输出再映射出去。CSL-JSON 是 Zotero 的原生存储格式、citeproc 的输入格式，也是 Zotero 世界与 CSL/EndNote 转换世界唯一都认的词汇表。

**优势**：N 个来源 × M 个出口不需要 N×M 个转换器，只需要 N 个进口 + M 个出口，且**中间不丢字段**——转换损耗只发生一次，发生在端点，不发生在管线中间。Zotero 的本地 API 直接返回 CSL-JSON，所以读 Zotero **一次转换都不需要**。

### 2. 元数据只来自权威源，不猜

数据源全部是**注册机构级**，没有一个是爬页面：doi.org 内容协商（Crossref 或 DataCite，看是谁注册的）、Crossref REST API、OpenAlex、PubMed E-utilities、arXiv API。

**优势**：`lib/sources.js` 里没有任何一行是"猜"的。查不到就报查不到。

### 3. 一个源是查询，多个源才是校验

`lib/verify.js` 把同一篇工作的多个源记录**逐字段**合并，按固定优先级取值，并把**所有源之间不一致的字段**报出来。

优先级（节选）：`DOI`、`title`、`container-title` 首选 Crossref；`PMID`、`keyword` 首选 PubMed；`abstract` 首选 Crossref，PubMed 次之。

**优势**：错误或缺失的字段是**看得见的**，而不是悄悄胜出的。字段级的优先级表意味着"用哪个源"是显式决策，不是运气。

### 4. 四种结果泾渭分明，绝不互相冒充

这是整个插件最要紧的设计。检查一份列表时，每条恰好落在四种结果之一：

| 结果 | 含义 | 处理 |
| --- | --- | --- |
| `verified` | 有条目 DOI，源解析成功 | 字段被权威值更正 |
| `dead-doi` | 有条目 DOI，但**任何源都解析不到** | **原样保留并标记**——这就是编造引用的签名 |
| `matched` | 没有 DOI，但搜到标题近乎相同的条目 | 补上 DOI 与源字段，**并报出匹配分数** |
| `unmatched` | 没有 DOI，也没有足够接近的 | 原样保留，绝不猜 |

**优势**：把这四种压成"成功/失败"两种，就是一条编造的引用被悄悄换成一条真实但内容不同的引用——参考文献最不能被这样处理。**任何一条记录都不会被丢弃**，标题匹配阈值高（`MIN_TITLE_MATCH 0.82`），年份不一致直接否决匹配。

### 5. 文献包只装元数据，不装 PDF

导出的是一个文件夹（可再打 ZIP），内含同一份列表的多种格式，**明确不含任何 PDF**。

理由：PDF 体积大；Zotero 与 EndNote 各自管理本地附件，重复打包纯属冗余；留下 DOI 与链接，全文随时可按需重新获取。打包结构因此保持轻量。

### 6. 面板与工具共用同一套核心，不可能漂移

面板的每个模块、agent 的每个工具，调的都是 `lib/` 里**同一个函数**。面板走自己的 `/bohrium-refman` RPC 通道，工具走 DSH 工具注册。`lib/service.js` 里**没有任何一个端点重新实现过一项能力**。

**优势**：两个面孔不会各自长歪。`ping` 端点会显式汇报本机能力（样式三源是否可用、引擎是否装载、Zotero 可读可写、EndNote 只读），面板据此渲染，而不是硬编码假设。

---

## 三、两张面孔

### 面孔一：8 个 agent 工具

| 工具 | 干什么 |
| --- | --- |
| `ref_lookup` | 把一个 DOI / PMID / arXiv id / ISBN / 标题作者串解析成**已校验**的元数据；多源逐字段合并，分歧照报 |
| `ref_parse` | 把**粘贴的参考列表文本**切成条目并读成结构化记录（编号、项目符号、一行一条、空行分块；APA / Vancouver / GB/T 7714 / CNKI；跨行条目） |
| `ref_check` | 用权威源检查一份列表，按上述四种结果逐条定性；结果可直接存入集合 |
| `ref_import` | 从文件读入（RIS / BibTeX / EndNote XML / CSL-JSON），可带 `verify` 逐条复核更正 |
| `ref_library` | 直接从**本地 Zotero 或 EndNote 库**读记录，不必先导出文件 |
| `ref_format` | 按目标样式**一次性重排整份列表**；`action:"list"` 列出本机可用样式 |
| `ref_export` | 写出纯元数据文献包（文件夹 + ZIP） |
| `ref_collections` | 管理本机命名集合：列出、加载、删除 |

### 面孔二：7 个页面的图形面板

侧栏底部一个图标（"三层引文卡"，`order 30`）打开中央面板。**七个模块各自独立成页**，顶部导航一次只显示一页：

| 页面 | 干什么 |
| --- | --- |
| 核验列表 | 一键核验：切分与校验一趟走完，进度条 + 逐条判定 + 单条重核 |
| 文库 | 把单个 DOI/PMID/arXiv id 解析进集合；打开或删除任何已存集合；每条记录有「引用」按钮，一键复制文内引用 |
| 格式修改 | 选集合与样式（内置 / 本机 EndNote 样式 / CSL 库，可按期刊名搜索），或写自定义模板；书目表与文内引用都可一键复制 |
| Zotero | 状态、分类列表、按分类或全库读取，以及**写回** |
| EndNote | 库发现（记录数 / 带 DOI 数）、按库读取或关键词搜索 |
| 同步状态 | 一个按钮汇报每个源**实际**能做到什么（读 / 写） |
| 导出 | 写文献包：包名、样式、是否校验、是否打 ZIP，可用原生选择器挑文件夹 |

---

## 四、模块逐个介绍

### 核心模型层

#### `lib/model.js` — 内部参考模型（17 KB）
内部规范就是 CSL-JSON。负责：类型映射 `toCslType`、DOI 清洗 `cleanDoi`、标识符识别 `detectIdentifier`（doi / pmid / arxiv / isbn / query 五类）、作者规范化 `normalizeAuthors`/`makeAuthor`、姓氏与缩写 `familyOf`/`initialsOf`（可配点号、空格、大写；识别 CJK 姓名）、日期读取 `readDate`/`yearOf`、去标记 `stripMarkup`、空值判定 `hasContent`、引文键 `citationKeyOf`、重复判定 `sameRecord`，以及 CSL 类型 → EndNote 参考类型的编号表 `ENDNOTE_REF_TYPE`。

**关键态度**：找不到的字段**留空**，绝不编造。类型映射保留全部粒度，不把所有类型都折成 `article-journal`。

#### `lib/parse.js` — 从散文里读出参考列表（22 KB）
其他模块都接收结构化记录或整个文件，只有它接收**文本**——从稿件里粘出来的参考文献段，或 AI 在一段话下面写的、带着编造 DOI 和错乱作者的引用列表。

**切分是锚定的，不是按样式套模板**：每条引用都会把年份、文献类型标记（`[J]`/`[M]`）或卷号放在一个相对标题的已知位置，于是标题可以在**两个锚点之间**被定位，而不是靠猜。

分层切分，最强的信号先赢：空行分隔 > 编号/项目符号 > 行数即条目数。编号按**序列**校验而非逐行，否则标题里的一个连号会把条目劈成两半。

**态度**：切错会把一条变成两条，漏切会把两条粘成一条，两种都会**报出来而绝不静默修复**。定位不到的字段**留空不加**——没有年份的记录是诚实的，年份错的不是。每条都保留印刷原文 `raw` 字段，供对照。

#### `lib/sources.js` — 权威元数据源（17 KB）
`doi.org` 内容协商、Crossref、OpenAlex、PubMed、arXiv。导出 `resolveDoiAcrossSources(doi)`——用 `Promise.allSettled` 并发问所有源，**单源失败不致命**，返回 `{records, failures}`；`describeFailure` 把失败翻译成人话。

OpenAlex 的摘要存的是**倒排索引**，`deinvertAbstract` 把它还原成正文。PubMed 的 DOI 从 `ELocationID` / `ArticleId` 里正则提取。

### 校验层

#### `lib/verify.js` — 跨源校验（12 KB）
逐字段优先级合并 + 冲突报告。暴露 `MERGED_FIELDS`（17 个可合并字段）。`strict` 模式只保留**至少两个源都同意**的字段，丢掉单源字段。

**关键保障**：源不认识的字段**保留导入值**，不会变成空——一次校验永远只会更正一条引用，不会损坏它。

#### `lib/check.js` — 对照权威源检查（12 KB）
处理"别人写的参考文献"这个场景：一个不存在的 DOI，或者根本没有 DOI。

- 并发受控：`mapLimit(dois, 4)` 与 `mapLimit(titleTargets, 3)`，不把 API 打爆
- **同一 DOI 只查一次**——一条重复引用不该多花一轮网络
- 标题搜索是昂贵的那一步，因此**有上限且上限被明说**（`DEFAULT_CHECK_LIMIT 25`，"跳过了 N 条"照实报告）
- 标题匹配先并发问 Crossref 与 OpenAlex（`rows:5`），再打分，`MIN_TITLE_MATCH 0.82`

### 样式与渲染层

#### `lib/styles.js` — 引用样式（22 KB）
两条渲染路径共用一个接口：

1. **内置 8 种**，纯手写、不需要网络也不需要引擎：Vancouver、APA、Chicago (author-date)、IEEE、Nature、GB/T 7714-2015、MLA、Harvard。数值样式按引文顺序编号，著者-年份样式按作者与年份排序。
2. **任意 CSL 样式**：调用方把样式 XML 传进 `csl`，交给 vendored citeproc 引擎。

两条路径返回**同形结果**（`{styleTitle, kind, entries, bibliography, citation, warnings}`），调用方不需要知道走的是哪条。自定义模板走 `formatTemplate`，字段占位符 `{author}`、`{year}` 等。

#### `lib/citeproc.js` + `vendor/` — CSL 引擎（6 KB + 967 KB + 33 KB）
`vendor/citeproc.mjs` 是上游 citeproc-js **2.4.63** 的构建，**转为 ESM 后原样随包携带**，所以插件**离线也能渲染任意 CSL 样式**——运行时装 npm 包、连不了网都不构成障碍，也不需在运行时 `require` 一个 CommonJS 文件。样式 XML 本身仍可按需下载（见 `stylelib.js`）。

**调用次序是有坑的**：`new CSL.Engine` → `setOutputFormat('text')` → `opt.development_extensions.wrap_url_and_doi = true` → **必须先 `updateItems(ids)` 再 `makeBibliography()`**；跳过 `updateItems` 会**静默返回空**。

#### `lib/stylelib.js` — 样式库与匹配（47 KB）
三个来源合成一张可搜索的目录：

1. **builtin** — 上面那 8 种手写样式
2. **local** — 本机所有 `.csl`（Zotero 样式目录与 profile 副本；本机 15 个）
3. **csl** — CSL 官方仓库索引（**10,869 条**，其中独立样式 2,865 条）
4. **ens** — 本机 EndNote 目录下所有 `.ens`（**518 个**，跨 5 个目录）

EndNote 样式靠**期刊名**匹配到 CSL：逐词展开缩写、去掉填充词、再去空格折叠，然后用**首词闸门**拒绝跨期刊的错配，而不是硬猜。

**每一行只带一个 `value` 字段**，那就是该交给格式化器的字符串：内置样式是它自己的 id，其余是 `csl:<slug>`。`value` 为空的行代表**没有任何东西能渲染它**——面板会显示但**不允许选中**。

**不做的事**：本机有 64 个 `.ens` 在 CSL 索引里**确实没有对应**（不是匹配不到）。它们被标为「无 CSL 对应」，**绝不用别的样式冒充**。

#### `lib/ens.js` — EndNote `.ens` 样式元数据（8.5 KB）
`.ens` 是一个嵌套 chunk 存储：`tag(2) flags(2) length(4)` 大端头，之后是 `length - 8` 字节正文，同级之间用 `FB FB` 分隔，内部文本是 UTF-16BE。**这个布局是 EndNote 自己的，没有公开文档**——本模块读的 tag 是在本机 518 个样式上**实测**出来的：`0x1010` 名称、`0x1013` 短名、`0x1014` 学科、`0x1015` 指南、`0x1017` 出版社。名称缺失时用文件名兜底。

### 本地库读取层

#### `lib/zotero.js` — 读 Zotero 本地库（9.7 KB）
Zotero 7+ 在 `127.0.0.1:23119` 提供本地读 API（需在 Settings > Advanced 手动开启）。该 API 返回的就是规范 CSL-JSON，也就是本插件的内部模型，所以**读 Zotero 零转换**。

`zoteroStatus` 先探 `/connector/ping` 拿版本号，再探条目数；**任何失败都不抛**，而是返回带 `note` / `error` 的结构。支持按分类读取、全库读取、关键词过滤、分页（每页 100）。

#### `lib/zotero-write.js` — 写回 Zotero（15 KB）
**读是开放的，写不是。** Zotero 的本地 API 只在带本地 API key 时接受写入，而 key 只能由用户亲手铸造：`POST /api/local/authorize` 会在 Zotero 里弹一个原生对话框，三个选项 Allow / Always Allow / Deny。选 **Always Allow** 会返回一个长期 key。

**踩过的坑（都已处理）**：不带 `Zotero-Server-ID` 头，授权请求直接返回 **HTTP 428 且弹窗根本不出现**——所以必须先读 `/items/top` 的响应头拿到 server id；写入路径是 `POST /api/users/0/items`；单次写入上限 50 条（`MAX_WRITE_ITEMS`）。作者映射必须**直接取 `author.given`**（曾误用缩写函数把全名缩写掉）。401 时清掉本地 key 并提示重新授权。

#### `lib/enl.js` — 读 EndNote 库（22 KB）
EndNote 21 **没有 COM 接口**（`EndNote.Application` 未注册）。但 `.enl` 库**本身就是一个 SQLite 数据库**，而 Node 自带 `node:sqlite`。

**只读打开**，因此从不写入、锁定或迁移用户的库——这是对运行中的库的**真实读取**，不是文件级交换。

两个关键细节：
- **影子库**：EndNote 在 `<library>.Data/sdb/sdb.eni` 维护一份实时副本。它重要有两个原因：EndNote 对打开着的 `.enl` 持**独占锁**（复制也没用），而 `.enl` 只在保存时刷盘，所以影子库常有 `.enl` 还没有的记录（实测同一库 **143 条 vs 28 条**）。`openLibrary` 在两者之间**按 mtime 取较新者**，平手取 `.enl`。
- 字段位置不直观：DOI 在 `electronic_resource_number`（不是 `clean_doi` 列），期刊名在 `secondary_title`，作者用 `\r` 分隔。

#### `lib/store.js` — 本机命名集合（7.7 KB）
一个集合就是 `~/.dsh/bohrium-refman/collections/` 下一个 JSON 文件。**存成普通文件**意味着同一份存储原样搬到玻尔主机就能用，而且人可以不用插件直接读或改一个集合。

### 产出层

#### `lib/formats.js` — 纯元数据交换格式（29 KB）
RIS、BibTeX、EndNote XML 是 Zotero 与 EndNote **都不需要转换器**就能导入的三种文件，所以由它们构成的包在两个软件里都能直接打开。CSL-JSON 与 CSV 一并带上：前者是无损母本，后者供人眼扫。

**这里只写结构化元数据，不写 PDF、不写附件。**

#### `lib/pack.js` — 文献包（14 KB）
包就是交付物：一个文件夹（可选再打 ZIP），Zotero 与 EndNote 各自直接打开。内含：

| 文件 | 用途 |
| --- | --- |
| `refs.csl.json` | 无损母本 |
| `refs.ris` | Zotero / EndNote 直接导入 |
| `refs.bib` | BibTeX |
| `refs.endnote.xml` | EndNote XML |
| `refs.csv` | 供人眼扫（带 BOM，Excel 不乱码） |
| `references.txt` | 已渲染的参考文献表 |
| `MANIFEST.json` | 记录数、样式、是否校验过、格式版本 |
| `README.md` | 告诉接收方怎么在两个软件里打开（**语言跟随记录本身**——中文文献得中文说明） |

**占位行在这里统一丢弃**：这是每个包都会经过的唯一一处，所以空条目无论从哪来（内联传入、库读取、文件导入）都到不了交付物。

#### `lib/zip.js` — 最小 ZIP 写入器（3.6 KB）
包是一个文件夹，落到磁盘后交给 Zotero 或 EndNote 都容易；但**能从对话里传出去的只有一个文件**。零依赖写 store/deflate ZIP：本地头 + 中央目录 + 中央目录结束记录，任何解压工具都能解。

### 界面层

#### `lib/service.js` — `/bohrium-refman` RPC 端点表（43 KB）
这是面板唯一面向 DSH 的部分：说 Connection RPC 的信封格式，转发给`lib/` 核心。**24 个端点**：`ping`、`styles`、`stylesRefresh`、`styleInfo`、`ensStyleInfo`、`collections`、`collection`、`search`、`searchOnline`、`format`、`lookup`、`parse`、`check`、`zoteroStatus`、`zoteroAuthorize`、`zoteroForget`、`zoteroWrite`、`zoteroCollections`、`zoteroRead`、`endnoteLibraries`、`endnoteRead`、`syncStatus`、`export`、`remove`。

**永不抛**：错误一律落成 `{ok:false, error:{code, message, details, remedy}}`，`code` 只有 `bad-request` / `unsupported` / `not-found` / `internal` 四种，且能带修复提示（例如 `remedy:'reauthorize'`、`remedy:'enableLocalApi'`）。

**双载体并存**：Connection 通道（带鉴权）与 `webServer` 前缀路由（保底）**同时**注册。浏览器对 `handle()` 送不到的 channel 会退化成 POST 到 `<channel>/<endpoint>`，所以只注册 Connection 会让面板打到静态兜底、每个页面报 `HTTP 405`。两个载体服务不同客户端，谁也不蕴含谁。

#### `index.js` — DSH 工具面（65 KB）
8 个工具的注册与渲染。每个工具同时给出：原生 JSON Schema 参数、输出 schema、文本渲染（`render`）、`presentCall` 卡片、`timeoutMs`、`isConcurrencySafe`。

**注意**：这里刻意**不 import `@deepseek-ai/dsh-tools`**（profile 里解析不到），而是直接用 `ctx.tools.register()` 传原生 JSON Schema——与 `@liustack/modlens` 同一套零依赖写法。

#### `client.js` — 浏览器面板（119 KB）
七个页面、每页独立窗口控件、内容级折叠、主题令牌、自绘下拉、RPC 客户端都在这里。详见下一节。

---

## 五、优化详情

以下数字都是**本机实测**，不是估计。

### 1. 样式匹配：14 s → 4 s（冷）/ 1.3 s（热）

| 指标 | 优化前 | 优化后 |
| --- | --- | --- |
| 单次全量匹配（518 个 `.ens`，冷） | 14.1–14.4 s | ~4.0 s |
| 再来一次（热） | 13.8–14.1 s | ~1.3 s |
| 样式目录端点（空查询 400 行） | — | 冷 4.1 s / 热 1.2 s |
| **匹配结果覆盖** | 310 / 118 / 26 / 64 | **完全一致** |

**做了什么**：1,351 个待比对字符串（每个样式的文件名、样式名、短标题）实际只折叠成 **645 个不同规范名**——同一样式三个字段常归一化到一起，不同期刊样式也大量重名。而解开一个名字要 8–45 ms 的字符打分，于是**解过的名字记下来，重复的直接取**。

配套的记忆化：名称归一化、缩写变体展开、3-gram 集合、编辑距离，都按输入缓存；索引里的重复拼写按规范名**先去重再打分**；索引数组按**文件 mtime 复用同一对象身份**，使 matcher（WeakMap 按数组身份缓存）不再每次重建。

**结果一个字没变**——覆盖分布 310 精确 / 118 近似 / 26 微弱 / 64 无对应，两侧完全一致。

### 2. CSL 索引缓存：每次重下 1.8 MB → 18 ms

**症状**：`cslIndex()` 每次都报 `source:'network'`，`styles` 端点耗时 **5321 ms**。

**根因**：缓存文件（1,847,567 字节）写成**已扁平**的行（键是 `slug`），读回时却按官方仓库的**原始**形状解析（键是 `name`）→ 10,869 条全被判为空 → 判定"没有可用缓存" → 每次重新联网下载再重新扁平化。

**修复**：抽出 `flattenIndexRow`，**同时接受两种形状**。修复后 `cslIndex()` → `entries 10869, source: cache, ms 18`。

### 3. EndNote 样式选中 → 渲染必然失败（功能性缺陷）

**症状**：`format` 收到 `style:"ens:Nature"` 一律 `HTTP 404 not-found`——**选中任何 EndNote 样式都会失败**。

**根因**：`ens:<slug>` 命名的是磁盘上的 `.ens` 文件，**不是任何可取的 CSL 样式**；而选择器把行 `id`（`ens:<slug>`）优先于 slug 送了出去。

**修复（三层一致）**：`catalog()` 每行新增 `value` 字段（就是该传的字符串）；面板优先用 `row.value`，`value` 为空的行显示但不可点；`index.js` 的 `action:'list'` 逐行引用 `value`。同时新增 `cslSlugForSelector()`，让**浏览器还拿着旧面板**时送出的 `ens:<slug>` 仍能解析（只查磁盘缓存，**绝不联网**）。

### 4. Zotero 写回：页码范围一直静默丢失（功能性缺陷）

`toZoteroItem` 读 CSL 的 `page` 却写 Zotero 的 `pages`，**页码范围从未写入过**。真机验证时从 Zotero 读回条目才暴露出来。已修。

真机验证结果：写入 1 条 → `written:1, failed:0`；从 Zotero API 读回核对，`itemType`、三位 creator 的 first/last name、`publicationTitle`、`volume`、`issue`、`pages 54-58`、`date`、`DOI`、`url`、`language`、`abstractNote` **全部正确**。

### 5. 深色主题下弹层白底浅字（可读性缺陷）

**根因**：`.brm-picker-list{background:canvas}` —— 在未声明 `color-scheme` 时 `canvas` 解析成**白色**。

**修复**：全部改用 `--brm-*` 令牌（各带 `--dsw-*` 应用令牌 + 深色字面量兜底）；下拉弹层改为**自绘 popup** 而非原生 `<select>`（原生弹层归浏览器管，深色主题下必然变白），深色半透明 + 毛玻璃 + 统一边框阴影；面板根节点声明 `color-scheme` 与 `data-scheme`，从 client `theme` 服务读取并跟随 `theme/change` 事件。

**对比度**：白字在品牌蓝 `#3b82f6` 上只有 **3.68:1**，不够 AA 的 4.5:1。故新增 `--brm-accent-strong`（品牌蓝向近黑混色）：深色方案 **5.2:1**、浅色方案 **6.3:1**，都用**真算比值**的断言钉住（而不是相信注释）。禁用态从 `opacity .55` 提到 `.72`（约 4.6:1）。

### 6. 面板从"一屏浮动窗口"到"七页"

需求先是区块可拖动可缩放，随后明确为**每模块单独一页、一次只显示一页**。最终形态：

- 顶部 rail 切页，**只挂载当前页的模块**——一个模块加载失败带不崩其它页
- 当前页记在 `localStorage`，重开回到上次那页
- 每页自带**缩放**（75/85/100/115/130%，只改 `max-width`，不触发整页重排、字号不糊）与**折叠**（动画只走 `transform`/`opacity`，`prefers-reduced-motion` 关动画；折叠后 `display:none`，长列表真的不占布局），状态逐页记忆
- 页面留了原生的**逐页窗口控件**（`−` `%` `+` 与 `▾`/`▸`）——上一轮改版时它们曾随浮动窗口组件一起被删掉，已按页恢复等价实现

### 7. 缩放/折叠下沉到内容层级

文库页的**集合列表**与**集合内的文献详情**各自是独立可折叠、可缩放的块，各有自己的 `−` `%` `+` 与折叠键、各自的记忆键（`block-zoom` / `block-fold`）与各自的滚动区。**折叠列表不会折叠它所在的页，也不会折叠列表打开出来的详情。**

每页正文独立滚动（`overflow-y:auto` + `max-height`），鼠标滚轮能到长列表每一行，不会在裁切边缘停住。

---

## 六、边界（做不到的，写在界面上）

- **Zotero**：可读**可写**，但写需要用户在 Zotero 弹窗里授权一次（选 Always Allow 则长期有效）；本地 API 需用户在 Settings > Advanced 手动开启。
- **EndNote**：**只读**。EndNote 没有本地 API、没有 COM 自动化，所以它的库从磁盘直读，而记录是**通过导出的文献包**回去的。
- **"同步"指的是单向读取，不是实时双向同步。**
- **不做全文**：只处理元数据，不读 PDF 正文。
- **玻尔侧**：`lib/` 是纯 Node 零平台依赖，可整块搬过去；DSH 适配层只在 `index.js`。

---

## 七、验收

| 层 | 结果 |
| --- | --- |
| 离线测试 | **319 / 319** |
| 联网测试 | **323 / 323** |
| 真 client.js + 真 HTTP 驱动面板 | 逐页缩放 / 折叠 / 落盘全部通过 |
| 线上端点实测 | `ping` / `styles` / `format` / `syncStatus` / `zoteroStatus` / `endnoteLibraries` / `export` 全通 |
| 插件热重载 | 关→开 均 `application: applied`、`warnings: []` |
| Zotero 写回真机 | 写入 1 条，读回字段逐项核对正确 |
| 编码 | 全包扫描零 `U+FFFD` |
