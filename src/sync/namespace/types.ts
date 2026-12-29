export type SyncV2NamespaceChannel = 'git' | 'webdav' | 's3' | 'gist';

export interface SyncV2NamespaceLocation {
  readonly kind: 'git-branch' | 'webdav-collection' | 's3-prefix';
  readonly label: string;
  readonly branch?: string;
  readonly path?: string;
}

export interface SyncV2NamespaceLegacy {
  readonly present: boolean;
  readonly location: SyncV2NamespaceLocation;
  readonly canMigrate: boolean;
  readonly reason?: string;
}

export interface SyncV2NamespaceView {
  readonly channel: SyncV2NamespaceChannel;
  readonly mode: 'unified' | 'legacy' | 'unsupported' | 'error';
  readonly reason?: string;
  readonly active: SyncV2NamespaceLocation | null;
  readonly target: SyncV2NamespaceLocation | null;
  readonly configuredBranch: string | null;
  readonly legacy: SyncV2NamespaceLegacy | null;
  readonly initialized: boolean;
  readonly baseline: 'matched' | 'none' | 'unowned';
}

/** GET /sync/v2/namespace 成功信封载荷：只含已配置通道，顺序 Git → WebDAV → S3 → Gist。 */
export interface SyncV2NamespaceViews {
  readonly views: SyncV2NamespaceView[];
}

export interface SyncV2NamespaceMigrationPreview {
  readonly planId: string;
  readonly channel: SyncV2NamespaceChannel;
  readonly from: SyncV2NamespaceLocation;
  readonly to: SyncV2NamespaceLocation;
  readonly status: 'ready' | 'already-unified' | 'blocked';
  readonly blockedReason?: string;
  readonly objects: number | null;
  readonly bytes: number | null;
}

export interface SyncV2NamespaceMigrationResult {
  readonly channel: SyncV2NamespaceChannel;
  readonly from: SyncV2NamespaceLocation;
  readonly to: SyncV2NamespaceLocation;
  readonly migrated: boolean;
  readonly status: 'migrated' | 'already-unified';
  readonly objects: number | null;
  readonly bytes: number | null;
  readonly legacyKept: true;
}

export interface SyncV2BaselineResetPreview {
  readonly channel: SyncV2NamespaceChannel;
  readonly status: 'ready' | 'blocked';
  readonly blockedReason?: string;
  readonly planId?: string;
}

export interface SyncV2BaselineResetResult {
  readonly channel: SyncV2NamespaceChannel;
  readonly status: 'reset';
  readonly reset: true;
}

export class SyncV2NamespaceError extends Error {
  readonly code: 'plan-changed' | 'migration-blocked' | 'unsupported' | 'unconfigured' | 'invalid-request';
  readonly detail: string | undefined;
  constructor(code: SyncV2NamespaceError['code'], detail?: string) {
    super(detail === undefined ? code : `${code}: ${detail}`);
    this.name = 'SyncV2NamespaceError';
    this.code = code;
    this.detail = detail;
  }
}
