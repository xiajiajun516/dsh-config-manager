# `dsh-data-dirs-probe`

一个**零功能**的 DeepSeek Harness (DSH) 测试插件。它不注册任何命令、路由、工具或 UI，唯一作用是验证 `docs/contracts/plugin-data-declaration.md` 中声明的 `dsh.dataDirs` 契约是否生效。

## 1. 离线校验声明

在 `dsh-config-manager` 仓库根目录运行：

```bash
node scripts/check-plugin-data-declaration.mjs tests/fixtures/dsh-data-dirs-probe/package.json
```

预期退出码为 `0`，输出 `OK ...: 17 valid area(s)`，零错误、零告警。

本插件使用 `dsh.dataDirsVersion: 2`，声明覆盖 `dsh.dataDirs` 当前协议的全部字段：`path`、`root`（`osHome` / `dshHome` / 子区域继承 / 跨根脱离）、`role`、`label`（字符串与多语言对象）、`id`、`children`、`env`、`resolve`、`exclude`、`include`、`required`、`backup`、`allowOutsideHome`。

## 2. 安装到 DeepSeek Harness

```bash
dsh plugin --profile <你的档案名> add link:d:/Projects/personal/dsh-config-manager/tests/fixtures/dsh-data-dirs-probe
```

安装完成后重启 DSH。因为本插件 `apply()` 为空，不会影响任何现有功能。

## 3. 生成与清理测试数据

```bash
# 在 ~/.dsh-data-dirs-probe/ 与 $DSH_HOME/dsh-data-dirs-probe/（默认 ~/.dsh/dsh-data-dirs-probe/）下生成全套探针文件
node tests/fixtures/dsh-data-dirs-probe/scripts/seed-test-data.mjs seed

# 如需顺便测试 allowOutsideHome（主目录外绝对路径）：
node tests/fixtures/dsh-data-dirs-probe/scripts/seed-test-data.mjs seed --outside D:/dsh-probe-outside-media

# 测试完成后清理上述探针数据
node tests/fixtures/dsh-data-dirs-probe/scripts/seed-test-data.mjs clean
```

## 4. 预期行为对照表

在 DSH 配置管理器中手动触发「导出预览 / 导出」并勾选「插件配置 (`pluginData`)」与「插件资源 (`pluginAssets`)」，核对以下预期：

| 区域 / 文件 | 覆盖契约特性 | 预期结果 |
|---|---|---|
| `main` (`config.json`, `sub/nested-config.json`, `sub/diag/keep.txt`) | 基础 `config`、`required: true`、无通配符 `exclude` 仅匹配根下 | 进入 `pluginData` |
| `main` (`secret-token.json`, `*.log`, `diag/**`, `**/tmp/**`) | `exclude` 精确匹配、文件名通配、目录递归、`**/tmp/**` | 被排除（不进包） |
| `main/assets/theme.css` | `children` 父子扣除 + 派生 `id` (`main/assets`) | 进入 `pluginAssets`（不进 `main`） |
| `main/cache/index.bin` | `role: "cache"` 缺省 `backup: "skip"` + 父子扣除 | 跳过（不进包，也不进 `main`） |
| `main/cache-keep/warm.bin` | `role: "cache"` + `backup: "take"` | 进入 `pluginAssets` |
| `main/ignored-child/local.json` | 显式 `backup: "skip"` + 父子扣除 | 跳过（不进包，也不进 `main`） |
| `main/nested/layer2.json` & `main/nested/deep/layer3.bin` | 3 层嵌套 `children` + 策略独立 | `layer2.json` 进 `pluginData`，`layer3.bin` 进 `pluginAssets` |
| `whitelist` (`settings.json`, `presets/default.json`, `presets/sub/pro.json`, `shallow/top.txt`) | `include` 白名单 + `**` 与单层 `*` | 进入 `pluginData` |
| `whitelist` (`unlisted.json`, `presets/blocked.json`, `presets/draft.tmp`, `shallow/sub/deep.txt`) | 白名单外排除、`exclude` 优先于 `include`、`*` 不跨 `/` | 被排除（不进包） |
| `whitelist/child-free/banner.bin` | 子区域不受父 `include` 限制 | 进入 `pluginAssets` |
| `env-container` (`parent-ignored.txt` vs `profiles/default.json`) | `backup: "skip"` 父容器 + `env` (`DSH_PROBE_ENV_HOME`) 随父搬家 | 父文件跳过，`profiles/default.json` 进 `pluginData` |
| `external-media` (`resolved-media` / `--outside` / `DSH_PROBE_MEDIA_DIR`) | `env` > `resolve` > `path` + `allowOutsideHome: true` + `id` | 进入 `pluginAssets` |
| `dsh-home-main` (`home-config/config.json`) | v2 `root: "dshHome"` + 多语言 `label` 对象 + 显式 `id` | 进入 `pluginData`，包内 ref 以 `@$/` 开头 |
| `dsh-home-main/inherited/inherited-asset.bin` | 子区域省略 `root` 继承父 `dshHome` | 进入 `pluginAssets` |
| `dsh-home-main/explicit-dsh/note.json` | 子区域显式写与父相同的 `root: "dshHome"` | 进入 `pluginData` |
| `.dsh-data-dirs-probe/detached-os-child/detached.bin` | 子区域显式写与父不同的 `root: "osHome"` 脱离父目录 | 进入 `pluginAssets`（不挂在 `dsh-home-main` 下） |
| `.dsh-data-dirs-probe/explicit-os/os-only.json` | 顶层显式 `root: "osHome"` | 进入 `pluginData` |
