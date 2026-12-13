# 关于页接线台账（2026-12-08）

> **2026-12-12 复核**：本页是 2026-12-08 快照，其中部分条目已被后续 UI 重建修掉。**仍存在**的缺口与**已修**清单在 `docs/known-issues/known-gaps.md` 的 G-46–G-52 与复核说明。
>
> 作用域：`src/client/about/AboutPanel.tsx`（正文）+ `src/client/about/about-view.ts`（元数据/状态行/升级命令/更新视图纯函数）+ `src/client/about/ReleaseNotesDialog.tsx` + `src/client/about/PluginUpdateDialog.tsx` + `src/client/about/ReleaseBody.tsx`（共享正文渲染）+ `src/client/about/release-notes-view.ts`（GitHub Releases 客户端）+ `src/client/about/plugin-update-view.ts`（失败码映射）+ `src/ui/release-notes-prompt.ts`（自动弹判定）+ 壳层装配（`activeTask.kind === 'about'` **和** 壳层自己的 `ReleaseNotesDialog` 实例）。
> 目的：回答「关于页上每一个能点的东西，点下去接了什��；哪些定义出来的能力到不了界面」。
> 方法：`code-investigation` 口径 —— grep 定位 + 定点读；**未运行 `npm test` / `npm run build`**；**未在真机上逐个点击**（§6 给复验口径）。
> 证据口径：每条带 `路径:行号`。行号 = 2026-12-08 工作副本（快照 `refs/agent-checkpoints/20261208-005028-ckpt`）。复验按符号名 grep。

---

## 0 结论

**关于 = 5 张卡 + 2 个弹窗（其中「更新内容」弹窗有 2 个独立实例）。可点项 17 个，16 个有真实去处，1 个是纯链接行；0 个「点了没反应」。**

先给一条结构性事实：**`ReleaseNotesDialog` 被挂载两次** —— 一次由壳层自动判定弹（`ConfigManagerSection.tsx:761`），一次由关于页「更新内容」按钮开（`AboutPanel.tsx:262`）。两个实例各有独立 `state`、各拉一次 GitHub、各有自己的「永不提示」。这是本页最结构性的问题（A1）。

缺口：

| 类 | 数量 | 形态 |
| --- | --- | --- |
| A | 7 | 能力到不了 / 状态丢失 / 重复实例（A1–A7） |
| B | 3 | 死字段 / 悬停才可见的说明 / 两处派生同一 URL（B1–B3） |
| C | 2 | 设计边界，需用户点头（C1–C2） |

最严重一条：**更新成功后的「已更新到 vX，待重启」只活在组件 state 里，关掉面板即蒸发** → 重开面板再点「检查更新」会再弹一次「立即更新」（A2）。

---

## 1 层级与关系

### 1.1 挂载链

| 层 | 内容 | 证据 |
| --- | --- | --- |
| 壳 | `activeTask.kind === 'about'` → `<AboutPanel api t/>` | `src/client/ConfigManagerSection.tsx:693` |
| TaskShell | 标题 `task.title.about` =「关于」；`escToClose = true`；`resetKey = 'about'` | `:622`、`:626`、`:628` |
| 正文根节点 | `.viewBody`（与历史页同、与活动页不同） | `AboutPanel.tsx:112` |
| 壳层第二实例 | `<ReleaseNotesDialog open={releaseNotesOpen} …/>` —— 自动弹，与关于页**无关** | `ConfigManagerSection.tsx:760-767` |

### 1.2 正文区块树（5 张卡，顺序固定）

| # | 卡 | 内容 | 何时出现 | 证据 |
| --- | --- | --- | --- | --- |
| 1 | 项目信息卡 | 骨架（3 行）/ 错误横幅 / 4 枚 Badge（官方·版本·DSH·平台）/ 诊断行 / 「复制环境信息」 | 恒在 | `AboutPanel.tsx:114-153` |
| 2 | 版本更新卡 | 当前版本 Badge + 状态 Badge（已是最新 / 有新版本 / 已更新 / 检查失败）/ 「立即更新」/ 升级命令 + 「复制命令」/ 「检查更新·重新检查」 | 恒在 | `:158-207` |
| 3 | 相关链接卡 | Star（ghost）+ 仓库/文档/Issues/更新内容 + 作者外链 | 恒在 | `:210-235` |
| 4 | CLI 救援工具卡 | 安装命令 `<pre>` + 4 条命令说明 + 文档按钮 | 恒在 | `:238-252` |
| 5 | 访问范围卡 | 一句 hint（**无按钮、无链接、无复制**） | 恒在 | `:256-259` |
| — | `ReleaseNotesDialog` | 版本更新内容弹窗（无限滚动） | 点「更新内容」 | `:262-276` |
| — | `PluginUpdateDialog` | 「更新到 vX」弹窗 | `updateView.kind === 'available' && command !== null` | `:280-293` |

