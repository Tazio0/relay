import type { Metadata } from 'next';
import { JoinScreen } from '../../features/live/Workspaces.tsx';

export const metadata: Metadata = { title: 'Join a workspace' };

export default function JoinPage() {
  return <JoinScreen />;
}
