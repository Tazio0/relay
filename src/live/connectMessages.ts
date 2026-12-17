/** What the person is told when the GitHub flow sends them back with `?error=<code>`. Codes only travel in the URL, never details. */
export const CONNECT_ERRORS: Record<string, string> = {
  'no-repository-access': 'No connected repository matched your GitHub access. Check the GitHub account and the repositories selected for the app.',
  'repository-not-selected': 'That repository was not selected for the Relay app, or your GitHub account cannot reach it. In GitHub, add it to the Relay app installation, then connect again.',
  'no-session': 'Your Relay session ended during the connection. Sign in and start again.',
  'missing-intent': 'The connection did not start from Relay (or took longer than ten minutes). Start again from this page.',
  'bad-intent': 'The connection could not be verified. Start again from this page.',
  'expired-intent': 'The connection took longer than ten minutes. Start again.',
  'user-mismatch': 'A different person is signed in now than the one who started the connection. Nothing was connected; start again.',
  'state-mismatch': 'GitHub returned an unexpected value, so nothing was connected. Start again.',
  'bad-installation-id': 'GitHub did not send a usable installation. Start again.',
  'authorization-required': 'GitHub needs you to authorise the Relay app to confirm your access. Start again and approve it.',
  'not-authorised': 'Your GitHub account is not allowed to see that installation, so nothing was connected.',
  'provider-error': 'GitHub did not answer as expected. Nothing was connected. Try again in a moment.',
  'not-configured': 'This deployment has no GitHub App configured yet, so repositories cannot be connected here. The README lists the shortest steps.',
  'server-error': 'Something went wrong on the server. Nothing was connected. Try again.',
};
