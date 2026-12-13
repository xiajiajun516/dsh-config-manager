export interface CssImportEntry {
  specifier: string
  line: number
}

export interface CssSourceFile {
  file: string
  content: string
}

export interface CssBundleResult {
  css: string
  files: string[]
  sources: CssSourceFile[]
}

export function stripCssComments(css: string): string
export function parseCssImports(css: string): CssImportEntry[]
export function loadCssBundle(entryPath: string): CssBundleResult
export function loadBundledCss(entryPath: string): string
