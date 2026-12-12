import type { Metadata } from 'next';
import { SignInScreen } from '../../features/live/SignIn.tsx';

export const metadata: Metadata = { title: 'Sign in' };

export default function SignInPage() {
  return <SignInScreen />;
}
