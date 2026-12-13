import type { Resource, Dependency } from '../../src/engine/impact.ts';
export const resources: Resource[] = [
  { id: 'schema', label: 'Database schema', kind: 'file' },
  { id: 'api', label: 'Backend API', kind: 'file' },
  { id: 'ui', label: 'Frontend', kind: 'file' },
  { id: 'tests', label: 'Integration tests', kind: 'test' },
  { id: 'docs', label: 'API documentation', kind: 'docs' },
  { id: 'release', label: 'Release v1.0', kind: 'release' },
  { id: 'unrelated', label: 'Brand assets', kind: 'file' }
];
export const dependencies: Dependency[] = [
  { prerequisite: 'schema', dependent: 'api', evidence: 'Declared schema dependency', confidence: 'confirmed' },
  { prerequisite: 'api', dependent: 'ui', evidence: 'Declared API consumer', confidence: 'confirmed' },
  { prerequisite: 'api', dependent: 'tests', evidence: 'Declared test coverage', confidence: 'confirmed' },
  { prerequisite: 'api', dependent: 'docs', evidence: 'Documentation references API', confidence: 'inferred' },
  { prerequisite: 'tests', dependent: 'release', evidence: 'Release verification requirement', confidence: 'confirmed' }
];
