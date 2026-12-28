import Home from './Home.tsx';
import { SocialReturn } from '../features/live/SocialReturn.tsx';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

// Pick the screen on the server. The browser must never paint landing content during OAuth.
export default async function Landing({ searchParams }: Props) {
  const query = await searchParams;
  const returning = ['amplifygen3_resume', 'amplifygen3_code', 'amplifygen3_mode']
    .some(key => Object.hasOwn(query, key));
  return returning ? <SocialReturn /> : <Home />;
}
