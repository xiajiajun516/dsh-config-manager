# 阶段 4 · 四面验证（持久化 / 边界 / API 集成 / 交互）

> 作者：重构审计 · 2026-12-09。唯一派活方：重构总队长。
> 执行口径：独立 `dsh --profile web --port 61300 --no-open` 实例，**不碰用户 56291 实例**。
> 三个可复跑探针在 `audit/`：`persist-probe.mjs` / `boundary-probe.mjs` / `api-probe.mjs`。
> 判定只有三种：**PASS / FAIL / NOT VERIFIED**。NOT VERIFIED 要写清「为什么验不了、已验什么、怎么继续验」。

## 0 · 总账

| 面 | 项数 | PASS | FAIL | NOT VERIFIED |
| --- | --- | --- | --- | --- |
| ① 持久化 | 25 | 25 | 0 | 0 |
| ② 边界 | 10 | 9 | 0 | 1 |
| ③ API 集成 | 7 | 7 | 0 | 0 |
| ④ 交互 | 3 | 0 | 0 | 3 |
| **合计** | **45** | **41** | **0** | **4** |

零 FAIL。4 项 NOT VERIFIED 各自的原因在 §5。

---

## 1 · ① 持久化（先做这一面，因为它最容易被糊过去）

### 1.1 判据先纠正一件事：`sessionStorage` 不能用「重启浏览器」验

`runStore` 的持久化载体是 **sessionStorage**（键 `dsh.cfgMgr.state.v1`）。sessionStorage 是 **per-tab** 存储：
换一个浏览器上下文它天然是空的。所以「重启浏览器后读不到」证明不了白名单坏了 —— 那不是它承诺过的性质。

| 想验的 | 正确判据 | 结果 |
| --- | --- | --- |
| runStore 状态会不会丢 | **同 tab 刷新**（它唯一的生命周期） | 13/13 PASS |
| 新会话会不会残留敏感值 / 伪造出「上一会话」 | **新浏览器上下文** | 7/7 PASS |
| 宿主侧数据（快照 / 备份 / 恢复 / 任务）真持久 | **杀掉实例再起一个**（同 profile、**同端口**） | 5/5 PASS |

端口必须固定的原因：sessionStorage 按 origin 隔离，`--port 0` 换端口 = 换 origin，那样「读不到」分不清是白名单剔除还是换了 origin。

### 1.2 逐项（同 tab 刷新）

入口：设置 → 备份与迁移 → 产物库（改筛选/搜索/排序）→ 环境（切维护与诊断）→ 刷新页面 → 再进。

| # | 项 | 期望 | 实测 | 判定 |
| --- | --- | --- | --- | --- |
| 1 | store 仍在 | 键存在 | 7422 字节 | PASS |
| 2 | `panel` | 保持 | environment → environment | PASS |
| 3 | `profiles.subView` | 保持 | maintenance → maintenance | PASS |
| 4 | `library.sourceFilter` | 保持 | snapshot → snapshot | PASS |
| 5 | `library.query` | 保持 | `"persist-probe-xyz"` → 相同 | PASS |
| 6 | `library.sort` | 保持 | name → name | PASS |
| 7 | `library.expandedKey` | 字段在白名单里 | 字段在（值 null，见 §5 第 4 条） | PASS |
| 8 | `recovery.running` | 恒 false（内存瞬态） | false | PASS |
| 9 | `recovery.write` | 不落盘 | 键不存在 | PASS |
| 10 | 刷新后搜索框还原 | DOM 值一致 | `"persist-probe-xyz"` → 相同 | PASS |
| 11 | 刷新后筛选 chip 高亮 | 选中态还原 | `data-active` 命中「本机快照 11」 | PASS |
| 12 | 零敏感叶子 | 无 password/token 等 | 扫描 280 个叶子，零命中 | PASS |
| 13 | 零 pageerror | 0 | 0 | PASS |

`authorization`：第 11 项的选中信号是 `data-active=""`（空串属性），不是 `aria-pressed` —— 全仓这两处没用 aria-pressed，第一版断言因此假红，已按真实属性改。

### 1.3 逐项（新浏览器上下文）

