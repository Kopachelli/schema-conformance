/** Structural equality helpers shared by the schema and surface checkers. */

export function stableString(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'undefined';
  if (Array.isArray(v)) return `[${v.map(stableString).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableString(o[k])}`)
    .join(',')}}`;
}

export function structurallyEqual(a: unknown, b: unknown): boolean {
  return stableString(a) === stableString(b);
}
