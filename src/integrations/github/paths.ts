/** What a changed path probably is, from its location and name only. Contents are never read here. */
export type PathKind = 'migration' | 'api-spec' | 'docs' | 'workflow' | 'test' | 'source' | 'unsupported-schema' | 'other';

const SCHEMA_TOOLS = /(^|\/)(schema\.prisma|changelog[^/]*\.(xml|ya?ml)|db\.changelog[^/]*|flyway\.conf|alembic\.ini)$/i;

export function classifyPath(path: string): PathKind {
  const p = path.replace(/^\/+/, '');
  if (SCHEMA_TOOLS.test(p)) return 'unsupported-schema';
  if (/(^|\/)(migrations?|db\/migrate)\/.+\.sql$/i.test(p)) return 'migration';
  if (/(^|\/)(openapi|swagger)[^/]*\.(ya?ml|json)$/i.test(p)) return 'api-spec';
  if (/^\.github\/workflows\/.+\.ya?ml$/i.test(p)) return 'workflow';
  if (/(^|\/)(readme|changelog)[^/]*\.(md|mdx|rst|txt)$/i.test(p) || /(^|\/)docs?\/.+\.(md|mdx|rst|txt)$/i.test(p)) return 'docs';
  if (/(^|\/)(tests?|__tests__|e2e|spec)\//i.test(p) || /\.(test|spec)\.[cm]?[jt]sx?$/i.test(p)) return 'test';
  if (/\.(ts|tsx|js|jsx|mjs|cjs|py|rb|go|rs|java|kt|cs|php|swift|sql)$/i.test(p)) return 'source';
  return 'other';
}

/** Paths in formats Relay cannot interpret, reported instead of silently ignored. */
export function unsupportedFormats(paths: string[]): string[] {
  return [...new Set(paths.filter((p) => classifyPath(p) === 'unsupported-schema'))].sort().slice(0, 20);
}