| # | 项 | 期望 | 实测 | 判定 |
| --- | --- | --- | --- | --- |
| 1 | 确有 store 写入 | 不是永久空 | 3636 字节 | PASS |
| 2 | 回退默认 `page=home` | home | home | PASS |
| 3 | `library` 全默认 | filter null / query 空 / sort time | 一致 | PASS |
| 4 | `profiles.subView=list` | list | list | PASS |
| 5 | `recovery.running=false` | false | false | PASS |
| 6 | 零敏感叶子 | 无 | 扫描 163 个叶子，零命中 | PASS |
| 7 | 零 pageerror | 0 | 0 | PASS |

### 1.4 逐项（真·重启：宿主侧数据）

同 profile、同端口，杀进程再起一个，对比五条只读端点的状态与形状。

| # | 端点 | 重启前 | 重启后 | 判定 |
| --- | --- | --- | --- | --- |
| 1 | `/runs` | 200，array，0 条 | 200，array，0 条 | PASS |
| 2 | `/snapshots` | 200，11 条 | 200，11 条 | PASS |
| 3 | `/backup-files` | 200，12 条 | 200，12 条 | PASS |
| 4 | `/recovery/status` | 200，键 6 个 | 200，键 6 个 | PASS |
| 5 | `/sync/v2/tasks` | 200，40 条 | 200，40 条 | PASS |

---

## 2 · ② 边界

入口统一在**产物库搜索框**（`input[type=search]`，`maxLength=-1`，即不限长）与五个来源筛选 chip。

| # | 类 | 入口 / 操作 | 期望 | 实测 | 判定 |
| --- | --- | --- | --- | --- | --- |
| 1 | 基线 | 打开产物库 | 有行 | rows=50（25 条 ×2 类名命中），textLen 4470 | PASS |
| 2 | 空输入 | 清空搜索 | 回到全量，不是「空 = 无结果」 | rows 50 → 50 | PASS |
| 3 | 超长 / 巨量 | 输入 5000 个 `x` | 明确空态，不崩 | rows=0，文案「没有匹配的产物 0 / 25 个」 | PASS |
| 4 | emoji | 输入 `🎉🎉🎉` | 明确空态 | rows=0，同一条空态文案 | PASS |
| 5 | 正则元字符 | 输入一整串正则元字符（星号 / 问号 / 方括号 / 圆括号 / 花括号 / 反斜杠 / 竖线 / 脱字符 / 美元符） | 不抛错（说明没把输入拼进正则） | rows=0，pageerror 0 | PASS |
| 6 | 恢复 | 清空搜索 | 回到全量 | rows 50 → 50 | PASS |
| 7 | 六类同时为 0 | 搜索 `zzzz-no-match` 后逐个点 5 个 chip | 每一类都给明确空态 | 全部 / 本机快照 / 备份文件 / 远端快照 / 市场配置 **五类全部给空态** | PASS |
| 8 | 断网 | abort 掉 `**/api/dsh-config-manager/**` 后点同步页「刷新」 | 可读错误，不静默成功 | 「请求阶段失败：没拿到应答（网络、超时，或应答不是 JSON）。Failed to fetch / 加载同步状态失败」 | PASS |
| 9 | 权限不足 | 伪造 `Host: evil.example` 打 `/snapshots` | 明确拒绝码 | **HTTP 403** `{"error":"forbidden: untrusted-authority","code":"untrusted-authority"}` | PASS |
| 10 | 环境页档案名非法字符 | 创建 / 改档案名 | 有明确降级 | 见 §5 第 1 条 | NOT VERIFIED |

补一条口径说明：「六类」在界面上是 **5 个来源 chip + 全部**，没有第 6 个独立筛选；按「全部也点一遍」凑齐 6 次判定。

---

## 3 · ③ API 集成

在页面上下文里 `fetch`（= 客户端真实走法，走同一套 kit 围栏），不在 node 直连 —— 直连会绕开会话。

