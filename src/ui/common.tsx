import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { formatDate, normalizeDate } from '../model/dates';
import { fullName, initials, lifespan } from '../model/people';
import { searchPersons } from '../model/search';
import type { Person, TreeData } from '../model/types';
import { useT } from '../i18n';

/** Native <dialog>: focus trapping, Esc and top-layer for free. */
export function Dialog({ open, onClose, title, children, footer, className = '', labelledBy }: {
  open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; footer?: ReactNode; className?: string; labelledBy?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const t = useT();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={`dlg ${className}`}
      aria-labelledby={labelledBy ?? (title ? id : undefined)}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
    >
      {open && (
        <>
          {title && (
            <div className="dlg-head">
              <h2 id={id}>{title}</h2>
              <button className="icon-btn" onClick={onClose} aria-label={t('Close')}><X size={18} /></button>
            </div>
          )}
          {children}
          {footer && <div className="dlg-foot">{footer}</div>}
        </>
      )}
    </dialog>
  );
}

export function MiniAvatar({ p }: { p: Person }) {
  return <span className={`mini-av sex-${p.sex}`} aria-hidden="true" style={{ flex: 'none' }}>{p.photo ? <img src={p.photo} alt="" /> : initials(p)}</span>;
}

/**
 * Date input that accepts free text and shows how it was understood
 * ("about 1850" → "c. 1850") before committing on blur/Enter.
 */
export function DateField({ label, value, onCommit, autoFocus, placeholder: ph }: {
  label: string; value?: string; onCommit: (v: string | undefined) => void; autoFocus?: boolean; placeholder?: string;
}) {
  const t = useT();
  const placeholder = ph ?? t('e.g. 1850, c. 1850, 3 Mar 1850');
  const [text, setText] = useState(value ? formatDate(value) : '');
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setText(value ? formatDate(value) : ''); }, [value, t.locale]);
  const norm = normalizeDate(text);
  const understood = norm && !/^\(/.test(norm) ? formatDate(norm) : null;
  const commit = () => { focused.current = false; onCommit(norm); if (norm) setText(formatDate(norm)); };
  return (
    <label className="field">
      <span>{label}</span>
      <input
        className="input" value={text} placeholder={placeholder} autoFocus={autoFocus} inputMode="text" autoComplete="off"
        onFocus={() => (focused.current = true)} onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
      <span className={`hint ${text && !understood ? 'warn' : understood ? 'ok' : ''}`}>
        {text ? (understood ? (understood !== text ? t('Understood as {date}', { date: understood }) : ' ') : t('Kept as free text')) : ' '}
      </span>
    </label>
  );
}

/** Live-updating draft date for forms that commit everything at once. */
export function DraftDate({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const t = useT();
  const norm = normalizeDate(value);
  const understood = norm && !/^\(/.test(norm) ? formatDate(norm) : null;
  return (
    <label className="field">
      <span>{label}</span>
      <input className="input" value={value} onChange={(e) => onChange(e.target.value)} placeholder={t('1850, c. 1850, 1850s…')} autoComplete="off" />
      <span className={`hint ${value && !understood ? 'warn' : understood ? 'ok' : ''}`}>
        {value ? (understood ? (understood !== value ? `→ ${understood}` : ' ') : t('Kept as free text')) : ' '}
      </span>
    </label>
  );
}

/** Combobox to pick a person (fuzzy search). */
export function PersonPicker({ tree, value, onChange, label, exclude = [], autoFocus }: {
  tree: TreeData; value: string | null; onChange: (id: string | null) => void; label: string; exclude?: string[]; autoFocus?: boolean;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const t = useT();
  const results = searchPersons(tree, q, 8).filter((p) => !exclude.includes(p.id));
  const chosen = value ? tree.persons[value] : null;
  if (chosen) {
    return (
      <div className="field">
        <span className="label">{label}</span>
        <div className="linking"><MiniAvatar p={chosen} /><b>{fullName(chosen)} <small className="muted">{lifespan(chosen)}</small></b>
          <button className="btn sm ghost" onClick={() => onChange(null)}>{t('Change')}</button></div>
      </div>
    );
  }
  return (
    <div className="field picker">
      <span className="label">{label}</span>
      <input
        className="input" role="combobox" aria-expanded={open && results.length > 0} aria-controls={listId} aria-autocomplete="list"
        value={q} autoFocus={autoFocus} placeholder={t('Type a name…')}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }}
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(results.length - 1, a + 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
          if (e.key === 'Enter' && results[active]) { e.preventDefault(); onChange(results[active].id); setQ(''); }
        }}
      />
      {open && results.length > 0 && (
        <div className="picker-list" role="listbox" id={listId}>
          {results.map((p, i) => (
            <button key={p.id} role="option" aria-selected={i === active} className={i === active ? 'active' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange(p.id); setQ(''); }}>
              <MiniAvatar p={p} /> {fullName(p)} <span>{lifespan(p)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
