/** This build's version, filled in from package.json by vite.config.ts. */
export const APP_VERSION: string = (import.meta as any).env?.VITE_APP_VERSION ?? '0.0.0';

/** True when version `a` is lower than `b`, comparing dot-separated numbers. */
export function isOlder(a: string, b: string): boolean {
  const parts = (v: string) => v.trim().replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0);
    if (diff !== 0) return diff < 0;
  }
  return false;
}
