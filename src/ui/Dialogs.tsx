import { useMemo, useState } from 'react';
import { ArrowLeftRight, AlertTriangle, AlertOctagon, Sparkles } from 'lucide-react';
import { fullName } from '../model/people';
import { relationship, relationSentence } from '../model/relationship';
import type { Issue } from '../model/validate';
import { useStore } from '../store/store';
import { Dialog, PersonPicker } from './common';

export function RelationshipDialog({ initialA, initialB, onClose }: { initialA: string | null; initialB: string | null; onClose: () => void }) {
  const tree = useStore((s) => s.tree);
  const setHighlight = useStore((s) => s.setHighlight);
  const [a, setA] = useState<string | null>(initialA);
  const [b, setB] = useState<string | null>(initialB);
  const r = useMemo(() => (a && b && tree.persons[a] && tree.persons[b] ? relationship(tree, a, b) : null), [tree, a, b]);
  const reverse = useMemo(() => (a && b && r && r.kind !== 'none' ? relationship(tree, b, a) : null), [tree, a, b, r]);
  return (
    <Dialog open onClose={onClose} title="How are they related?" footer={
      <>
        <button className="btn" onClick={onClose}>Close</button>
        <button className="btn primary" disabled={!r || r.path.length < 2} onClick={() => { setHighlight(r!.path); onClose(); }}><Sparkles size={15} /> Show path on tree</button>
      </>
    }>
      <div className="dlg-body">
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <PersonPicker tree={tree} value={a} onChange={setA} label="Person A" autoFocus={!a} />
          <button className="icon-btn" style={{ flex: 'none', marginBottom: 2 }} onClick={() => { setA(b); setB(a); }} aria-label="Swap people"><ArrowLeftRight size={18} /></button>
          <PersonPicker tree={tree} value={b} onChange={setB} label="Person B" autoFocus={!!a && !b} />
        </div>
        {r && a && b && (
          <div className="rel-result" aria-live="polite">
            <div className="muted">{fullName(tree.persons[b])} is {fullName(tree.persons[a])}'s</div>
            <div className="big">{r.label}</div>
            {reverse && r.kind !== 'self' && <div className="muted">and {fullName(tree.persons[a])} is their {reverse.label}</div>}
            {r.common && r.common.length > 0 && (
              <div className="muted" style={{ marginTop: 6 }}>Common ancestor{r.common.length > 1 ? 's' : ''}: {r.common.map((c) => fullName(tree.persons[c])).join(' & ')}</div>
            )}
            {r.path.length > 1 && (
              <div className="rel-path" aria-label="Connection path">
                {r.path.map((id, i) => (
                  <span key={id} style={{ display: 'contents' }}>
                    {i > 0 && <span aria-hidden="true">→</span>}
                    <span className="step">{fullName(tree.persons[id])}</span>
                  </span>
                ))}
              </div>
            )}
            <span className="sr-only">{relationSentence(tree, a, b, r)}</span>
          </div>
        )}
      </div>
    </Dialog>
  );
}

export function IssuesDialog({ issues, onClose }: { issues: Issue[]; onClose: () => void }) {
  const tree = useStore((s) => s.tree);
  const select = useStore((s) => s.select);
  return (
    <Dialog open onClose={onClose} title={`Data checks (${issues.length})`} footer={<button className="btn" onClick={onClose}>Close</button>}>
      <div className="dlg-body">
        {issues.length === 0 ? <p className="muted">No problems found — dates are consistent across your tree. 🎉</p> : (
          <div className="issues-list">
            {issues.map((i) => (
              <button key={i.id} className={`issue ${i.severity}`} onClick={() => { onClose(); select(i.personId, { center: true, panel: true }); }}>
                {i.severity === 'error' ? <AlertOctagon size={16} color="var(--danger)" /> : <AlertTriangle size={16} color="var(--warn)" />}
                <span><b>{fullName(tree.persons[i.personId])}</b><small>{i.message}</small></span>
              </button>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
}

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
  const rows: [string, string][] = [
    [`${mod} K  or  /`, 'Search people & actions'],
    ['← → ↑ ↓', 'Move between relatives'],
    ['Enter', 'Open details of selected person'],
    ['P / M / C / S', 'Add parent / partner / child / sibling'],
    ['Delete', 'Delete selected person (undoable)'],
    [`${mod} Z`, 'Undo'],
    [`${mod} ⇧ Z`, 'Redo'],
    ['F', 'Fit tree to screen'],
    ['H', 'Go to home person'],
    ['+ / −', 'Zoom'],
    ['Esc', 'Close panel / clear selection'],
  ];
  return (
    <Dialog open onClose={onClose} title="Keyboard shortcuts" footer={<button className="btn" onClick={onClose}>Close</button>}>
      <div className="dlg-body">
        <div className="shortcuts">{rows.map(([k, d]) => <span key={k} style={{ display: 'contents' }}><kbd>{k}</kbd><span>{d}</span></span>)}</div>
        <p className="muted" style={{ margin: 0 }}>On touch screens: drag to pan, pinch to zoom, tap a person to select, tap again for details.</p>
      </div>
    </Dialog>
  );
}
