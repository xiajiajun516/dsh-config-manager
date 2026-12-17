/**
 * 队列写点守卫（W21 附件 b）：`tasks.json` / `tasks.journal.jsonl` 只许在
 * `src/sync/v2/state/task-queue.ts` 里被写。
 *
 * 为什么需要它：R-12（跨进程状态互覆盖）在 v2 的解法是「单一写入者 + 追加 journal」。
 * 这条不变量一旦被第二处写点破坏（某个适配器顺手 `writeFile(tasks.json)`），条件写、
 * 账本顺序、seq 单调全部失效，而且**没有任何运行时会报错**——只会在用户机器上表现为
 * 队列时而丢任务。故用静态扫描把它钉死，换代时测试先红。
 *
 * 放行的三处：
 * - `task-queue.ts` 自己（唯一写点）；
 * - 本测试文件（文案里必须写到这两个文件名）；
 * - `src/ui/sync-v2/availability.ts`：只读投影，只把文件名当常量、只 `stat` 不解析不写
 *   —— 下面单独断言它没有任何写 API 与 node:fs 依赖。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')

/** 会被打进产物或跑在宿主的代码文件；（文档不受此约束，它们当然要提到文件名）。 */
const CODE_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs'] as const
const SCAN_ROOTS = ['src', 'tests', 'scripts'] as const
const SKIP_DIRS = ['node_modules', '.git', '.tmp', 'lib', 'dist', 'outputs', 'coverage']

const WRITER = 'src/sync/v2/state/task-queue.ts'
const SELF = 'src/sync/v2/state/task-queue-writepoints.test.ts'
const READ_ONLY_PROJECTION = 'src/ui/sync-v2/availability.ts'
const ALLOWED = new Set([WRITER, SELF, READ_ONLY_PROJECTION])

/** 命中即视为「把队列状态文件名当代码常量用」。只认带引号的字面量 —— 注释里的反引号提及不算。 */
const FILES = /['"](tasks\.json|tasks\.journal\.jsonl)['"]/

interface Hit {
  readonly file: string
  readonly line: number
  readonly text: string
}

function walk(root: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(path.join(REPO_ROOT, root), { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue
    if (!CODE_EXTENSIONS.some((ext) => entry.name.endsWith(ext))) continue
    const full = path.join(entry.parentPath ?? root, entry.name)
    const rel = path.relative(REPO_ROOT, full).split(path.sep).join('/')
    if (SKIP_DIRS.some((dir) => rel.split('/').includes(dir))) continue
    out.push(rel)
  }
  return out
}

function collectHits(files: readonly string[]): Hit[] {
  const hits: Hit[] = []
  for (const rel of files) {
    const text = readFileSync(path.join(REPO_ROOT, rel), 'utf8')
    if (!FILES.test(text)) continue
    text.split(/\r?\n/).forEach((line, index) => {
      if (FILES.test(line)) hits.push({ file: rel, line: index + 1, text: line.trim() })
    })
  }
  return hits
}

test('写点守卫：全仓只有 task-queue.ts 写 tasks.json / tasks.journal.jsonl', () => {
  // 只扫生产代码：`*.test.ts` 在临时目录里造夹具（写一个假的 tasks.json 验读盘）不是生产写点，
  // 把它们算进来只会让守卫变成「谁加测试谁红」。测试侧的真实写点由上面的单一写入者断言兜住。
  const files = SCAN_ROOTS.flatMap(walk).filter((rel) => !/\.(test|spec)\.(ts|tsx|mts|cts|js|mjs|cjs)$/.test(rel))
  assert.ok(files.length > 200, `扫描面太小（${files.length} 个生产代码文件），空集证明不了任何事`)

  const hits = collectHits(files)
  const offenders = hits.filter((hit) => !ALLOWED.has(hit.file))
  assert.deepEqual(
    offenders.map((hit) => `${hit.file}:${hit.line} ${hit.text}`),
    [],
    '发现第二处队列状态写点：R-12 的「单一写入者」不成立',
  )
  assert.ok(
    hits.some((hit) => hit.file === WRITER),
    '唯一写点必须在扫描结果里出现，否则说明扫描规则已经失效',
  )
})

test('写点守卫：只读投影不碰写 API，也不 import node:fs', () => {
  const text = readFileSync(path.join(REPO_ROOT, READ_ONLY_PROJECTION), 'utf8')
  const writeApis = /writeFile|appendFile|createWriteStream|atomicWriteFile|fs\.open\(|renameSync|writeFileSync/
  assert.equal(writeApis.test(text), false, '只读投影出现写 API：它不该有写路径')
  assert.equal(/from 'node:fs'/.test(text), false, '只读投影不 import node:fs（stat 由调用方注入）')
  assert.match(text, /SYNC_V2_TASKS_FILE/, '放行前提是它只把文件名当常量用')
})

test('写点守卫：写点文件名只在 task-queue.ts 里以字符串字面量落地', () => {
  const writer = readFileSync(path.join(REPO_ROOT, WRITER), 'utf8')
  assert.match(writer, /export const TASK_SNAPSHOT_FILE = 'tasks\.json'/, '快照文件名有唯一定义处')
  assert.match(writer, /export const TASK_JOURNAL_FILE = 'tasks\.journal\.jsonl'/, '账本文件名有唯一定义处')
})

test('写点守卫：T10 顺序契约——快照先落盘再压缩账本，回滚截断仍在唯一写入者内', () => {
  const writer = readFileSync(path.join(REPO_ROOT, WRITER), 'utf8')
  // 两处原子写（快照 / 账本压缩）与失败回滚的 truncate 都只在 task-queue.ts 内。
  assert.match(writer, /writeAtomic\(this\.snapshotPath/, '快照写点必须在唯一写入者内')
  assert.match(writer, /writeAtomic\(this\.journalPath, ''\)/, '账本压缩写点必须在唯一写入者内')
  assert.match(writer, /fs\.truncate\(this\.journalPath/, '失败回滚的账本截断写点必须在唯一写入者内')

  // 提交体内部顺序：完成提交的入口只允许在快照成功之后调用 maybeCompactJournal。
  const commitStart = writer.indexOf('private async commit(op: JournalOp, task: PersistedSyncTask)')
  const captureStart = writer.indexOf('private async captureRollback(')
  assert.ok(commitStart >= 0 && captureStart > commitStart, '找不到提交区块')
  const commitBlock = writer.slice(commitStart, captureStart)
  const snapshotWrite = commitBlock.indexOf('await this.writeSnapshotFile()')
  const compactCall = commitBlock.indexOf('await this.maybeCompactJournal()')
  assert.ok(snapshotWrite >= 0, '提交体必须写快照')
  assert.ok(compactCall > snapshotWrite, 'T10 契约：必须先成功写快照，再压缩账本（失败可降级重试）')
  assert.match(
    commitBlock,
    /catch \(error\)[\s\S]*?await this\.rollbackTransaction\(rollback\)[\s\S]*?throw error/,
    '提交失败必须先回滚内存/盘面再抛错（错误语义与盘面一致）',
  )
})
