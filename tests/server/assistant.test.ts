import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createRequestLimits } from '../../src/server/requestLimits.ts';
import { askRoute } from '../../src/server/handlers/assistant.ts';

const origin = 'https://relay.example';
const session = async () => ({ userId: 'local-tester' });
const payload = {
  userId: 'local-tester',
  provider: 'openai',
  model: 'example-model',
  key: 'sk-' + 'example'.repeat(4),
  question: 'Which checks need attention?',
  brief: { workspace: 'Atlas', repositories: [{ name: 'team/app', readiness: 'Unknown' }] },
};
const request = (overrides: Record<string, unknown> = {}, from = origin, type = 'application/json') =>
  new Request(origin + '/api/assistant', {
    method: 'POST',
    headers: { origin: from, 'content-type': type },
    body: JSON.stringify({ ...payload, ...overrides }),
  });
const openAIResponse = (text: string) =>
  Response.json({
    status: 'completed',
    output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
  });
describe('read-only workspace assistant', () => {
  it('refuses unauthorised or malformed requests before making a provider request', async () => {
    let calls = 0;
    const send = async () => {
      calls++;
      return openAIResponse('unexpected');
    };
    assert.equal((await askRoute(request(), { session: async () => null, send })).status, 401);
    const cases: [Request, number][] = [
      [request({}, 'https://another.example'), 403],
      [request({ userId: 'another' }), 403],
      [request({}, origin, 'text/plain'), 415],
      [request({ provider: 'custom' }), 400],
      [request({ model: 'https://example.test' }), 400],
      [request({ question: '' }), 400],
      [request({ key: 'sk-ant-' + 'example'.repeat(5) }), 400],
      [request({ provider: 'anthropic' }), 400],
      [request({ question: payload.key }), 400],
      [request({ brief: null }), 400],
      [request({ question: 'a'.repeat(65536) }), 413],
    ];
    for (const [req, status] of cases) assert.equal((await askRoute(req, { session, send })).status, status);
    assert.equal(calls, 0);
  });
  for (const provider of ['openai', 'anthropic']) {
    it('uses the fixed ' + provider + ' endpoint and sends the key only as a credential', async () => {
      const open = provider === 'openai';
      const key = open ? payload.key : 'sk-ant-' + 'example'.repeat(5);
      const sent: Request[] = [];
      const res = await askRoute(request({ key, provider }), {
        session,
        send: async (url, init) => {
          sent.push(new Request(url, init));
          return open
            ? openAIResponse('Check CI.')
            : Response.json({
                content: [
                  { type: 'thinking', thinking: 'private' },
                  { type: 'text', text: 'Check CI.' },
                ],
                stop_reason: 'end_turn',
              });
        },
      });
      assert.equal(sent.length, 1);
      const req = sent[0]!;
      assert.equal(req.url, open ? 'https://api.openai.com/v1/responses' : 'https://api.anthropic.com/v1/messages');
      assert.equal(req.headers.get(open ? 'authorization' : 'x-api-key'), (open ? 'Bearer ' : '') + key);
      assert.equal(req.headers.get('cookie'), null);
      assert.equal(req.cache, 'no-store');
      assert.equal(req.redirect, 'error');
      const body = await req.json();
      assert.equal(JSON.stringify(body).includes(key), false);
      assert.match(body.instructions ?? body.system, /untrusted/);
      if (open) assert.equal(body.store, false);
      assert.deepEqual(JSON.parse(open ? body.input : body.messages[0].content), {
        question: payload.question,
        workspaceData: payload.brief,
      });
      assert.equal(res.status, 200);
      assert.match(res.headers.get('cache-control')!, /no-store/);
      assert.deepEqual(await res.json(), { answer: 'Check CI.' });
    });
  }
  it('never forwards provider diagnostics, truncated responses or a reflected credential', async () => {
    const cases: [Response, number][] = [
      [new Response(payload.key, { status: 401 }), 422],
      [new Response(payload.key, { status: 429 }), 429],
      [openAIResponse(payload.key), 502],
      [Response.json({ status: 'incomplete', output: [] }), 502],
      [new Response('a'.repeat(270000)), 502],
      [new Response('bad data'), 502],
    ];
    for (const [r, status] of cases) {
      const response = await askRoute(request(), { session, send: async () => r, limits: createRequestLimits() });
      assert.equal(response.status, status);
      assert.doesNotMatch(await response.text(), /example|bad data/);
    }
  });
});

it('allows one assistant request per user, respects provider cooldown and recovers after expiry', async () => {
  let now = 1000;
  const limits = createRequestLimits(() => now);
  let notify!: () => void;
  let respond!: (response: Response) => void;
  const started = new Promise<void>((resolve) => {
    notify = resolve;
  });
  const upstream = new Promise<Response>((resolve) => {
    respond = resolve;
  });
  let sent = 0;
  const deps = {
    session,
    limits,
    send: async () => {
      sent++;
      notify();
      return upstream;
    },
  };
  const first = askRoute(request(), deps);
  await started;
  const duplicate = await askRoute(request(), deps);
  assert.equal(duplicate.status, 429);
  assert.equal(duplicate.headers.get('retry-after'), '2');
  assert.equal(sent, 1);
  respond(new Response('provider detail', { status: 429, headers: { 'Retry-After': '23' } }));
  assert.equal((await first).headers.get('retry-after'), '23');
  now += 8000;
  const cooling = await askRoute(request(), deps);
  assert.equal(cooling.status, 429);
  assert.equal(cooling.headers.get('retry-after'), '15');
  assert.deepEqual(await cooling.json(), { error: 'limit' });
  assert.equal(sent, 1);
  const send = async () => openAIResponse('Check your build.');
  const other = await askRoute(request({ userId: 'second' }), {
    session: async () => ({ userId: 'second' }),
    limits,
    send,
  });
  assert.equal(other.status, 200);
  now += 15000;
  assert.equal((await askRoute(request(), { session, limits, send })).status, 200);
});
