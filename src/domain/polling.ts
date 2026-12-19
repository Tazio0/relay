export function nextBackoffMs(failures: number, base = 5000, maximum = 60000) {
  const capped = Math.min(maximum, base * 2 ** Math.max(0, failures));
  const jitter = Math.floor(Math.random() * Math.min(1000, capped * 0.15));
  return capped + jitter;
}

export function visiblePollAllowed(hidden: boolean, inFlight: boolean) {
  return !hidden && !inFlight;
}
