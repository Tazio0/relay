/** A release blocker can be unrelated to security. Older findings encode the topic in the key. */
export function isSecurityFinding(finding: { kind: string; key: string }): boolean {
  return /^(security|secret)$/i.test(finding.kind) || /security|secret/i.test(finding.key);
}

export type SecurityFinding = {
  kind: 'secret' | 'dependency' | 'documentation' | 'configuration';
  severity: 'high' | 'medium' | 'low';
  detail: string;
  path: string;
  line?: number;
};

const secretPatterns = [
  { name: 'private key', pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
  { name: 'AWS access key', pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
  { name: 'GitHub token', pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g },
];

export function scanSecurityAndDocs(code: string, path: string): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  const text = code.slice(0, 96 * 1024);
  for (const rule of secretPatterns) {
    const match = rule.pattern.exec(text);
    if (match) {
      findings.push({ kind: 'secret', severity: 'high', detail: rule.name + ' pattern detected; value redacted', path, line: 1 });
    }
    rule.pattern.lastIndex = 0;
  }
  if (/package-lock\.json$/i.test(path) && /"resolved":\s*"https?:\/\/"/.test(text)) {
    findings.push({ kind: 'dependency', severity: 'medium', detail: 'Lockfile contains resolved package URLs', path });
  }
  if (/\.md$/i.test(path) && !/\bhttps?:\/\//.test(text)) {
    findings.push({ kind: 'documentation', severity: 'low', detail: 'No external documentation links detected', path });
  }
  if (/\.env(?:\.example)?$/i.test(path) && /[=:][A-Za-z0-9+/=_-]{24,}/.test(text)) {
    findings.push({ kind: 'configuration', severity: 'high', detail: 'Potential credential-shaped environment value', path });
  }
  return findings;
}

export function sanitizeAggregateReport(findings: readonly SecurityFinding[]) {
  const counts = { high: 0, medium: 0, low: 0 };
  for (const finding of findings) counts[finding.severity]++;
  return {
    findingCount: findings.length,
    counts,
    kinds: [...new Set(findings.map((finding) => finding.kind))].sort(),
  };
}
