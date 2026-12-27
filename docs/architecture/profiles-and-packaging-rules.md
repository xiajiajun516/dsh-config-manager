# Profile / 插件数据 / 打包与发版：硬判据

> 定位：本域架构与不变量说明 ｜ 真源：src/ 与对应单测 ｜ 最后核对：2026-12-27
>
> 由 `AGENTS.md` 迁出（2026-12-11），判据语义与证据指针原样保留。
> 改规则 = 改这里；实测证据 → `docs/evidence/profiles-and-instances.md`、`docs/evidence/git-and-release.md`、`docs/evidence/dsh-go-native-plugin.md`；发版流程 → `DEVELOPERS.md`、`docs/contributing/versioning.md`。

## Profile 与隔离实例

- **DSH 没有「默认 / 下次启动 profile」状态**：只由启动参数决定，不写 `<dataDir>/next-profile`。
- **`desktop` 是 Electron 独占保留档案**：启动/删除/改名均以 `managedProfile` 拒绝；版本只取 `profileContext.installAnchor`。
- **复制档案**：拷完须 `relinkCopiedTree`；整树走 async fs；`includeNodeModules=false` 同时跳过 `node_modules` 与 `.dsh-module-fallback`；失败回滚；中断残留 = 标记先行 + 只认自己的标记。
- **本插件是 bundle 包**：隔离实例挂载须进 `dsh.profile.bundles`；读路径零写入，对账只在安装成功后。
- **档案启动子进程须直启入口文件**（`shell:false`，Electron 用 `ELECTRON_RUN_AS_NODE=1`）：Windows「cmd 包装 + `detached`」会吞孙进程 stdio ⇒ 日志恒空、抓不到 token URL；上限 30 秒。
- **`cordis.patch.yml` 的 `!!js` 方言读写只有 `src/utils/patch-yaml.ts` 一处**：「存在但解析不了」拒绝覆盖（ENOENT 才是空层）；pnpm 同树布局推导也只有一处，多候选对不上不猜。
- **patch 写回须 `forceQuotes: true`**：DSH 读端是 js-yaml 4.x，不加引号会把空串 / `True` / `007` 读成 null / 布尔 / 数字；它只保**值**，**键名另有一道写前检查**（空键名 / 4.x 会改判的键 ⇒ 该项不写），裸 `!!js` 仍无保护 → `docs/evidence/profiles-and-instances.md`。
- **`pnpmWorkspace` 与 `plugins.patchFiles` 须同进同出**；`bundles` 里无依赖的层只声明、不装 npm。

## 插件数据与外部集成

- **插件数据分区收录面**：只有内置来源表 + 已安装插件自述的 `dsh.dataDirs`（包内声明绝不构成写入授权）；`cache` 与 `excludeRel` 命中永不收录；区域被环境变量覆盖即报码跳过。
- **`pluginData` / `pluginAssets` 的根是系统主目录**（`HostContext.osHomeDir`/`homeFs`），不是 `$DSH_HOME`：I/O 均 `fsForSection()`；缺 `homeFs` 显式报码，绝不退回 `ctx.fs`。`customData` 的根由用户规则（`osHome`/`dshHome`/绝对路径）决定，绝对路径走 `absoluteFsOf` 受限门面。
- **离线 CLI 收 `pluginData`**（`--sections pluginData`，区域来自已装插件自述声明，归档名带 `root/` 段；`pluginAssets` 仍只走 GUI）；`pluginFiles` 无包名即不猜。
- **dsh-Go 原生插件在 `integrations/dsh-go/config-manager/`**：只做界面，数据走宿主回环 API；包名 `local-` 三处一致，改后跑插件自带测试 + `check.mjs --load`（缺口 → `docs/evidence/dsh-go-native-plugin.md`）。
- **更新检查与自更新**：检查只读、绝不自动安装；`POST /update-apply` 过 mutation gate、钉精确版本、非 registry 与 desktop 档案带码拒绝；成功后须重启、绝不自动重启。
- **兼容性评分须能解释自己**：`compatibilityReasons()` 单一事实源、口径冻结；界面只做「原因→字典键」，禁渲染裸枚举。

## 打包、安装与发版

- **client bundle 是 cjs + `window.__ModuleLoader__.load`**：CSS Modules 只认 `.module.css`；`style` 只允许极小修补；宿主模块表里的包只能帧内惰取 + try/catch + 回落（`src/client/common/primitives/host-primitives.ts`）。
- **`file:` spec 打包前须 `stat` 判形态**；git 源安装需 `scripts.prepare` + pnpm 11 `allowBuilds`。
- **EOL 与 pnpm 11**：EOL 由根 `.gitattributes` 钉死，源码字面量守卫须在读取入口折 LF；pnpm 11 `minimumReleaseAge` 会让 `@latest` 装旧版 —— 用精确版本或设 0。
- **版本号按 SemVer 判定**：修复 = PATCH、兼容新增 = MINOR、破公开契约 = MAJOR；`0.1.z` 只放修复，功能进 MINOR；判据与历史 → `docs/contributing/versioning.md`。
- **版本四处同步**：`package.json.version` ≡ `src/index.ts` 的 `PLUGIN_VERSION` ≡ `package-lock.json` 根 version 与 `packages[""].version` ≡ `docs/contracts/compat-matrix.md` 顶部声明行；`tests/packaging-contract.test.ts` 的 `V-1` 钉前三处，末处由 `scripts/check-doc-versions.mjs` 钉。
- **发版**：打 `tag v* push` 后全自动（阶段表 → `DEVELOPERS.md`）；前置 = 发布前清单（`docs/contributing/versioning.md` §10）+ `CHANGELOG.md` 顶部亮点段；成功后按 `.dsh/issue-ledger.md` 的 `awaiting-release` 行回版本号标 `fixed`。
