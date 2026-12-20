export function browserFamily(agent = '') {
  if (/Edg\//.test(agent)) return 'Edge';
  if (/Firefox|FxiOS/.test(agent)) return 'Firefox';
  if (/Chrome|CriOS/.test(agent)) return 'Chrome';
  if (/Safari/.test(agent)) return 'Safari';
  return 'Browser';
}

export type SignIn = { browser: string; started_at: string; current_browser: boolean };

export function signInAlert(events: SignIn[], now = Date.now()) {
  const current = events.find(event => event.current_browser);
  if (events.filter(event => Date.parse(event.started_at) > now - 15 * 60_000).length >= 3) {
    return 'Several sign-ins in 15 minutes. Review your devices.';
  }
  if (current && events.some(event => !event.current_browser && Date.parse(event.started_at) > Date.parse(current.started_at))) {
    return 'Another browser signed in to your account.';
  }
  return '';
}