### 1.3 第 1 张卡的三段（互斥渲染）

| 段 | 条件 | 证据 |
| --- | --- | --- |
| 骨架 `Skeleton count={3}` | `state.loading` | `:115` |
| 错误 `ErrorBanner` + 重试 | `state.loadError !== null` | `:116-118` |
| 徽章行 + 诊断行 + 复制 | `state.rows !== null` | `:119-152` |

### 1.4 诊断行（`aboutStatusRows` 的 `diagnostics`）

| 行 | 内容 | 条件 |
| --- | --- | --- |
| 标签 | `about.diag.label`，带 `about.diag.hint` 悬停 | 恒在 |
| 目录 | `{homeDir}/profiles/{profile}`（反斜杠归一为 `/`） | 恒在 |
| 档案名 | `profile` | 恒在 |
| 插件数 | `installedPluginCount ?? 0` | 恒在 |
| 黄条 | 「profile 的 package.json 读不出来（清单必然为空）」 | `profileManifestReadable === false` |

整行仅在 `homeDir` 与 `profile` **都是非空字符串**时出现（老宿主 → 整段隐藏）。证据：`about-view.ts:135-145`；`AboutPanel.tsx:130-140`。

---

## 2 功能入口（2 条）

| # | 入口 | 行为 | 证据 |
| --- | --- | --- | --- |
| E1 | 导航条右侧「关于」图标（`AboutIcon`） | `openTask('about')` | `ConfigManagerSection.tsx:567-572` |
| E2 | 命令面板 `about.open` | `openTask('about')` | `:441`；`src/ui/commands.ts:167` |

**第二条「更新内容」入口不属于本页**：壳层在挂载时判一次 `evaluateReleaseNotesPrompt`，满足条件就自动弹一个**独立实例**（`ConfigManagerSection.tsx:234-253`）→ 见 A1。

---

## 3 每个按钮与交互元素的行为

### 3.1 项目信息卡

| 控件 | 行为 | 端点/副作用 | 证据 |
| --- | --- | --- | --- |
| 错误态「重试」 | `loadStatus()` 重读 | `GET /status` | `:117`、`:63-72` |
| 「复制环境信息」`CopyButton` | 把 `buildFeedbackSnippet(rows, t)` 写进剪贴板 | 无网络 | `:144-152`；`about-view.ts:159-171` |

`buildFeedbackSnippet` 输出 4 行（环境标题 + 插件版本 + DSH 版本 + 平台），诊断位存在时再加 `profile` 与目录两行；**不含任何凭据**（`about-view.ts:147-158` 记录了理由）。

### 3.2 版本更新卡（本页唯一的主按钮所在）

| 控件 | 出现条件 | 行为 | 端点 | 证据 |
| --- | --- | --- | --- | --- |
| 「检查更新」/「重新检查」 | 恒在 | 首次 `force=false`（走宿主 10 分钟缓存）；之后 `force=true`（绕过缓存） | `GET /update-check?force=1` | `:198-206`、`:78-103` |
| 状态 Badge「已是最新」 | `kind === 'upToDate'` | 纯展示 | — | `:164` |
| 状态 Badge「有新版本」 | `kind === 'available' && latest !== appliedVersion` | 纯展示 | — | `:168-172` |
| 状态 Badge「已更新到 vX」 | `kind === 'available' && latest === appliedVersion` | 纯展示 | — | `:165-167` |
| 状态 Badge「检查失败」 | `kind === 'failed'` | 纯展示（带原因） | — | `:173-175` |
| 「立即更新」（**唯一 primary**） | `available && command !== null && latest !== appliedVersion` | 开 `PluginUpdateDialog` | — | `:178-182` |
| 升级命令 `<pre>` | `available` 且 `command !== null` | 纯展示 | — | `:184-192` |
| 「复制命令」 | 同上 | 复制 `updateView.command` | 无网络 | `:189-191` |
| 「请在 DSH 插件页更新」hint | `available` 但 `command === null`（desktop / 未知档案） | 纯展示 | — | `:193-195`、`about-view.ts:222-226` |