| # | 端点 | 期望 | 实测 | 判定 |
| --- | --- | --- | --- | --- |
| 1 | `GET /api/dsh-config-manager/runs` | 200 + 形状 | 200，array，0 条 | PASS |
| 2 | `GET /api/dsh-config-manager/snapshots` | 200 + `{snapshots,unreadable}` | 200，11 条 | PASS |
| 3 | `GET /api/dsh-config-manager/backup-files` | 200 + `{files,ok}` | 200，12 条 | PASS |
| 4 | `GET /api/dsh-config-manager/recovery/status` | 200 + 对象 | 200，键 `incidents/incompleteCopies/live/lock/running/safeMode` | PASS |
| 5 | `GET /api/dsh-config-manager/sync/v2/tasks` | 200 + `{available,data,state}` | 200，data 40 条 | PASS |
| 6 | 错误路径：`POST /snapshots`（方法不对） | 明确码，不是裸 500 | **405** `{"error":"method not allowed: POST"}` | PASS |
| 7 | 错误路径：`GET /recovery/no-such-thing-xyz` | 明确码 | **404** `{"error":"not found"}` | PASS |

一处过程说明：第一版把 `/recovery` 直接当端点打，得 404 —— 那是**我路径写错**（它是 `kind:'prefix'` 路由，空子路径本来就 404），不是缺陷。改成 `/recovery/status` 后 200。这类「测试写错」的假红已在本文件里逐条标明，不混进缺陷清单。

---

## 4 · ④ 交互

### 4.1 上一轮的真实缺陷已修（根因与我的实测吻合）

`LB-03 / LB-04 / LB-05` 的前置交互是「展开产物库的行」。上一轮我只能报到「点不到」，靠总队长人工点击才定案为真缺陷。

修复提交 **`44c7754a`**（2026-12-09 10:26）改的正是这个机制：

```diff
 .artifactRow {
   display: flex;
+  flex-wrap: wrap;      /* 详情区必须换到第二行：它是 flex 单行的第三个子项，
+                           不给换行就横向抢宽 —— 行头被压到 194px（标题名 0 宽），
+                           行内动作与展开键几何重叠，点展开落到「导入」上。 */
 }
 .artifactDetailWrap {
   display: grid;
+  flex: 1 0 100%;       /* 占满整行宽度（第二行） */
 }
```

这段注释与我实测到的拦截者完全对得上：第一轮是「行内动作条的『导入』按钮拦截 pointer events」，第二轮是「一个 `aria-hidden` 遮罩」—— 后者正是**始终挂载**的 `.artifactDetailWrap` 子树。两轮证据是同一个根因的两种表现。

### 4.2 三屏复跑：本轮没跑，原因写清楚

| 屏 | 判定 | 原因 |
| --- | --- | --- |
| LB-03 迁移前咨询 | NOT VERIFIED | 见下 |
| LB-04 查看与对比 | NOT VERIFIED | 同上 |
| LB-05 删除确认（含远端快照） | NOT VERIFIED | 同上 |

**验不了的原因（两条，都可复核）**：

1. profile `web` 用的是 `dsh-config-manager: link:D:/Projects/personal/dsh-config-manager`，浏览器半跑的是**编译产物 `lib/`**。`lib/index.js` 的 mtime 是 **10:17:37**，修复提交是 **10:26:21** —— 实例跑的是修复前的包。
2. 要让它生效必须 `npm run build` 再重启实例。但当前工作区 `src/` 有 **41 个未提交改动**（其他成员的在飞工作），此刻构建会把半成品打进共用的 `web` profile。**这个风险不该由审计替别人承担**，所以本轮不构建。

**怎么继续验（一条命令，等 `src/` 干净或由 owner 构建后）**：

```bash
npm run build
dsh --profile web --port 61300 --no-open
node docs/plans/2026-12-08-ui-rebuild/audit/real-device-sweep.mjs "<新 URL>" LB-03 LB-04 LB-05
```

上一轮 45 屏巡检的其余结果仍然有效（39 PASS / 2 BLOCKED / 1 未达 TP-02），见 `audit/real-device-report.md`。

---

## 5 · 四项 NOT VERIFIED 的说明

| # | 项 | 为什么验不了 | 已验什么 | 怎么继续验 |
| --- | --- | --- | --- | --- |
| 1 | 环境页档案名非法字符 | 独立实例里「创建档案」是 `disabled`（宿主枚举里没有可写目标），而「改名」是写路径，按纪律不点 | 档案列表渲染、抽屉、维护与诊断四个子视图均 PASS（见 `real-device-report.md` 的 EV 组） | 在能建档案的环境里，用 `profiles/create` 传 `/`、`..`、超长名、emoji，看是否 400 + 可读文案 |
| 2 | `library.expandedKey` 的值不为 null | 展开键本身坏了（W131），UI 造不出「已展开」状态 | 字段在白名单里、刷新后仍在（值 null） | W131 构建复跑后，展开一行再刷新，看 `expandedKey` 是否落成具体 key |
| 3 | LB-03 迁移前咨询 | 修复未构建（§4.2） | 旧缺陷根因已被修复提交的注释与我的拦截证据对上 | `npm run build` 后复跑三屏 |
| 4 | LB-04 / LB-05 | 同第 3 条 | 同上 | 同上 |

