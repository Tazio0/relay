import type { Metadata } from 'next';
import { DemoApp } from '../../features/demo/DemoApp.tsx';

export const metadata: Metadata = {
  title: 'Demo',
  description: 'Walk through a release that was "done" until a migration changed it. Sample workspace, no sign-up.',
};

export default function DemoPage() {
  return <DemoApp />;
}
