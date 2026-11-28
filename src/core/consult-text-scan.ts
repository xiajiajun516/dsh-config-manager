/**
 * 文件分区的文本扫描 —— 把流式字节切成**整行**、跳过二进制、累加敏感命中。
 *
 * 为什么单独成一个模块：同一份条目字节有两个消费者 —— `analyzeBundle` 的条目读出（算摘要 /
 * 大条目落地）与咨询的文本扫描。切片逻辑必须只有一份实现，否则「一处修了行号、另一处没修」
 * 会让 `sensitiveHits` 与报告数字悄悄对不上。
 *
 * 用法：`createConsultTextScan()` 造一份扫描，`begin(name)` 拿一个 sink，把条目字节 `push()`
 * 进去、喂完 `end()`；命中的 `path` 形如 `${name}:line:N`（与历史实现逐字一致）。
 */
import type { SensitiveHit } from './types.ts';
import { scanText } from '../security/secret-scanner.ts';

/**
 * 文件分区文本扫描的切片大小（按整行切，见 `LineSlabber`）。
 *
 * 取 64 MiB（= `STREAM_CHUNK_BYTES`，一个 chunk 一片）：切小**更慢** —— `scanText` 的每次
 * 调用都有实打实的固定成本，493 MB 的包实测 64 MiB/片 31.9 s，1 MiB/片 59.9 s（同一份字节、
 * 同样命中 48 处）。切片只为「行号可还原」，不是为了省内存。
 */
const SCAN_SLAB_BYTES = 64 * 1024 * 1024;

/** Buffer 里 '\n' 的个数（= 已完成的行数，用于跨切片还原绝对行号）。 */
function countNewlines(bytes: Buffer): number {
  let count = 0;
  for (let i = 0; i < bytes.length; i += 1) if (bytes[i] === 0x0a) count += 1;
  return count;
}

/** 二进制探测窗口（前 4 KiB 出现 NUL 即视为二进制，不按文本扫描）。 */
const BINARY_SNIFF_BYTES = 4096;

/**
 * 是否二进制内容 —— 判据与导出侧的 `scanFileSectionText`（`src/core/exporter.ts:135`）**同一套**：
 * 前 4 KiB 出现 NUL ⇒ 不是 UTF-8 文本 ⇒ 不做文本扫描。
 *
 * 为什么必须跳过：文本扫描对二进制无意义且必然误报，而代价是实打实的 —— 493 MB 的包里
 * 单个 `dsh-runtimes/.../node.exe` 号称「一行」，`scanText` 在这条 90 MB 的「行」上正则
 * 跑了 **20.8 s**（占整个 pass 的三分之一）。
 */
function isBinaryChunk(chunk: Buffer): boolean {
  const n = Math.min(chunk.length, BINARY_SNIFF_BYTES);
  for (let i = 0; i < n; i += 1) if (chunk[i] === 0) return true;
  return false;
}

/**
 * 把流式 chunk 切成**整行**切片（`SCAN_SLAB_BYTES` 粒度），回调 `(text, baseLine)`。
 *
 * 为什么按行切：`scanText` 的命中形如 `line:N`，跨块拼行会把行号算错；按 '\n' 切保证每片
 * 都是完整行，绝对行号 = 累计已完成行数 + 片内行号。
 */
class LineSlabber {
  private parts: Buffer[] = [];
  private size = 0;
  private baseLine = 0;
  private total = 0;
  private stalled = false;
  private readonly onSlab: (text: string, baseLine: number) => void;

  constructor(onSlab: (text: string, baseLine: number) => void) {
    this.onSlab = onSlab;
  }

  push(chunk: Buffer): void {
    this.total += chunk.length;
    this.parts.push(chunk);
    this.size += chunk.length;
    if (this.size >= SCAN_SLAB_BYTES && !this.stalled) this.drain();
  }

  /**
   * 拼够一片就切：切片粒度固定为 `SCAN_SLAB_BYTES`，每条目最多一次 `Buffer.concat`。
   *
   * 两个都在这里踩过的坑，别再改回去：
   *  - `Buffer.lastIndexOf` 是「从 0 扫到 byteOffset」，**必须**先在 `subarray` 窗口里查，
   *    否则每片白扫 64 MiB（实测把 32 s 的 pass 变成 780 s CPU）；
   *  - 窗口里找不到换行（超长单行 / 无换行的二进制）必须 `stalled` 并停手攒到 `flush()`，
   *    否则把同一段原样塞回 `parts` 会**死循环**。
   */
  private drain(): void {
    let buf: Buffer = this.parts.length === 1 ? this.parts[0]! : Buffer.concat(this.parts, this.size);
    this.parts = [];
    this.size = 0;
    for (;;) {
      if (buf.length < SCAN_SLAB_BYTES) break;
      const cut = buf.subarray(0, SCAN_SLAB_BYTES).lastIndexOf(0x0a);
      if (cut <= 0) {
        this.stalled = true;
        break;
      }
      const slab = buf.subarray(0, cut + 1);
      this.onSlab(slab.toString('utf8'), this.baseLine);
      this.baseLine += countNewlines(slab);
      buf = buf.subarray(cut + 1);
    }
    if (buf.length > 0) {
      this.parts.push(buf);
      this.size = buf.length;
    }
  }

