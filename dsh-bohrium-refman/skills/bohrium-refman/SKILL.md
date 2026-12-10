---
name: bohrium-refman
description: 参考文献管理与核验。当用户提到参考文献、引用、文献列表、DOI、PMID、arXiv、CSL 样式、Zotero 或 EndNote，或要求核验/补全/重排/导出参考文献时使用。
user-invocable: true
---

# 参考文献管理与核验

用本机参考文献工具链（8 个 `ref_*` 工具 + 「参考文献管理」面板）完成核验、整理与排版。工具与面板共享同一套核心，结果一致。

## 何时主动介入

- 用户贴出一段参考文献列表、DOI、PMID、arXiv 编号，或问"这条引用对不对 / 有没有造假"。
- 用户要"把参考文献改成 XXX 格式 / 期刊投稿格式"，或要导出给 Zotero/EndNote。
- 对话或草稿里出现了参考文献段落，而用户正在写论文、综述、开题/结题报告。
- 用户说"读一下我的 Zotero / EndNote 库"。

## 语言

- **用户用中文，所有工具都传 `locale: "zh"`**，报告与结论用中文；用户用英文则传 `locale: "en"`（或省略）。

## 常见说法 → 工具

| 用户说 | 工具 |
| --- | --- |
| 这条引用真假 / 查一下这个 DOI | `ref_lookup` |
| 核验这段参考文献列表 | `ref_parse` → `ref_check` |
| 把参考文献改成 APA / IEEE / Nature / GB/T 7714 | `ref_format(style: ...)` |
| 有哪些引用样式 / 投稿到某期刊用哪个 | `ref_format(action: "list", query: ...)` |
| 读我的 Zotero / EndNote | `ref_library` |
| 导出 / 打包参考文献 | `ref_export` |
| 看 / 删已存集合 | `ref_collections` |

## 核心流程

1. **核验一条**：`ref_lookup(identifier)`，DOI/PMID/arXiv 会多源交叉并逐字段合并，分歧如实报告。自由文本只返回候选、不视为已核实——用候选的 DOI 再 `ref_lookup` 一次。
2. **核验一批**：`ref_parse(text)` 先离线切分 → `ref_check(text 或 records)` 逐条判定。大列表用 `ref_check` 的 `background: true` 后台跑。
3. **读本地库**：`ref_library`（Zotero 本地 API / EndNote `.enl`），或 `ref_import` 读 `.ris`/`.bib`/`.xml`/`.json`。
4. **重排**：`ref_format`（内置 Vancouver/APA/IEEE/Nature/Chicago/Harvard/MLA/GB/T 7714，或 `csl:<slug>` 任意 CSL 样式，或自定义 `template`）。
5. **导出**：`ref_export` 生成 Zotero/EndNote 都能直接导入的纯元数据包（CSL-JSON/RIS/BibTeX/EndNote XML/CSV + 排版后的书目 + ZIP）。
6. **集合**：`ref_collections` 保存/读取/删除已核验的文献列表，供后续 `ref_format`/`ref_export` 按名字复用。

## 用集合名，别反复传大段 JSON

- 核验/解析/读取一批文献时，**优先传 `collection` 存成集合**；之后 `ref_format`/`ref_export`/`ref_check` 一律用 `collection: "名字"` 引用，**不要**把整份记录 JSON 在工具之间来回拷贝。
- 只有当用户明确要"就这一次、不落盘"时，才用内联 `records`。

## 必须遵守的约束

- **四条判定永远分开**：`verified`（DOI 解析成功）、`dead-doi`（DOI 解析不到任何源——这是"造假引用"的信号，原文保留并标红，绝不静默换成真文献）、`matched`（无 DOI 但标题命中，补上 DOI 并报告匹配分）、`unmatched`（无命中，原样保留，不猜）。**任何一条都不得丢弃。**
- 无 DOI 条目的标题匹配默认封顶 25 条，超出会报告而不是隐藏。
- 引用文献只用权威源（Crossref、OpenAlex、doi.org、PubMed、arXiv），不得臆造 DOI、标题或元数据；搜不到 ≠ 不存在。
- Zotero 写入需用户在 Zotero 弹窗授权一次（选 Always Allow 免后续弹窗）；读取只读，EndNote 无写 API（只能导出包导入）。
- **删除集合不可恢复**：调用 `ref_collections(action: "delete")` 前必须先向用户确认，得到明确同意再删。

## 面板里的「引用 / 复制」按钮（用户侧）

- 用户在「文库」页每条记录、「格式修改」页的书目表和文内引用旁，都能一键「引用 / 复制」把引文文本写进系统剪贴板。
- 这不经过你；用户随后若要把这些引文再核验 / 重排 / 导出，仍走上面的 `ref_*` 工具。

## 结果如何交给用户

- 核验/排版结果用简洁的要点或表格呈现，`dead-doi` 与字段分歧要显眼。
- 写完稿子后，主动问一句是否要把参考文献按目标期刊样式重排并导出。