升级命令形态：`dsh plugin --profile <profile> add dsh-config-manager@<latest>`（**钉精确版本**，不用 `@latest`——理由见 `about-view.ts:212-221`：pnpm `minimumReleaseAge` 会把 `@latest` 解析到旧版）。

### 3.3 相关链接卡（5 个可点元素）

| 控件 | 目标 | 证据 |
| --- | --- | --- |
| 「去 Star」（ghost，非 primary —— 见 C1） | `ABOUT_LINKS.starUrl` = 仓库页 | `:216`；`about-view.ts:104-113` |
| 「仓库」 | `ABOUT_LINKS.repoUrl` | `:219` |
| 「文档」 | `ABOUT_LINKS.docsUrl` = 仓库页 + `#readme` | `:220` |
| 「Issues」 | `ABOUT_LINKS.issuesUrl` = 仓库页 + `/issues/new/choose` | `:221` |
| 「更新内容」 | 开 `ReleaseNotesDialog` | `:222` |
| 作者名外链 | `ABOUT_META.authorUrl`，`target="_blank" rel="noreferrer"` | `:226-233` |

### 3.4 CLI 救援工具卡

| 控件 | 行为 | 证据 |
| --- | --- | --- |
| 安装命令 `<pre>` | **纯展示，无复制按钮** | `:240` |
| 4 条命令 `help/snapshots/restore/reinstall` | 纯展示（命令 + 说明） | `:241-248`；`about-view.ts:189-203` |
| 「CLI 文档」 | 外链到 README 的 CLI 段 | `:249-251` |

### 3.5 弹窗一：`ReleaseNotesDialog`（版本更新内容）

| 控件 | 行为 | 证据 |
| --- | --- | --- |
| 滚动到底（`scrollBottom < 100`） | `loadNextPage()` 无限加载（每页 5 条） | `ReleaseNotesDialog.tsx:175-182`、`:138-155` |
| 单个版本「在 GitHub 查看 ↗」 | 外链该 release | `:67-72` |
| 「重试」 | `loadFirstPage()` | `:222-224` |
| 「在 GitHub 查看」 | releases 列表页 | `:259`、`:225-227` |
| 「永不提示」 | 关窗 + `saveReleaseNotesPrompt({dismissed:true, lastSeenVersion})` | `:261-263` → `AboutPanel.tsx:271-274` |
| 「确认」 | 关窗 + `saveReleaseNotesPrompt({lastSeenVersion})` | `:264-266` → `AboutPanel.tsx:265-270` |
| `Esc` | `onClose` → **按「确认」处理**（关于页实例里 `onClose` 是 `setReleaseNotesOpen(false)`，不写 prefs） | `:165-172`；`AboutPanel.tsx:263` |

⚠ 两处 `onClose` 语义不同（C2）：壳层实例的 `onClose = handleReleaseNotesClose = handleReleaseNotesConfirm`（**会写 prefs**，`ConfigManagerSection.tsx:269-272`）；关于页实例的 `onClose` 只关窗（**不写 prefs**，`AboutPanel.tsx:263`）。

### 3.6 弹窗二：`PluginUpdateDialog`（立即更新）

| 控件 | 出现条件 | 行为 | 端点 | 证据 |
| --- | --- | --- | --- | --- |
| 「取消」 | `apply.kind === 'idle'` | 关窗 | — | `:180` |
| 「立即更新」 | 同上 | `api.applyUpdate(latest)` | `POST /update-apply` | `:181`、`:91-107` |
| 「安装中…」 | `applying` | 禁用 | — | `:177` |
| 「关闭」 | `done` | 关窗 | — | `:175` |
| 「在 GitHub 查看」（notes 失败时） | `notes.kind === 'failed'` | releases 列表页 | — | `:143` |
| 单个 release 外链 | `notes.kind === 'loaded' && release !== null` | 该 release | — | `:157-158` |

