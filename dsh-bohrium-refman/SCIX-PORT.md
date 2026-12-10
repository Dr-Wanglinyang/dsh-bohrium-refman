# SciX 移植说明（dsh-bohrium-refman）

原始包 `dsh-bohrium-refman` 为 DSH 与 Bohrium 宿主同时设计，`lib/` 为纯 Node、
无宿主依赖，因此移植只动了宿主适配层。以下为相对原包的改动：

1. **宿主模块注入** — `index.js`
   - `inject` 由 `['tools']` 改为 `['tools', 'webServer']`：面板 RPC 的 `webServer`
     前缀路由是 SciX 中浏览器面板的保底载体，必须在 inject 中显式声明才能注册。
   - 移除 `ctx.inject(['connection'], …)` 的“连接服务延迟重装”逻辑：SciX 宿主无
     `connection` 服务，且 webServer 路由已保证可用。

2. **客户端 manifest** — `package.json`
   - `dsh.client.inject` 原本指向 `@deepseek-ai/dsh-client-connection`（DSH 专属，
     不在 SciX 允许的 18 个客户端注入包内），已移除；`connection` 是 SciX 客户端的
     基础服务，`client.js` 的 `connectionOf(ctx)` 软解析仍能取到。
   - 移除 `immediately: true`，保留 `"platform": "web"`。
   - 新增 `displayName: "参考文献管理"` 供商店/插件详情展示。

3. **数据目录** — `lib/store.js`
   - `dataDir()` 现在优先 `$DSH_HOME/bohrium-refman`（即 SciX 宿主数据目录），
     其次回退 `~/.dsh/bohrium-refman`；`DSH_BOHRIUM_REFMAN_DIR` 仍可整体重定向。

4. **Zotero 授权应用名** — `lib/zotero-write.js`
   - 授权弹窗默认应用名由 `DeepSeek Harness reference manager` 改为
     `Bohrium Reference Manager`。

未改动的部分：八个 agent 工具（`ref_lookup` / `ref_parse` / `ref_check` /
`ref_import` / `ref_library` / `ref_format` / `ref_export` / `ref_collections`）、
`/bohrium-refman` RPC 端点表、七页面板、CSL/EndNote/Zotero 读写核心、集合存储。

## Zotero 接入（读 + 写 + 权限控制）

- **读**：`GET 127.0.0.1:23119/api/users/0/...`，需在 Zotero
  设置 → 高级 → 勾选“允许本机其他应用与 Zotero 通信”。`DSH_ZOTERO_API_URL` 可改地址。
- **写**：本地 API 只开放读；写入需先 `POST /api/local/authorize` 弹出 Zotero 原生
  授权框（Allow / Always Allow / Deny）。选“Always Allow”返回持久 key，存于
  `zotero-key.json`；单次 key 或撤销的 key 会立即被遗忘并提示重新授权。
- 每次写请求带 `Zotero-Server-ID` 头（先从读响应取），否则 Zotero 返回 428 不弹框。
- 单次写入上限 50 条，`zotero-write.js` 写入前校验。

## 安装验证

- `validate_bundle` → `ok: true`，无警告、无诊断。
- `install_bundle` → `application: "applied"`。
- `list_bundles` → `enabled: true`，`hasBackend: true`、`hasClient: true`，
  `activationErrors: []`；`list_plugins` 中 `bohrium-refman` 与
  `bohrium-refman-skills` 均处于 `active`。

## AI 交互 / 用户体验增强（9 项）

1. **Bundled skill**（`skills/bohrium-refman/SKILL.md` + `@deepseek-ai/dsh-skill-filesystem`
   行）：`/` 菜单可见、模型可主动加载，写明 8 个工具的触发时机与四条判定约束。
2. **核验结果落进正文**：右侧栏面板的「格式修改」页多一个「插入到草稿」按钮，把
   排版好的参考文献表写入当前草稿（`inputActions.insertText`）。
3. **后台任务**：`ref_check` 新增 `background: true` 参数，`jobs` 服务可用时转后台
   运行，完成后回报会话；不可用时回退同步，不破坏原行为。
4. **结构化工具卡片**：`tool.call.toolview` 为 `ref_check` 渲染四判定（verified /
   matched / dead-doi / unmatched）速览卡。
5. **右侧栏标签页**：`sidebarRightTabs` + `sidebar.right.pane.tab` 复用同一面板，
   边聊边核验，不离开对话。
6. **文件预览器**：`.bib`/`.bibtex`/`.ris`/`.enw` 打开即解析成条目，可一键存入集合
   （宿主新增 `importText` RPC 端点）。
7. **编辑器 dock 按钮**：`conversation.composer.dock` 一键打开右侧栏参考文献页。
8. **设置区**：`settings.section` 显示 Zotero 状态、授权/清除授权。
9. **通知 + 样式实时预览**：写入 Zotero / 导出完成用 `scix.notify` toast；「格式修改」
   页在改动样式/模板时防抖自动重排。
