import type { workspaceBrief } from './assistant.ts';

type Brief = ReturnType<typeof workspaceBrief>;
const endpoint = 'http://127.0.0.1:43187/relay';

// The pairing key never leaves this tab over HTTP. Each read has a new challenge.
// The companion is a local Node stdio process and never receives a Relay cookie.
export async function connectAgent(code: string, read: () => Promise<Brief>, signal: AbortSignal, ready: () => void) {
  if (!/^[a-f0-9]{64}$/.test(code)) throw new Error('code');
  const key = await crypto.subtle.importKey(
    'raw',
    Uint8Array.from(code.match(/../g)!, (hex) => parseInt(hex, 16)),
    'AES-GCM',
    false,
    ['encrypt'],
  );
  async function post(action: string, fields: Record<string, unknown> = {}) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = new TextEncoder().encode(JSON.stringify({ action, at: Date.now(), ...fields }));
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data));
    const bytes = new Uint8Array(12 + cipher.length);
    bytes.set(iv);
    bytes.set(cipher, 12);
    let binary = '';
    for (const byte of bytes) binary += String.fromCharCode(byte);
    const timeout = AbortSignal.timeout(14000);
    const response = await fetch(endpoint, {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: btoa(binary) }),
      signal: action === 'stop' ? timeout : AbortSignal.any([signal, timeout]),
    });
    if (!response.ok) throw new Error('bridge');
    return response.json() as Promise<{ nonce?: string; connected?: boolean }>;
  }
  if (!(await post('pair')).connected) throw new Error('bridge');
  try {
    signal.throwIfAborted();
    ready();
    while (!signal.aborted) {
      const { nonce } = await post('wait');
      if (!nonce) continue;
      if (!/^[a-f0-9]{32}$/.test(nonce)) throw new Error('challenge');
      const brief = await read();
      signal.throwIfAborted();
      await post('answer', { nonce, brief });
    }
  } finally {
    void post('stop').catch(() => undefined);
  }
}
