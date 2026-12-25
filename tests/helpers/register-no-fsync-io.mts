/**
 * Node `--import` 预加载入口：在非 fsync 契约测试子进程启动时显式安装非 fsync 测试 IO 适配器。
 */
import { installNoFsyncAtomicIo } from './no-fsync-io.ts';

installNoFsyncAtomicIo();
