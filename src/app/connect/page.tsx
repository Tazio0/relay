import type { Metadata } from 'next';
import { ConnectInfo } from '../../features/live/ConnectInfo.tsx';

export const metadata: Metadata = { title: 'Connect a repository' };

export default function ConnectPage() {
  return <ConnectInfo />;
}
