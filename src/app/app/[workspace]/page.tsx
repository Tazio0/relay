import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { WorkspaceApp } from '../../../features/live/WorkspaceApp.tsx';

export const metadata: Metadata = { title: 'Workspace' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function WorkspacePage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  if (!UUID.test(workspace)) notFound();
  return <WorkspaceApp workspaceId={workspace.toLowerCase()} />;
}
