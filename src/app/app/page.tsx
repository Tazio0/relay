import type { Metadata } from 'next';
import { WorkspacesScreen } from '../../features/live/Workspaces.tsx';

export const metadata: Metadata = { title: 'Workspaces' };

export default function AppHome() {
  return <WorkspacesScreen />;
}