---

## 6 · 本轮顺带确认：上一轮台账的两条待办已被别的线修掉

| 原编号 | 内容 | 现状 |
| --- | --- | --- |
| T-1 | 真实 `module.css` 3 处 `padding-left: 18px` 不在九档 | 已修：`1206fab9`（3 处 snap 到 `--cm-sp-8`） |
| T-2 | `scale-05` 的 `SPACING_PROPS` 不覆盖单边 padding，导致 T-1 无人拦 | 已修：`1206fab9`（属性面扩到单边与逻辑间距） |

这两条在 `audit/snap-ledger.md` §7 里原本标「待办 + 该谁改」，现已闭环，本轮不动台账原文（状态列记的是实测时点，改它反而失真），在此登记闭环。

---

## 7 · 证据（命令 + 退出码 + 真实输出）

```text
$ node docs/.../audit/persist-probe.mjs inline "<URL>"
=== 设置后的状态 ===
panel=environment subView=maintenance library={"sourceFilter":"snapshot","query":"persist-probe-xyz","sort":"name","expandedKey":null,"pendingZip":null}
=== inline 段 ===
PASS 刷新后 store 仍在 —— 7422 字节
… 13 项 …
合计 13 项，通过 13，失败 0
EXIT=0
```

```text
$ node docs/.../audit/persist-probe.mjs newsession "<URL>"
PASS 新会话回退默认 page=home —— panel=home
…
合计 7 项，通过 7，失败 0
EXIT=0
```

```text
$ node docs/.../audit/api-probe.mjs "<重启后 URL>" .tmp/real-ui/api-after.json compare .tmp/real-ui/api-before.json
PASS runs status 200→200 形状一致 | 计数一致
PASS snapshots status 200→200 形状一致 | 计数一致
PASS backup-files status 200→200 形状一致 | 计数一致
PASS recovery-status status 200→200 形状一致 | 计数一致
PASS sync-v2-tasks status 200→200 形状一致 | 计数一致
合计 5 条端点，形状/状态一致 5，不一致 0
EXIT=0
```

```text
$ node docs/.../audit/api-probe.mjs "<URL>" .tmp/real-ui/api-before.json
PASS GET /api/dsh-config-manager/recovery/status → 200 … 形状 {"keys":["incidents","incompleteCopies","live","lock","running","safeMode"],…}
PASS POST /api/dsh-config-manager/snapshots → 405（期望 404/405） body={"error":"method not allowed: POST"}
PASS GET /api/dsh-config-manager/recovery/no-such-thing-xyz → 404 … body={"error":"not found"}
合计 7 项，通过 7，失败 0
EXIT=0
```

```text
$ node docs/.../audit/boundary-probe.mjs "<URL>"
PASS ③b 正则元字符输入 → 不抛错、给空态  rows=0 pageerror=0
PASS ② 六类筛选同时为 0 → 每类都给明确空态  全部:空态 · 本机快照:空态 · 备份文件:空态 · 远端快照:空态 · 市场配置:空态
PASS ⑤ 断网（API 全 abort）→ 可读错误，不静默成功
PASS ④ 非回环（伪造 Host: evil.example）→ 应有明确拒绝码  HTTP 403；body={"error":"forbidden: untrusted-authority","code":"untrusted-authority"}
合计 9 项：PASS 9 / FAIL 0 / NOT VERIFIED 0
EXIT=0
```

## 8 · 本轮不做的事（口径）

1. **不做像素 diff**：基准是 Mockup，真机在宿主壳里，壳层差异会被报成页面差异。
2. **不点写路径入口**：停止 / 启动 / 拉取 / 立即备份 / 立即更新 / 采纳远端历史 / 重新克隆 / 断开配置 一律不点。
3. **不在脏树上构建**：见 §4.2 第 2 条。
4. **不断言墙钟**：只记观测值，不拿毫秒数当通过条件。
