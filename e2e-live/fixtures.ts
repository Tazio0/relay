// Fixtures for the emulated-backend run: a small, fictional product ("Parcelroom") as a reviewed manifest.
export const MANIFEST = {
  relay: 1,
  project: 'Parcelroom',
  resources: [
    { id: 'orders-migration', label: 'Orders migration', kind: 'migration', paths: ['db/migrations/**'] },
    { id: 'orders-api', label: 'Orders API', kind: 'api', paths: ['api/orders/**'] },
    { id: 'mobile-app', label: 'Mobile app', kind: 'consumer', paths: ['app/**'] },
    { id: 'contract-tests', label: 'Contract tests', kind: 'test', paths: ['tests/contract/**'] },
    { id: 'api-docs', label: 'API documentation', kind: 'docs', paths: ['docs/api/**'] },
    { id: 'partner-docs', label: 'Partner onboarding documentation for the orders API', kind: 'docs', paths: ['docs/partners/**'] },
    { id: 'brand-assets', label: 'Brand assets', kind: 'file', paths: ['brand/**'] },
  ],
  dependencies: [
    { from: 'orders-migration', to: 'orders-api', kind: 'declares', evidence: 'The API reads the orders table.' },
    { from: 'orders-api', to: 'mobile-app', kind: 'calls', evidence: 'The mobile app calls the orders endpoint.' },
    { from: 'orders-api', to: 'contract-tests', kind: 'tests', evidence: 'The contract suite covers the orders endpoint.' },
    { from: 'orders-api', to: 'api-docs', kind: 'documents', evidence: 'The docs describe the orders endpoint.' },
    { from: 'api-docs', to: 'partner-docs', kind: 'documents', evidence: 'The partner guide links to the API documentation.' },
  ],
};
