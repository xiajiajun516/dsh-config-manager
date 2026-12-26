# Walkthrough — README 全面刷新与截图重采

> 状态：done

## 1 改动

- 在独立临时目录 `.tmp/readme-dsh-home` 创建 DSH profile `readme-shot` 并以 `link:` 挂载当前构建产物，启动 `dsh web` 后采集了 4 个主界面 × 中英双语共 8 张截图，裁剪并替换 [assets/](../../../assets/README.md) 下的 `screenshot-{overview,backups,sync,profiles}-{en,zh}.png`，随后清理临时进程与目录。
- 同步更新 [README.md](../../../README.md) 与 [README.zh-CN.md](../../../README.zh-CN.md)：
  - 移除与 `Highlights` / `Features` 重复的 `Use Cases` / `典型使用场景` 段落以精简篇幅；
  - 将过时的 `Environment → Maintenance & Diagnostics`（`Reclaim space` / `Clean now`）更新为 `0.18.0` 的 `Environment → Space`（`Usage & deletion` / 占用与删除）与 `Environment → Health`；
  - 补充 Sync 2.0 统一 `objects/` 命名空间、冲突工作台、可撤销操作与后台版本恢复说明；
  - 补全外部贡献者 **`chenglu4343`**（[#243](https://github.com/xiajiajun516/dsh-config-manager/pull/243)、[#244](https://github.com/xiajiajun516/dsh-config-manager/pull/244)）。
- 运行 `npm run readme:stars` 更新 `assets/star-history-dark.svg` 与 `assets/star-history-light.svg`（466 stars）。

## 2 验证证据

| 项 | 命令 | 结果 |
|---|---|---|
| Star History 更新 | `npm run readme:stars` | PASS（466 颗星，已更新两张 SVG） |
| 全量门禁 | `npm run check:all` | PASS（exit 0，`shape` / `architecture` / `docs` / `css` / `layout` / `typecheck` 均通过） |

## 3 验收判定

| AC | 判定 | 证据 |
|---|---|---|
| AC1 | PASS | 已从新建独立 `.tmp/readme-dsh-home` (`readme-shot`) 重采并替换 8 张中英文截图 |
| AC2 | PASS | `README.md` 与 `README.zh-CN.md` 已同步更新 Space / Sync 2.0 描述、去重精简并补齐 `chenglu4343` |
| AC3 | PASS | `npm run readme:stars` 与 `npm run check:all` 均以 exit 0 通过 |

## 4 决策 / 偏差（Ruling）

- 无

## 5 未验证 / 遗留

- 无
