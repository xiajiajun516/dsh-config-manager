// 只读预演：验证「首帧原样 + 其余帧按 4 MiB 行边界合并重压」在真样本上的体积与字节级往返。
// 不是实现代码（实现要走异步 zstdCompress，见计划 D8）；这里用同步 API 只为快速取数。
import fs from 'node:fs'
import zlib from 'node:zlib'
import { scanZstdFrames, decodeZstdFrame } from '../../src/utils/zstd-frame.ts'

const BLOCK = 4 * 1024 * 1024
const LEVEL = Number(process.env.REPACK_LEVEL ?? 9)
const src = fs.readFileSync(process.argv[2])

const scanIn = scanZstdFrames(src)
const frames = scanIn.frames
if (frames.length === 0) throw new Error('no frames')
const header = src.subarray(frames[0].start, frames[0].end)

const chunks = []
let pending = []
let pendingLen = 0
const flush = () => {
  if (pendingLen === 0) return
  chunks.push(Buffer.concat(pending))
  pending = []
  pendingLen = 0
}
for (const frame of frames.slice(1)) {
  const plain = decodeZstdFrame(src.subarray(frame.start, frame.end))
  let off = 0
  while (off < plain.length) {
    const nl = plain.indexOf(0x0a, off)
    const end = nl === -1 ? plain.length : nl + 1
    const slice = plain.subarray(off, end)
    pending.push(slice)
    pendingLen += slice.length
    off = end
    if (pendingLen >= BLOCK) flush()
  }
}
flush()

const opts = {
  params: {
    [zlib.constants.ZSTD_c_compressionLevel]: LEVEL,
    [zlib.constants.ZSTD_c_checksumFlag]: 1,
  },
}
const out = Buffer.concat([header, ...chunks.map((chunk) => zlib.zstdCompressSync(chunk, opts))])

const decodeAll = (buf) => {
  const scan = scanZstdFrames(buf)
  return { plain: Buffer.concat(scan.frames.map((f) => decodeZstdFrame(buf.subarray(f.start, f.end)))), frames: scan.frames.length }
}
const a = decodeAll(src)
const b = decodeAll(out)

const result = {
  before: src.length,
  after: out.length,
  ratio: Number((out.length / src.length).toFixed(4)),
  framesIn: frames.length,
  framesOut: b.frames,
  headerEqual: header.equals(out.subarray(0, header.length)),
  equal: a.plain.equals(b.plain),
  plainBytes: a.plain.length,
  torn: scanIn.tornStart === undefined ? null : scanIn.tornStart,
}
console.log(JSON.stringify(result))
process.exit(result.headerEqual && result.equal ? 0 : 1)
