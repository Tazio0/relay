'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { workspaceBrief } from '../../live/assistant.ts';
import { connectAgent } from '../../live/agentBridge.ts';
import { useText } from '../preferences/Preferences.tsx';
import { Icon } from '../ui/Icon.tsx';
import { useBackend } from './backend.tsx';
import { Dialog } from './Dialog.tsx';
import { copyText, type Ctx } from './common.tsx';

const errors: Record<string, string> = {
  key: 'Check your key and provider permissions.',
  session: 'Sign in again before sharing this workspace.',
  model: 'Check the model ID and your access to it.',
  limit: 'Provider limit reached. Check your quota before retrying.',
  timeout: 'The request timed out. Check your usage before retrying.',
  format: 'Check the model ID, API key and question.',
  upstream: 'No complete answer was received. Check the provider before retrying.',
  access: 'Workspace access changed or could not be checked. Refresh before continuing.',
  bridge: 'Connection ended. Check the local agent and request a new pairing code.',
};

export function Assistant({ c }: { c: Ctx }) {
  const tr = useText();
  const { auth } = useBackend();
  const { api, snap } = c;
  const [open, setOpen] = useState(c.query.get('assistant') === 'open');
  const [agent, setAgent] = useState(false);
  const [provider, setProvider] = useState('openai');
  const [model, setModel] = useState('');
  const [key, setKey] = useState('');
  const [titles, setTitles] = useState(false);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(false);
  const [reads, setReads] = useState(0);
  const active = useRef<AbortController | null>(null);
  const expiresAt = useRef(0);
  const sharing = Boolean(key) || (agent && connected);
  const [copyStatus, setCopyStatus] = useState('');
  const response = useRef<HTMLElement>(null);
  useEffect(() => {
    if (answer) response.current?.scrollIntoView({ block: 'nearest' });
  }, [answer]);
  const [client, setClient] = useState('codex');
  const preview = useMemo(() => (open ? workspaceBrief(snap, titles) : null), [open, snap, titles]);
  function disconnect() {
    active.current?.abort();
    active.current = null;
    setKey('');
    setQuestion('');
    setAnswer('');
    setProblem('');
    setConnected(false);
    setBusy(false);
    setReads(0);
    setCopyStatus('');
  }
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  useEffect(() => {
    const expire = () => {
      disconnect();
      setOpen(false);
    };
    // Start at first key entry. A successful request must never renew this deadline.
    expiresAt.current = sharing ? Date.now() + 15 * 60_000 : 0;
    const checkExpiry = () => {
      if (expiresAt.current && Date.now() >= expiresAt.current) expire();
    };
    window.addEventListener('pagehide', expire);
    document.addEventListener('visibilitychange', checkExpiry);
    const timer = sharing ? window.setTimeout(expire, 15 * 60_000) : undefined;
    return () => {
      window.removeEventListener('pagehide', expire);
      document.removeEventListener('visibilitychange', checkExpiry);
      window.clearTimeout(timer);
    };
  }, [sharing]);
  async function fresh(signal: AbortSignal) {
    const session = await auth.getSession();
    if (session.error || session.data.session?.user?.id !== snap.meId) throw new Error('session');
    const r = await api.loadSnapshot(snap.workspace.id, snap.meId);
    signal.throwIfAborted();
    if (
      !r.ok ||
      r.data.me.version !== snap.me.version ||
      r.data.me.role !== snap.me.role ||
      r.data.meId !== snap.meId ||
      r.data.workspace.id !== snap.workspace.id
    )
      throw new Error('access');
    const previous = new Set(snap.repositories.map((r) => r.id));
    if (r.data.repositories.some((r) => !previous.has(r.id))) throw new Error('access');
    return workspaceBrief(r.data, titles);
  }
  async function submit() {
    if (busy || active.current) return;
    if (Date.now() >= expiresAt.current) return disconnect();
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    setBusy(true);
    setAnswer('');
    setProblem('');
    try {
      if (agent) {
        const code = key.trim();
        setKey('');
        await connectAgent(
          code,
          async () => {
            const brief = await fresh(signal);
            setReads((n) => n + 1);
            return brief;
          },
          signal,
          () => {
            setConnected(true);
            setBusy(false);
          },
        );
        return;
      }
      const brief = await fresh(signal);
      if (Date.now() >= expiresAt.current) return disconnect();
      const r = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        cache: 'no-store',
        redirect: 'error',
        body: JSON.stringify({
          userId: snap.meId,
          provider,
          model: model.trim(),
          key: key.trim(),
          question: question.trim(),
          brief,
        }),
      });
      const result = await r.json();
      if (!r.ok || typeof result.answer !== 'string') throw new Error(result.error || 'upstream');
      signal.throwIfAborted();
      setAnswer(result.answer);
      setConnected(true);
    } catch (error) {
      if (signal.aborted) return;
      const code = error instanceof Error ? error.message : '';
      setProblem(errors[code] ?? errors[agent ? 'bridge' : 'upstream']!);
      if (agent || ['session', 'access', 'key'].includes(code)) {
        setConnected(false);
        setKey('');
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  const title = tr('AI assistant');
  const command =
    typeof window === 'undefined'
      ? ''
      : (client === 'claude' ? 'claude mcp add --transport stdio relay -- ' : 'codex mcp add relay -- ') +
        'node "$HOME/Downloads/relay-agent.mjs" ' +
        window.location.origin;
  return (
    <>
      <button
        className="assistant-trigger"
        type="button"
        aria-label={title}
        title={title}
        aria-haspopup="dialog"
        data-linked={connected}
        onClick={() => setOpen(true)}
      >
        <Icon name="agent" />
        <span>AI</span>
        {connected && <i role="img" aria-label={tr('Connected')} />}
      </button>
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <Dialog
            title={title}
            kind="assistant"
            close={() => {
              if (!connected) disconnect();
              setOpen(false);
            }}
          >
            <form
              className="agent-body"
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              <div className="agent-modes">
                {[false, true].map((value) => (
                  <button
                    type="button"
                    key={String(value)}
                    aria-pressed={value === agent}
                    disabled={busy || connected}
                    onClick={() => {
                      if (value !== agent) {
                        disconnect();
                        setAgent(value);
                      }
                    }}
                  >
                    {tr(value ? 'Connect agent' : 'Ask with API key')}
                  </button>
                ))}
              </div>
              <div className="agent-context">
                <div>
                  <Icon name="space" />
                  <strong>{snap.workspace.name}</strong>
                  <span>{tr('Read only')}</span>
                </div>
                <p>
                  {tr(
                    'Relay checks your access on every request. Member lists, comments, files and invite links stay private.',
                  )}
                </p>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={titles}
                    disabled={busy || (agent && connected)}
                    onChange={(e) => setTitles(e.target.checked)}
                  />
                  {tr('Include task, change and resource titles')}
                </label>
                <details>
                  <summary>{tr('Preview shared data')}</summary>
                  <pre>{JSON.stringify(preview, null, 2)}</pre>
                </details>
              </div>
              {agent ? (
                connected ? (
                  <div role="status">
                    <b>{tr('Agent connected')}</b>
                    <p>{tr('Keep this tab open. Sharing ends after 15 minutes or when you disconnect.')}</p>
                    <span className="muted small">
                      {tr('Workspace reads')} · {reads}
                    </span>
                  </div>
                ) : (
                  <>
                    <p>
                      {tr(
                        'Use an MCP client signed in to your own account. Ask it to call relay_workspace for a pairing code.',
                      )}
                    </p>
                    <details className="agent-install">
                      <summary>{tr('Set up Codex or Claude Code')}</summary>
                      <p>
                        {tr(
                          'Download the bridge and run the command on this computer with Node.js 22 or later. Adjust the download path if needed.',
                        )}
                      </p>
                      <a href="/relay-agent.mjs" download="relay-agent.mjs">
                        {tr('Download bridge')}
                      </a>
                      <label>
                        {tr('Client')}
                        <select
                          value={client}
                          onChange={(e) => {
                            setClient(e.target.value);
                            setCopyStatus('');
                          }}
                        >
                          <option value="codex">Codex CLI</option>
                          <option value="claude">Claude Code</option>
                        </select>
                      </label>
                      <pre>{command}</pre>
                      <button
                        className="btn"
                        type="button"
                        onClick={async () =>
                          setCopyStatus(
                            (await copyText(command)) ? 'Command copied' : 'Select the command and copy it manually.',
                          )
                        }
                      >
                        {tr('Copy command')}
                      </button>
                      {copyStatus && (
                        <span className="small" role="status">
                          {tr(copyStatus)}
                        </span>
                      )}
                    </details>
                    <label>
                      {tr('Pairing code')}
                      <input
                        type="password"
                        autoComplete="off"
                        value={key}
                        onChange={(e) => setKey(e.target.value)}
                        maxLength={64}
                        disabled={busy}
                        required
                      />
                    </label>
                    <p className="small muted">
                      {tr(
                        'Allow this agent to read updated summaries for 15 minutes. Your agent may send them to its provider.',
                      )}
                    </p>
                  </>
                )
              ) : (
                <>
                  <div className="agent-provider">
                    <label>
                      {tr('Provider')}
                      <select
                        disabled={connected || busy}
                        value={provider}
                        onChange={(e) => {
                          setKey('');
                          setModel('');
                          setProblem('');
                          setProvider(e.target.value);
                        }}
                      >
                        <option value="openai">OpenAI</option>
                        <option value="anthropic">Anthropic</option>
                      </select>
                    </label>
                    <label>
                      {tr('Model ID')}
                      <input
                        type="text"
                        required
                        value={model}
                        maxLength={100}
                        spellCheck={false}
                        disabled={busy}
                        onChange={(e) => setModel(e.target.value)}
                      />
                    </label>
                  </div>
                  {!connected && (
                    <label>
                      {tr('API key')}
                      <input
                        type="password"
                        required
                        autoComplete="off"
                        maxLength={512}
                        disabled={busy}
                        value={key}
                        onChange={(e) => setKey(e.target.value)}
                      />
                    </label>
                  )}
                  <label>
                    {tr('Question')}
                    <textarea
                      rows={2}
                      maxLength={1800}
                      required
                      disabled={busy}
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                      placeholder={tr('What needs checking before we ship?')}
                    />
                  </label>
                  <p className="muted small">
                    {tr(
                      'Relay forwards your key, question and a fresh summary to the provider. API charges may apply. This tab keeps the key for up to 15 minutes.',
                    )}
                  </p>
                </>
              )}
              {problem && (
                <p role="alert" className="notice err">
                  {tr(problem)}
                </p>
              )}
              <div className="agent-actions">
                {(connected || busy) && (
                  <button type="button" className="btn" onClick={disconnect}>
                    {tr(busy ? 'Cancel' : 'Disconnect')}
                  </button>
                )}
                {(!agent || !connected) && (
                  <button
                    type="submit"
                    className="btn btn-accent"
                    disabled={
                      busy || !key.trim() || (agent ? key.trim().length !== 64 : !model.trim() || !question.trim())
                    }
                  >
                    {tr(busy ? 'Working…' : agent ? 'Allow agent' : 'Ask')}
                  </button>
                )}
              </div>
              {answer && (
                <section ref={response} className="agent-answer" role="status">
                  <h3>{tr('Assistant response')}</h3>
                  <p>{answer}</p>
                </section>
              )}
            </form>
          </Dialog>,
          document.body,
        )}
    </>
  );
}
