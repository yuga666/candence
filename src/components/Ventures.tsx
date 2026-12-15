import { useState } from 'react';
import { Archive, ArchiveRestore, CalendarDays, Layers, Pencil, Plus, Trash2 } from 'lucide-react';
import type { Venture } from '../../shared/types';
import { POST_STATUSES } from '../../shared/types';
import { newId } from '../lib/repo/types';
import { useApp } from '../lib/store';
import { Button, EmptyState, Modal, STATUS_META, cx } from './ui';

const PALETTE = ['#7C5CFF', '#4C8DFF', '#22D3EE', '#2BC48A', '#A3E635', '#F5A524', '#F2555A', '#E879F9'];

function VentureForm({ initial, onDone }: { initial: Venture | null; onDone: () => void }) {
  const { saveVenture, ventures } = useApp();
  const [v, setV] = useState<Venture>(initial ?? { id: newId(), name: '', color: PALETTE[ventures.length % PALETTE.length], description: '', archived: false });
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!v.name.trim()) return;
    setBusy(true);
    try { await saveVenture({ ...v, name: v.name.trim() }); onDone(); } catch { /* toast shown */ } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onDone} title={initial ? 'Edit venture' : 'New venture'}
      footer={<><Button variant="ghost" onClick={onDone}>Cancel</Button><Button variant="primary" loading={busy} disabled={!v.name.trim()} onClick={() => void submit()}>{initial ? 'Save changes' : 'Create venture'}</Button></>}>
      <div className="space-y-4">
        <div>
          <label className="label" htmlFor="vname">Name</label>
          <input id="vname" autoFocus className="field" maxLength={80} placeholder="e.g. Product Launch, Weekly Tips, Brand A" value={v.name}
            onChange={(e) => setV({ ...v, name: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && void submit()} />
        </div>
        <div>
          <span className="label">Color</span>
          <div className="flex flex-wrap gap-2">
            {PALETTE.map((c) => (
              <button key={c} type="button" aria-label={`Color ${c}`} onClick={() => setV({ ...v, color: c })}
                className={cx('size-7 rounded-lg transition-transform', v.color === c && 'scale-110 ring-2 ring-white ring-offset-2 ring-offset-surface')} style={{ background: c }} />
            ))}
          </div>
        </div>
        <div>
          <label className="label" htmlFor="vdesc">Description <span className="font-normal text-faint">· optional</span></label>
          <textarea id="vdesc" className="field min-h-20" placeholder="What is this venture for?" value={v.description ?? ''} onChange={(e) => setV({ ...v, description: e.target.value })} />
        </div>
      </div>
    </Modal>
  );
}

export function VenturesView({ onShowInCalendar }: { onShowInCalendar: (ventureId: string) => void }) {
  const { ventures, posts, saveVenture, deleteVenture } = useApp();
  const [editing, setEditing] = useState<Venture | null | 'new'>(null);
  const [deleting, setDeleting] = useState<Venture | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const list = ventures.filter((v) => showArchived || !v.archived);
  const archivedCount = ventures.filter((v) => v.archived).length;

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 md:px-8">
      <header className="mb-6 flex flex-wrap items-center gap-3">
        <div>
          <h1 className="text-lg font-semibold">Ventures</h1>
          <p className="text-sm text-muted">Group posts by brand, product or campaign, then filter the calendar by them.</p>
        </div>
        <Button className="ml-auto" variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>New venture</Button>
      </header>

      {list.length === 0 ? (
        <EmptyState icon={<Layers className="size-5" />} title="No ventures yet"
          body="Create one for each brand or campaign, like Product Launch or Weekly Tips. Then tag posts with it in the composer."
          action={<Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>Create a venture</Button>} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((v) => {
            const vp = posts.filter((p) => p.venture_id === v.id);
            const next = vp.filter((p) => p.status === 'scheduled' && p.scheduled_at).sort((a, b) => a.scheduled_at!.localeCompare(b.scheduled_at!))[0];
            return (
              <article key={v.id} className={cx('card flex flex-col p-4', v.archived && 'opacity-60')}>
                <div className="flex items-start gap-3">
                  <span className="mt-1 size-3 shrink-0 rounded" style={{ background: v.color }} />
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-sm font-semibold">{v.name}{v.archived && <span className="ml-2 text-xs font-normal text-faint">Archived</span>}</h2>
                    {v.description && <p className="mt-0.5 line-clamp-2 text-xs text-muted">{v.description}</p>}
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                  {POST_STATUSES.map((s) => {
                    const n = vp.filter((p) => p.status === s).length;
                    return n ? <span key={s} className="flex items-center gap-1 text-muted"><span className="size-1.5 rounded-full" style={{ background: STATUS_META[s].color }} />{n} {STATUS_META[s].label.toLowerCase()}</span> : null;
                  })}
                  {vp.length === 0 && <span className="text-faint">No posts yet</span>}
                </div>
                {next && <p className="mt-2 truncate text-xs text-faint">Next: {next.title || next.caption}</p>}
                <div className="mt-4 flex items-center gap-1 border-t border-line pt-3">
                  <Button size="sm" variant="ghost" icon={<CalendarDays className="size-3.5" />} onClick={() => onShowInCalendar(v.id)}>View in calendar</Button>
                  <div className="ml-auto flex">
                    <Button size="sm" variant="ghost" aria-label="Edit" title="Edit" onClick={() => setEditing(v)}><Pencil className="size-3.5" /></Button>
                    <Button size="sm" variant="ghost" aria-label={v.archived ? 'Restore' : 'Archive'} title={v.archived ? 'Restore' : 'Archive'}
                      onClick={() => void saveVenture({ ...v, archived: !v.archived })}>{v.archived ? <ArchiveRestore className="size-3.5" /> : <Archive className="size-3.5" />}</Button>
                    <Button size="sm" variant="ghost" aria-label="Delete" title="Delete" onClick={() => setDeleting(v)}><Trash2 className="size-3.5" /></Button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {archivedCount > 0 && (
        <button className="mt-4 text-xs text-muted hover:text-fg" onClick={() => setShowArchived(!showArchived)}>
          {showArchived ? 'Hide archived' : `Show ${archivedCount} archived`}
        </button>
      )}

      {editing && <VentureForm initial={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />}
      <Modal open={!!deleting} onClose={() => setDeleting(null)} title={`Delete ${deleting?.name ?? 'venture'}?`}
        footer={<><Button variant="ghost" onClick={() => setDeleting(null)}>Keep venture</Button><Button variant="danger" onClick={() => { void deleteVenture(deleting!.id); setDeleting(null); }}>Delete venture</Button></>}>
        <p className="text-sm text-muted">Its posts stay on the calendar without a venture. To hide it without losing the grouping, archive it instead.</p>
      </Modal>
    </div>
  );
}