失败码 → 文案：6 个码穷尽映射（`invalid-version` / `profile-unknown` / `unsupported-profile` / `non-registry-install` / `not-newer` / `install-failed`），未知码回落宿主原文（`plugin-update-view.ts:13-26`；`PluginUpdateDialog.tsx:100-101`）。

`busy` 期间：`Modal busy` + 关闭按钮 `closeDisabled`（`:119`、`:122`）→ 用户不会以为没在装（`:11`）。

成功后：**弹窗保持打开**，黄→绿横幅 + 「请重启 DSH 生效」；`onUpdated(version)` 回填父组件（`:165-170`、`:97-98`）。绝不自动重启（`:7-8`）。

---

## 4 触发条件与状态变化

### 4.1 首屏

| 条件 | 状态 | 证据 |
| --- | --- | --- |
| 挂载 | `loadStatus()` 一次（依赖刻意留空，api 是注入单例） | `:105-109`、`:63-72` |
| `GET /status` 成功 | `rows = aboutStatusRows(status)` | `:68` |
| `GET /status` 失败 | `loadError`（渲染前 redact）+ 重试 | `:70`、`:117` |

### 4.2 更新检查的四态

| 结果 | `AboutUpdateView` | 界面 |
| --- | --- | --- |
| `!result.ok` | `failed{current,error}` | 红 Badge，带原因；**绝不显示成「已是最新」**（`about-view.ts:233`） |
| `latest <= current` | `upToDate` | 绿 Badge「已是最新」（含本地跑预发布版的情况，不提示降级） |
| `latest > current` 且档案可命令 | `available{command}` | 黄 Badge + primary「立即更新」+ 命令 + 复制 |
| `latest > current` 但档案 = `desktop`/未知 | `available{command:null}` | 黄 Badge + hint「请在 DSH 插件页更新」 |

证据：`about-view.ts:235-255`、`:222-226`；`AboutPanel.tsx:161-196`。

### 4.3 自动弹「更新到 vX」的三个前提

```text
view.kind === 'available' && view.command !== null && view.latest !== appliedVersionRef.current
```

`:88-90`。缺一条都不弹：装不了（无命令）不弹、本会话已更新过同一版本不弹。

### 4.4 「已更新」状态的存活范围

| 事件 | 状态 |
| --- | --- |
| `applyUpdate` 成功 | `appliedVersionRef = version` + `setAppliedVersion(version)`（`:288-291`） |
| 关掉关于面板 | 组件卸载 → **两者的值一起消失** |
| 重开面板 | `appliedVersion = null`、`updateView = null` → 只剩「检查更新」；再点检查若仍报 available（运行进程仍是旧版，见 `PluginUpdateDialog.tsx:7-8` 的说明）→ **再弹一次安装框** |

→ A2。

### 4.5 「更新内容」弹窗的自动触发判定（壳层）

```text
dismissed === true                          → 不弹
lastSeenVersion === undefined               → 弹（首次）
lastSeenVersion !== currentVersion          → 弹（版本变了）
否则                                        → 不弹
```

`src/ui/release-notes-prompt.ts:33-49`。判定在壳层挂载时**只跑一次**（`releaseNotesChecked` ref 守卫，`ConfigManagerSection.tsx:231-236`）；`GET /release-notes-prompt` 失败 → 静默不弹（`:249-251`）。

### 4.6 GitHub Releases 拉取的失败分档

| 情况 | 行为 | 证据 |
| --- | --- | --- |
| HTTP 403 / 429 | 抛「触发限流」本地化文案 | `release-notes-view.ts:177-179` |
| HTTP 404 | **返回空列表**（不报错） | `:180-182` |
| 其他非 2xx | 抛「拉取失败 + status」 | `:183` |
| 10 s 超时 | 抛「请求超时 N 秒」 | `:150`、`:197-201` |
| `hasMore` 推断 | `json.length >= perPage` | `:190` |

`PluginUpdateDialog` 里 release 拉取失败**不阻塞更新**（`PluginUpdateDialog.tsx:12`、`:139-146`）。

---

## 5 跳转与返回

