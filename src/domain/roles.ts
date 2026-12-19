export type RelayRole = 'owner' | 'lead' | 'contributor' | 'viewer';
export type RelayUiRole = 'Owner' | 'Administrator' | 'Developer' | 'Viewer';

export function roleLabel(role: RelayRole): RelayUiRole {
  if (role === 'owner') return 'Owner';
  if (role === 'lead') return 'Administrator';
  if (role === 'contributor') return 'Developer';
  return 'Viewer';
}
