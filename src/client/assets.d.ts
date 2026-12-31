/**
 * PNG imports in the client bundle are inlined as data URLs by the
 * `pngDataUrlPlugin` in `tsdown.config.ts` (single-file client constraint).
 */
declare module '*.png' {
  const dataUrl: string
  export default dataUrl
}