| 动作 | 结果 | 证据 |
| --- | --- | --- |
| `← 返回` / `Esc` | 回 `origin` 页 | `ConfigManagerSection.tsx:624-626` |
| 5 个外链 | 新窗口（`Button href` / `target="_blank" rel="noreferrer"`） | `:216-233` |
| 弹窗 | 留在插件根节点的 Portal 容器内（`MODAL_ROOT_ID`），不开新 task | `ConfigManagerSection.tsx:514` |
| 面板内跳页 | **零 `runStore.patch`** —— 关于页不导航到任何其他页面 | 全文 |

→ 关于页是**只读终点视图**：能复制、能检查、能装、能外链，不能去任何别的面板/页面。

---

## 6 已接线 / 未接线 / 异常 / 待确认

### A 类：能力到不了 / 状态丢失 / 重复实例

| # | 事实 | 证据 | 影响 |
| --- | --- | --- | --- |
| **A1** | `ReleaseNotesDialog` **被挂载两次**（壳层自动弹 + 关于页手动开），两套 state、两条 GitHub 请求链、两套「永不提示」 | `ConfigManagerSection.tsx:760-767`；`AboutPanel.tsx:262-276` | 同一份数据两份 UI；`onClose` 语义还不同（C2） |
| **A2** | 「已更新到 vX，待重启」只活在组件 state，**关面板即丢** → 重开 + 再检查 → 再弹一次「立即更新」 | `AboutPanel.tsx:58-59`、`:288-291` | 重复弹窗；再点安装会走一遍注定失败的路径（第二次已无异版本） |
| **A3** | CLI 卡片的**安装命令没有复制按钮**（`CopyButton` 在本页只用了 2 次：环境信息、升级命令） | `AboutPanel.tsx:240` vs `:146`、`:190` | 用户必须手选那 60 字符的命令 |
| **A4** | 4 条 CLI 命令（`help`/`snapshots`/`restore`/`reinstall`）也只是文本，无逐条复制 | `:241-248` | 同上 |
| **A5** | 访问范围卡（issue #126）只有一句 hint，**无链接 / 无复制 / 无诊断数据** | `:256-259` | 用户读完知道「可能读不到」，但拿不到任何排查入口 |
| **A6** | 「检查更新」不显示**上次检查时间**，也不显示结果是否来自缓存（`force=false` 走宿主 10 分钟缓存） | `:198-206`；`:78-103` | 用户无法判断「已是最新」是刚查的还是 9 分钟前的 |
| **A7** | `ReleaseNotesDialog` 的 `onNeverShow` 在关于页实例里写 `{dismissed:true}`，但那只是**壳层自动弹**的开关；关于页「更新内容」按钮永远仍可点 | `:271-274`；`:222` | 「永不提示」的语义只约束自动弹，不约束手动入口 —— 文案未说明 |

### B 类：死字段 / 悬停才可见 / 两处派生

| # | 事实 | 证据 |
| --- | --- | --- |
| **B1** | `AboutStatusInput` 声明了 `installedPluginNames` / `bundles` 两个字段，`aboutStatusRows` 与 `diagnosticsRow` **都不读** | `about-view.ts:53-65` vs `:122-145` |
| **B2** | `about.update.offline` 只作为版本更新卡标签的 `title`（悬停才可见），**没有任何「离线」状态分支** | `AboutPanel.tsx:159` |
| **B3** | releases 链接两处派生：`ABOUT_LINKS.releasesUrl`（只被 `about-view.test.ts:101` 消费）与 `deriveReleasesUrl(repoUrl)`（组件真正用的） | `about-view.ts:44`、`:111`；`release-notes-view.ts:74-77`；`AboutPanel.tsx` 内两个弹窗都用后者 |

### C 类：设计边界（需用户点头）

| # | 事实 | 理由 |
| --- | --- | --- |
| **C1** | 「去 Star」是 ghost 不是 primary；全页唯一 primary 属于「立即更新」 | `AboutPanel.tsx:213-216` 记录 2026-11-13 设计稿定案：外链邀请与更新抢同一层强调时，用户会先看见「去点赞」而错过更新 |
| **C2** | 壳层实例 `onClose` = 确认（写 prefs）；关于页实例 `onClose` = 只关窗（不写 prefs） | `ConfigManagerSection.tsx:269-272` vs `AboutPanel.tsx:263`。语义不同，但用户看到的是同一个弹窗 |

### 待确认（UNVERIFIED）

