/**
 * No-op DeepSeek Harness plugin.
 *
 * This plugin intentionally implements zero runtime behavior. Its sole purpose
 * is to test whether `dsh.dataDirs` declarations in `package.json` take effect
 * according to `docs/contracts/plugin-data-declaration.md`.
 */
export const name = 'data-dirs-probe';

export function apply() {
  // Intentionally empty: no commands, no routes, no UI, no side effects.
}
