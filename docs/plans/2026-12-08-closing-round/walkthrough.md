# 验证口径（2026-12-08 收尾第一轮）

## 通用

```powershell
# 类型检查（全仓，必跑）
npm run typecheck

# 本批相关单测（精准，不用全量）
node --test <本批测试文件>
```

**禁**：`npm test` 全量 —— 工作区 57 条他人在飞改动会让结果不可归因。

## 批 1

```powershell
npm run typecheck
node --test tests/route/history-export-route.test.ts
node --test tests/route/history-retention-route.test.ts
node --test src/client/sync/history-model.test.ts
node --test src/ui/history-model.test.ts
```

人工确认（代码级，不需要真机）：

- `handleExport` 内出现 `new Blob` + `URL.createObjectURL` + `<a download>` + `revokeObjectURL`
- 导出请求对象里出现 `recent` 与 `query`
- `list(` 调用点带 limit 参数

## 批 2

```powershell
npm run typecheck
node --test src/ui/dsh-profiles-view.test.ts
node --test tests/route/profiles-routes.test.ts
```

人工确认：

- 当前行渲染停止入口（或删除框有「先停止」联动）
- 路由前置未被放宽

## 批 3

```powershell
npm run typecheck
node --test src/client/recovery/use-recovery-write.test.ts
node --test src/client/recovery/recovery-panel-layout.test.ts
```

人工确认：

- 任一 key 在飞时其他写按钮 disabled
- 新单测覆盖「并发两写只允许一个」

## 队长收尾（成员不管）

```powershell
npm run docs:lint        # 目标：0 issues（本轮修 43 条）
npm run check:all        # 目标：EXIT 0
```

## 报告判定词

| 词 | 含义 |
|---|---|
| PASS | 命令跑过，退出码 0，行为按验收点 |
| FAIL | 命令跑过，退出码非 0 或行为不符 |
| NOT VERIFIED | 没跑过 / 跑不了。必须写：为何验不了、已验什么、用户怎么继续验 |