| # | 问题 | 怎么验 |
| --- | --- | --- |
| U1 | 更新成功后宿主的 `update-check` 是否仍报 `available`（决定 A2 的严重度） | 真机装一次旧版 → 更新 → 不重启 → 点检查更新，看 `result.current` |
| U2 | `about.access.hint` 的实际文案是否已包含排查入口（若文案里有链接文字，A5 降级为纯文案问题） | grep 字典 |
| U3 | `about.releaseNotes.*` 一组键的 zh/en 是否齐全（本台账未跑字典完整性守卫） | 跑 `node --test tests/i18n-hardcoded-guard.test.ts` + 字典比对 |
| U4 | GitHub API 无 token 时限流（60 req/h/IP）在「无限滚动 + 两个实例」下多久触发 | 连续滚到 5 页以上，看是否出「限流」文案 |

### 复验口径

```powershell
# A1：两个挂载点
Select-String -Path src/client/ConfigManagerSection.tsx,src/client/about/AboutPanel.tsx -Pattern "ReleaseNotesDialog"
# A2：已更新状态的存活范围
Select-String -Path src/client/about/AboutPanel.tsx -Pattern "appliedVersion"
# A3：CLI 安装命令是否有复制按钮
Select-String -Path src/client/about/AboutPanel.tsx -Pattern "ABOUT_CLI|CopyButton"
# B1：死字段
Select-String -Path src/client/about/about-view.ts -Pattern "installedPluginNames|bundles"
```

---

## 7 必要的页面间流程

### 7.1 自动弹「更新内容」的完整链路（跨壳层与关于页）

```text
壳层挂载
  → GET /release-notes-prompt           (lastSeenVersion, dismissed, currentVersion)
  → evaluateReleaseNotesPrompt(...)      (纯函数，ui/release-notes-prompt.ts)
  → shouldShow ? open ReleaseNotesDialog(实例 A) : 不弹
       ├─ 确认    → POST /release-notes-prompt { lastSeenVersion }
       ├─ 永不提示 → POST /release-notes-prompt { dismissed:true, lastSeenVersion }
       └─ Esc/遮罩 → 同「确认」（壳层实例）

关于页「更新内容」按钮
  → open ReleaseNotesDialog(实例 B)
       ├─ 确认    → POST /release-notes-prompt { lastSeenVersion }
       ├─ 永不提示 → POST /release-notes-prompt { dismissed:true, lastSeenVersion }
       └─ Esc/遮罩 → 只关窗（不写 prefs）
```

证据：`ConfigManagerSection.tsx:228-272`、`:760-767`；`AboutPanel.tsx:262-276`；`src/routes/prefs.ts:101-105`；`src/sync/ui-prefs.ts`（持久化载体 `ui-prefs.json`）。

### 7.2 关于 → 历史（**不存在，也无必要**）

- 关于页无 `runStore.patch`、无 `openTask`。
- 「更新」这个动作**不写迁移历史**：`/update-apply` 走 `withMutationGate('plugin-update', …)`（`src/routes/prefs.ts:171`），全仓 `tryAppendHistory` 的调用点里没有 update-apply（对比 `import.ts` / `profiles.ts` / `snapshots.ts` / `sync.ts` 都有）。
- → **事实**：装完插件后，迁移历史里查不到这条操作。若用户以为「所有写操作都有审计」，这是认知缺口。记为 PROPOSED（要不要给自更新也记一条历史，需用户定）。

### 7.3 关于 → 环境（**不存在**）

- 「访问范围」卡说的正是环境页 `--host` / 反代相关的问题，但卡上没有跳转。
- 环境页有「维护与诊断」子视图（`docs/evidence/environment-ui-wiring.md`），是这条线索的自然落点。
- PROPOSED：访问范围卡给「去维护与诊断」→ `panel:'environment'` + `profiles.subView:'maintenance'`。

### 7.4 返回路径

| 从哪进 | 返回文案 | 返回到 |
| --- | --- | --- |
| 首页 / 产物库 / 同步 / 环境 | ← 返回{该页名} | 对应页 |

三个只读视图（活动 / 历史 / 关于）的 `origin` 都由 `openTask` 记成**当前页**，所以「← 返回」的目标随入口变化（`ConfigManagerSection.tsx:505-509`）。
