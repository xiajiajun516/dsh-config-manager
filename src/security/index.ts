/**
 * 安全模块公共出口（m4-security）：
 *  secret-scanner / encryption / container-kind / integrity / zip-security / redaction。
 *
 * 与 core 的注入点对齐：
 *  - `createSecretScanner()`        → ExporterOptions.scanner（SecretScanner 契约）
 *  - `createEncryptionProvider(pw)` → ExporterOptions.encryption（EncryptionProvider 契约）
 *  - `createHardenedZipParser()`    → ImporterOptions.parseZipOverride（(buf, limits?) => ZipArchive）
 *  - `safeExtractHardened()`        → 独立加固 ZIP 解压工具（含 lstat 复查；主导入链路走 analyzer + FileCollectionAdapter）
 *  - `verifyChecksumsJson()`        → 完整性校验通道（core analyzer 已有内置校验，本模块供独立调用）
 */
export * from './secret-scanner.ts';
export * from './encryption.ts';
export * from './container-kind.ts';
export * from './integrity.ts';
export * from './credentials-yaml.ts';
export * from './zip-security.ts';
export * from './redaction.ts';