  flush(): void {
    if (this.size === 0) return;
    const buf = this.parts.length === 1 ? this.parts[0]! : Buffer.concat(this.parts, this.size);
    this.parts = [];
    this.size = 0;
    this.onSlab(buf.toString('utf8'), this.baseLine);
    this.baseLine += countNewlines(buf);
  }

  get bytes(): number {
    return this.total;
  }
}

/** 一条条目的扫描进度：喂字节，喂完调 `end()` 把尾巴那段行刷出去。 */
export interface ConsultTextScanSink {
  push(chunk: Uint8Array): void;
  end(): void;
}

/**
 * 把读出方给的字节视图当 `Buffer` 用（零拷贝）。
 *
 * 为什么不是 `Buffer.from(chunk)`：驻留路径会把整条 8 MiB 级 Buffer 直接喂进来，拷贝一份纯属
 * 白花内存与时间；`Buffer` 本身继承 `Uint8Array`，只有非 `Buffer` 的视图才需要包一层。
 */
function asBuffer(chunk: Uint8Array): Buffer {
  return Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
}

/** `DCM_BENCH=1` 时的分段耗时（`slab` = push 总时间减去 `scanText`，即拼接/解码/数换行）。 */
export interface ConsultTextScanBench {
  /** 参与文本扫描（非二进制）的条目数 */
  entries: number;
  /** 喂进扫描器的字节数 */
  textBytes: number;
  scanTextMs: number;
  pushMs: number;
}

export interface ConsultTextScan {
  /** 开始扫描一条条目；返回 null 形态不需要 —— 调用方决定是否调用本条。 */
  begin(name: string): ConsultTextScanSink;
  /** 累计命中（顺序 = 喂入顺序；报告只消费 `.length`）。 */
  readonly hits: SensitiveHit[];
  readonly bench: ConsultTextScanBench | null;
  /** 把分段耗时打到 stderr（仅 `DCM_BENCH=1` 才有内容）。 */
  report(): void;
}

/**
 * 造一份文件分区文本扫描。
 *
 * 与历史的 `scanEntries` 逐字等价：二进制条目按首块 NUL 探测整条跳过（不 flush 空切片）、
 * 行号 = 片基行 + 片内行号，落不出行号时退化为「基行 + 1」。
 */
export function createConsultTextScan(highEntropy: boolean): ConsultTextScan {
  const hits: SensitiveHit[] = [];
  const bench: ConsultTextScanBench | null =
    process.env['DCM_BENCH'] === '1' ? { entries: 0, textBytes: 0, scanTextMs: 0, pushMs: 0 } : null;

  const emit = (name: string, baseLine: number, text: string): void => {
    for (const hit of scanText(text, { highEntropy })) {
      const local = Number.parseInt(hit.path.slice('line:'.length), 10);
      hits.push({
        path: `${name}:line:${Number.isFinite(local) ? baseLine + local : baseLine + 1}`,
        field: hit.field,
      });
    }
  };

  const begin = (name: string): ConsultTextScanSink => {
    const slabber = new LineSlabber((text, baseLine) => {
      if (bench === null) {
        emit(name, baseLine, text);
        return;
      }
      const startedAt = performance.now();
      emit(name, baseLine, text);
      bench.scanTextMs += performance.now() - startedAt;
    });
    let sniffed = false;
    let binary = false;
    return {
      push(chunk: Uint8Array): void {
        if (!sniffed) {
          sniffed = true;
          binary = isBinaryChunk(asBuffer(chunk));
          if (binary) return;
          if (bench !== null) bench.entries += 1;
        }
        if (binary) return;
        if (bench === null) {
          slabber.push(asBuffer(chunk));
          return;
        }
        bench.textBytes += chunk.byteLength;
        const startedAt = performance.now();
        slabber.push(asBuffer(chunk));
        bench.pushMs += performance.now() - startedAt;
      },
      end(): void {
        if (binary) return;
        if (bench === null) {
          slabber.flush();
          return;
        }
        const startedAt = performance.now();
        slabber.flush();
        bench.pushMs += performance.now() - startedAt;
      },
    };
  };

  return {
    begin,
    hits,
    bench,
    report(): void {
      if (bench === null) return;
      const slabMs = Math.max(0, bench.pushMs - bench.scanTextMs);
      const round = (value: number): number => Math.round(value);
      console.error(
        `[dcm-bench] consult.textScan entries=${bench.entries} textBytes=${bench.textBytes} ` +
          `scanText=${round(bench.scanTextMs)}ms slab=${round(slabMs)}ms hits=${hits.length}`,
      );
    },
  };
}
