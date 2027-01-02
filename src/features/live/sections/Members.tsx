'use client';

import { useText } from '../../preferences/Preferences.tsx';
import { useEffect, useState } from 'react';
import { ROLES, type MemberRow, type Role } from '../../../live/types.ts';
import { Notice, TableWrap } from '../../ui/primitives.tsx';
import { copyText, Field, when, type Ctx } from '../common.tsx';
import { roleLabel } from '../../../domain/roles.ts';

const ROLE_HELP: Record<Role, string> = {
  owner: 'Everything: members, join links, required checks, repository connections.',
  lead: 'Reviews relationships, approves plans, signs off releases, records changes.',
  contributor: 'Works tasks they own, proposes plans, comments.',
  viewer: 'Reads what their scope covers. Changes nothing.',
};

export function MembersSection({ c }: { c: Ctx }) {
  const tr = useText();
  const { snap } = c;
  const owner = snap.me.role === 'owner';
  const [role, setRole] = useState<Exclude<Role, 'owner'>>('contributor');
  const [hours, setHours] = useState('72');
  const [uses, setUses] = useState('5');
  const inRange = (text: string, max: number) => /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= max;
  const validHours = inRange(hours, 720);
  const validUses = inRange(uses, 100);
  const [fresh, setFresh] = useState<{ id: string; url: string; expiresAt: string; role: string } | null>(null);
  const [copied, setCopied] = useState('');
  const [editing, setEditing] = useState<string | null>(null);

  const issued = snap.joinLinks.find(l => l.id === fresh?.id);
  const canCopy = issued && !issued.revoked_at && issued.use_count < issued.max_uses &&
    Date.parse(issued.expires_at) > c.now.getTime();
  useEffect(() => {
    if (fresh && issued && !canCopy) { setFresh(null); setCopied(''); }
  }, [fresh, issued, canCopy]);

  async function make() {
    if (!validHours || !validUses || c.busy) return;
    setFresh(null);
    setCopied('');
    const r = await c.act('Join link created. Copy it now while it is visible.', c.api.createJoinLink(snap.workspace.id, role, Number(hours), Number(uses)));
    if (r.ok) setFresh({ id: r.data.id, url: `${window.location.origin}/join#t=${r.data.token}`, expiresAt: r.data.expiresAt, role });
  }

  return (
    <div className="stack">
      <h2 id="section-heading" tabIndex={-1}>{tr("Members")}</h2>
      <section className="card" aria-labelledby="mem-h">
        <h3 id="mem-h" style={{ marginTop: 0 }}>{tr("People in")} {snap.workspace.name}</h3>
        <TableWrap label={tr("Workspace members")}>
          <table className="workspace-list">
            <thead><tr><th scope="col">{tr("Name")}</th><th scope="col">{tr("Role")}</th><th scope="col">{tr("Sees")}</th><th scope="col">{tr("Can connect repositories")}</th>{owner ? <th scope="col">{tr("Actions")}</th> : null}</tr></thead>
            <tbody>
              {snap.members.map((m) => (
                <tr key={m.user_id}>
                  <th scope="row">{m.display_name}{m.user_id === snap.meId ? ' (you)' : ''}</th>
                  <td data-label={tr("Role")}>{roleLabel(m.role)}</td>
                  <td data-label={tr("Sees")}>{m.scope_all ? 'Every repository' : 'Only repositories granted to them'}</td>
                  <td data-label={tr("Can connect repositories")}>{m.can_connect_repos ? 'Yes' : 'No'}</td>
                  {owner ? <td><button type="button" className="btn btn-small btn-quiet" aria-expanded={editing === m.user_id} onClick={() => setEditing(editing === m.user_id ? null : m.user_id)}>{editing === m.user_id ? tr('Close') : 'Change access'}</button></td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
        {editing ? <Editor key={editing} c={c} member={snap.members.find((m) => m.user_id === editing)} onDone={() => setEditing(null)} /> : null}
        <details style={{ marginTop: '0.75rem' }}>
          <summary>{tr("What each role can do")}</summary>
          <ul className="tight">{ROLES.map((r) => <li key={r}><b>{r}</b>: {ROLE_HELP[r]}</li>)}</ul>
          <p className="muted small">Seeing private repository details needs two things: a role and scope here, and GitHub confirming the person can see that repository. Either one missing hides them.</p>
        </details>
      </section>

      {owner ? (
        <section className="card stack" aria-labelledby="link-h">
          <h3 id="link-h" style={{ margin: 0 }}>{tr("Invite with a link")}</h3>
          <p className="muted" style={{ margin: 0 }}>{tr("Relay never sends an invitation. Create a link, copy it, and share it yourself. It expires, has a use limit, and can be revoked. The secret part is shown once and never stored.")}</p>
          <div className="row" style={{ alignItems: 'end', flexWrap: 'wrap' }}>
            <Field label={tr("Role they get")}><select value={role} onChange={(e) => setRole(e.target.value as Exclude<Role, 'owner'>)}><option value="viewer">{tr("viewer")}</option><option value="contributor">{tr("contributor")}</option><option value="lead">{tr("lead")}</option></select></Field>
            <Field label={tr("Valid for")} hint={tr("hours, up to 720")}><input type="number" min={1} max={720} value={hours} onChange={(e) => setHours(e.target.value)} aria-invalid={!validHours} style={{ width: '6rem' }} /></Field>
            <Field label={tr("People it can admit")} hint={tr("1 to 100")}><input type="number" min={1} max={100} value={uses} onChange={(e) => setUses(e.target.value)} aria-invalid={!validUses} style={{ width: '6rem' }} /></Field>
            <button type="button" className="btn btn-accent" disabled={c.busy || !validHours || !validUses} onClick={() => void make()}>{tr("Create link")}</button>
          </div>
          {(!validHours || !validUses) && <p role="alert">{tr('Use whole numbers from 1 to 720 hours and 1 to 100 people.')}</p>}
          {fresh && canCopy ? (
            <Notice tone="ok" role="status">
              <p style={{ margin: '0 0 0.4rem' }}>Link for the {fresh.role} role, valid until {when(fresh.expiresAt)}. This is the only time it is shown.</p>
              <label htmlFor="fresh-link" className="sr-only">{tr("Join link")}</label>
              <input id="fresh-link" type="text" readOnly value={fresh.url} className="mono" style={{ width: '100%' }} onFocus={(e) => e.currentTarget.select()} />
              <div className="btn-row">
                <button type="button" className="btn btn-small btn-primary" onClick={async () => setCopied((await copyText(fresh.url)) ? 'Copied the link.' : 'Copying was blocked. Select the link above and copy it yourself.')}>{tr("Copy link")}</button>
                <button type="button" className="btn btn-small btn-quiet" onClick={() => { setFresh(null); setCopied(''); }}>{tr("Hide it")}</button>
                <span role="status" className="small">{copied}</span>
              </div>
            </Notice>
          ) : null}
          <h4 style={{ margin: '0.5rem 0 0' }}>{tr("Links so far")}</h4>
          {snap.joinLinks.length === 0 ? <p className="muted" style={{ margin: 0 }}>{tr("None.")}</p> : (
            <TableWrap label={tr("Join links")}>
              <table>
                <thead><tr><th scope="col">{tr("Role")}</th><th scope="col">{tr("Created")}</th><th scope="col">{tr("Expires")}</th><th scope="col">{tr("Used")}</th><th scope="col">{tr("State")}</th><th scope="col">{tr("Action")}</th></tr></thead>
                <tbody>
                  {snap.joinLinks.map((l) => {
                    const state = l.revoked_at ? 'Revoked' : Date.parse(l.expires_at) <= c.now.getTime() ? 'Expired' : l.use_count >= l.max_uses ? 'Used up' : 'Active';
                    return (
                      <tr key={l.id}>
                        <th scope="row">{l.role}</th><td>{when(l.created_at)}</td><td>{when(l.expires_at)}</td><td>{l.use_count} {tr("of")} {l.max_uses}</td><td>{state}</td>
                        <td>{state === 'Active' ? <button type="button" className="btn btn-small btn-quiet" disabled={c.busy} onClick={() => void c.act('Link revoked. It no longer admits anyone.', c.api.revokeJoinLink(l.id))}>{tr("Revoke")}</button> : null}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableWrap>
          )}
        </section>
      ) : <p className="muted small">{tr("The workspace owner manages members and join links.")}</p>}

      <MyName c={c} />
    </div>
  );
}

function Editor({ c, member, onDone }: { c: Ctx; member: MemberRow | undefined; onDone: () => void }) {
  const tr = useText();
  const { snap } = c;
  const [role, setRole] = useState<Role>(member?.role ?? 'viewer');
  const [scopeAll, setScopeAll] = useState(member?.scope_all ?? false);
  const [canConnect, setCanConnect] = useState(member?.can_connect_repos ?? false);
  const [original] = useState(member);
  const [granted, setGranted] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const api = c.api;
  const workspaceId = snap.workspace.id;
  useEffect(() => {
    if (!original) return;
    let active = true;
    void api.getMemberScope(workspaceId, original.user_id).then(r => {
      if (!active) return;
      if (r.ok) setGranted(r.data);
      else setError(r.error.message);
    });
    return () => { active = false; };
  }, [api, original, workspaceId]);
  const [confirmRemove, setConfirmRemove] = useState(false);
  if (!member || !original) return null;
  const self = member.user_id === snap.meId;
  const repos = snap.repositories.filter((r) => r.status !== 'disconnected');
  const effectiveScopeAll = role === 'owner' ? true : scopeAll;

  async function save() {
    if (!original || !granted) return;
    const saved = await c.act('Access saved.', api.saveMemberAccess(workspaceId, original, role, role === 'lead' ? canConnect : role === 'owner', effectiveScopeAll, granted));
    if (!saved.ok) return;
    onDone();
  }

  return (
    <div className="card stack" role="group" aria-label={`Change access for ${member.display_name}`} style={{ marginTop: '0.75rem' }}>
      <b>{member.display_name}</b>
      {error && <p role="alert">{error}</p>}
      {member.version !== original.version && <p role="status">Access changed. Close and reopen this editor to see the latest settings.</p>}
      <div className="row" style={{ alignItems: 'end', flexWrap: 'wrap' }}>
        <Field label={tr("Role")}><select value={role} disabled={self} onChange={(e) => setRole(e.target.value as Role)}>{ROLES.map((r) => <option key={r} value={r}>{r}</option>)}</select></Field>
        {self ? <span className="muted small">{tr("Nobody changes their own role.")}</span> : null}
      </div>
      {role === 'lead' ? <label className="check"><input type="checkbox" checked={canConnect} onChange={(e) => setCanConnect(e.target.checked)} /> <span>May connect repositories (you delegate this; it never lets them see more than their scope)</span></label> : null}
      {role !== 'owner' ? <label className="check"><input type="checkbox" checked={scopeAll} onChange={(e) => setScopeAll(e.target.checked)} /> <span>{tr("May see every repository in this workspace")}</span></label> : null}
      {role !== 'owner' && !scopeAll ? (
        <Field label={tr("Repositories they may see")} hint={tr("(replaces their current grants)")}>
          <select multiple size={Math.min(6, Math.max(2, repos.length))} disabled={!granted} value={granted ?? []} onChange={(e) => setGranted([
              ...(granted ?? []).filter(id => !repos.some(r => r.id === id)),
              ...[...e.target.selectedOptions].map(o => o.value),
            ])}>
            {repos.map((r) => <option key={r.id} value={r.id}>{r.full_name}</option>)}
          </select>
        </Field>
      ) : null}
      <div className="btn-row">
        <button type="button" className="btn btn-primary" disabled={c.busy || !granted || member.version !== original.version} onClick={() => void save()}>{tr("Save access")}</button>
        {!self ? <button type="button" className="btn btn-quiet" disabled={c.busy || member.version !== original.version} onClick={() => setConfirmRemove(true)}>{tr("Remove from workspace")}</button> : null}
        <button type="button" className="btn btn-quiet" onClick={onDone}>{tr("Cancel")}</button>
      </div>
      {confirmRemove ? (
        <div className="notice warn" role="alertdialog" aria-labelledby="rm-h">
          <b id="rm-h">{tr("Remove")} {member.display_name}?</b>
          <p style={{ margin: '0.4rem 0' }}>They lose access and their open tasks become unassigned. Their history stays. They can rejoin only with a link created after removal.</p>
          <div className="btn-row">
            <button type="button" className="btn btn-small btn-primary" disabled={c.busy || member.version !== original.version} onClick={async () => { const r = await c.act('Member removed.', c.api.removeMember(snap.workspace.id, original)); if (r.ok) onDone(); }}>{tr("Remove")}</button>
            <button type="button" className="btn btn-small btn-quiet" onClick={() => setConfirmRemove(false)}>{tr("Keep them")}</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function MyName({ c }: { c: Ctx }) {
  const tr = useText();
  const { snap } = c;
  const key = 'my-name';
  const shown = c.drafts[key] ?? snap.me.display_name;
  return (
    <form className="card row" style={{ alignItems: 'end', flexWrap: 'wrap' }} onSubmit={async (e) => {
      e.preventDefault();
      await c.act('Name updated.', c.api.renameSelf(snap.workspace.id, snap.meId, shown, snap.me.version), () => c.clearDraft(key));
    }}>
      <Field label={tr("What people see as your name")}><input type="text" disabled={c.busy} maxLength={60} value={shown} onChange={(e) => c.setDraft(key, e.target.value)} /></Field>
      <button type="submit" className="btn" disabled={c.busy || !shown.trim() || shown === snap.me.display_name}>{tr("Save name")}</button>
    </form>
  );
}
