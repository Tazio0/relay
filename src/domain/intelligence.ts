export type EvidenceFinding = {
  fingerprint: string;
  category: 'security' | 'testing' | 'documentation' | 'configuration' | 'dependencies' | 'issues';
  title: string;
  detail: string;
  revision: string;
  source: 'provider' | 'repository' | 'branch' | 'manual';
};

export function fingerprintFinding(category: string, title: string, detail: string): string {
  const text = category + '\0' + title.trim().toLowerCase() + '\0' + detail.trim().toLowerCase();
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function deduplicateFindings(findings: readonly EvidenceFinding[]) {
  const byFingerprint = new Map<string, EvidenceFinding>();
  for (const finding of findings) {
    const fingerprint = fingerprintFinding(finding.category, finding.title, finding.detail);
    if (!byFingerprint.has(fingerprint)) byFingerprint.set(fingerprint, { ...finding, fingerprint });
  }
  return [...byFingerprint.values()];
}

export function buildSuggestions(findings: readonly EvidenceFinding[]) {
  const rank = { security: 5, testing: 4, dependencies: 3, configuration: 3, documentation: 2, issues: 1 };
  return deduplicateFindings(findings)
    .sort((a, b) => rank[b.category] - rank[a.category] || a.title.localeCompare(b.title))
    .map((finding) => ({ finding, action: 'Create issue', confidence: rank[finding.category] >= 4 ? 'high' : 'evidence-backed' }));
}
