/**
 * Viewer for scanned documents: zoom to the cursor (wheel, pinch,
 * double-click, + / −), drag to pan, rotate, fit, page by page with
 * thumbnails and the keyboard. Used full screen for files of many pages
 * (Léonore, IIIF registers) and inline beside the act transcription.
 */
import { createPortal } from 'react-dom';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, Loader2, Maximize, RotateCw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useT } from '../i18n';
import { formatDate } from '../model/dates';
import { resolveSrc, type DocPage, type DocSet } from '../research/documents';

interface View { s: number; x: number; y: number; r: number }

/** A picture that resolves "media:" references (pictures kept on this device). */
export function Resolved({ src, alt, className, onLoad, onError, draggable }: { src: string; alt: string; className?: string; onLoad?: (e: React.SyntheticEvent<HTMLImageElement>) => void; onError?: () => void; draggable?: boolean }) {
  const [url, setUrl] = useState<string | undefined>(src.startsWith('media:') ? undefined : src);
  useEffect(() => {
    let live = true;
    if (src.startsWith('media:')) resolveSrc(src).then((u) => { if (live) { if (u) setUrl(u); else onError?.(); } });
    else setUrl(src);
    return () => { live = false; };
  }, [src]); // eslint-disable-line react-hooks/exhaustive-deps
  return url ? <img src={url} alt={alt} className={className} onLoad={onLoad} onError={onError} draggable={draggable} referrerPolicy="no-referrer" /> : null;
}

/** One zoomable, pannable page. */
export function PageView({ page, alt, toolbar }: { page: DocPage; alt: string; toolbar?: ReactNode }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const nat = useRef({ w: 0, h: 0 });
  const [v, setV] = useState<View>({ s: 1, x: 0, y: 0, r: 0 });
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; s: number } | null>(null);

  const fit = useCallback((r = v.r) => {
    const el = box.current, { w, h } = nat.current;
    if (!el || !w) return;
    const rot = r % 180 !== 0;
    const iw = rot ? h : w, ih = rot ? w : h;
    const s = Math.min(el.clientWidth / iw, el.clientHeight / ih) * 0.98;
    setV({ s, r, x: (el.clientWidth - w * s) / 2, y: (el.clientHeight - h * s) / 2 });
  }, [v.r]);

  useEffect(() => { setState('loading'); setV((o) => ({ ...o, r: 0 })); }, [page.src]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => fit());
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);

  /** Zoom by k around a point of the box. */
  const zoomAt = (k: number, px?: number, py?: number) => setV((o) => {
    const el = box.current!;
    const cx = px ?? el.clientWidth / 2, cy = py ?? el.clientHeight / 2;
    const s = Math.min(12, Math.max(0.05, o.s * k));
    const f = s / o.s;
    return { ...o, s, x: cx - (cx - o.x) * f, y: cy - (cy - o.y) * f };
  });

  // wheel zoom must not scroll the page: a non-passive listener
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const local = (e: { clientX: number; clientY: number }) => { const r = box.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const onDown = (e: React.PointerEvent) => {
    box.current!.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, local(e));
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), s: v.s };
    }
  };
  const onMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const cur = local(e);
    pointers.current.set(e.pointerId, cur);
    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const target = pinch.current.s * (d / pinch.current.d);
      zoomAt(target / v.s, (a.x + b.x) / 2, (a.y + b.y) / 2);
    } else if (pointers.current.size === 1) {
      setV((o) => ({ ...o, x: o.x + cur.x - prev.x, y: o.y + cur.y - prev.y }));
    }
  };
  const onUp = (e: React.PointerEvent) => { pointers.current.delete(e.pointerId); if (pointers.current.size < 2) pinch.current = null; };

  const onKey = (e: React.KeyboardEvent) => {
    const step = 60;
    if (e.key === '+' || e.key === '=') zoomAt(1.25);
    else if (e.key === '-') zoomAt(0.8);
    else if (e.key === '0') fit();
    else if (e.key === 'r') fit((v.r + 90) % 360);
    else if (e.key === 'ArrowUp') setV((o) => ({ ...o, y: o.y + step }));
    else if (e.key === 'ArrowDown') setV((o) => ({ ...o, y: o.y - step }));
    else return;
    e.preventDefault();
  };

  return (
    <div className="page-view">
      <div className="pv-tools">
        <button className="icon-btn sm" onClick={() => zoomAt(0.8)} aria-label={t('Zoom out')} title={t('Zoom out')}><ZoomOut size={16} /></button>
        <button className="icon-btn sm" onClick={() => fit()} aria-label={t('Fit to screen')} title={t('Fit to screen')}><Maximize size={16} /></button>
        <button className="icon-btn sm" onClick={() => zoomAt(1.25)} aria-label={t('Zoom in')} title={t('Zoom in')}><ZoomIn size={16} /></button>
        <button className="icon-btn sm" onClick={() => fit((v.r + 90) % 360)} aria-label={t('Rotate')} title={t('Rotate')}><RotateCw size={16} /></button>
        {toolbar}
      </div>
      <div ref={box} className="pv-box" tabIndex={0} role="img" aria-label={alt} onKeyDown={onKey}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        onDoubleClick={(e) => { const p = local(e); zoomAt(2.2, p.x, p.y); }}>
        <Resolved key={page.src} src={page.src} alt="" draggable={false}
          className={state === 'ok' ? '' : 'loading'}
          onLoad={(e) => { const im = e.currentTarget; nat.current = { w: im.naturalWidth, h: im.naturalHeight }; setState('ok'); fit(0); }}
          onError={() => setState('error')} />
        {state === 'loading' && <span className="pv-msg"><Loader2 size={18} className="spin" /> {t('Loading the image…')}</span>}
        {state === 'error' && <span className="pv-msg">{t('The image could not be loaded.')}</span>}
      </div>
      <Transform box={box} v={v} />
    </div>
  );
}

/** Applies the view transform to the box's image (kept out of render for smooth dragging). */
function Transform({ box, v }: { box: React.RefObject<HTMLDivElement | null>; v: View }) {
  useLayoutEffect(() => {
    const img = box.current?.querySelector('img');
    if (!img) return;
    const w = img.naturalWidth * v.s, h = img.naturalHeight * v.s;
    img.style.width = `${w}px`;
    img.style.height = `${h}px`;
    img.style.transform = `translate(${v.x}px, ${v.y}px) rotate(${v.r}deg)`;
  });
  return null;
}

/** Full-screen viewer for a set of pages. */
export function DocViewer({ doc, start = 0, onClose, actions }: { doc: DocSet; start?: number; onClose: () => void; actions?: (page: number) => ReactNode }) {
  const t = useT();
  const ref = useRef<HTMLDialogElement>(null);
  const [i, setI] = useState(Math.min(start, Math.max(0, doc.pages.length - 1)));
  const [jump, setJump] = useState('');
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    d?.querySelector<HTMLElement>('.pv-box')?.focus(); // arrows turn pages, + / − zoom
  }, []);
  useEffect(() => { strip.current?.querySelector<HTMLElement>(`[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [i]);
  const n = doc.pages.length;
  const go = (k: number) => setI((x) => Math.min(n - 1, Math.max(0, k < 0 && x === 0 ? 0 : x + k)));
  const page = doc.pages[i];
  // rendered at the root: the viewer opens over other dialogs, and closing it must not close them
  return createPortal(
    <dialog ref={ref} className="dlg viewer" aria-label={doc.title}
      onCancel={(e) => { e.preventDefault(); e.stopPropagation(); onClose(); }}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).tagName === 'INPUT') return;
        if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); go(1); }
        if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(-1); }
      }}>
      <header className="viewer-head">
        <div className="viewer-title">
          <b>{doc.title}</b>
          {doc.provider && <small className="muted">{doc.provider}</small>}
        </div>
        {n > 1 && (
          <div className="viewer-nav">
            <button className="icon-btn sm" disabled={i === 0} onClick={() => go(-1)} aria-label={t('Previous page')}><ChevronLeft size={18} /></button>
            <form onSubmit={(e) => { e.preventDefault(); const k = parseInt(jump, 10); if (k >= 1 && k <= n) setI(k - 1); setJump(''); }}>
              <input className="input" inputMode="numeric" value={jump} placeholder={String(i + 1)} onChange={(e) => setJump(e.target.value.replace(/\D/g, ''))} aria-label={t('Go to page')} />
              <span className="muted"> / {n}</span>
            </form>
            <button className="icon-btn sm" disabled={i >= n - 1} onClick={() => go(1)} aria-label={t('Next page')}><ChevronRight size={18} /></button>
          </div>
        )}
        <div className="viewer-actions">
          {actions?.(i)}
          {doc.url && <a className="btn sm" href={doc.url} target="_blank" rel="noreferrer noopener">{t('Open at the source')} <ExternalLink size={13} /></a>}
          <button className="icon-btn" onClick={onClose} aria-label={t('Close')}><X size={18} /></button>
        </div>
      </header>
      <div className="viewer-main">
        {page ? <PageView page={page} alt={t('Page {page} of {count}', { page: i + 1, count: n })} /> : <p className="pv-msg">{t('No pages in this document.')}</p>}
        {doc.facts && doc.facts.length > 0 && (
          <aside className="viewer-facts">
            <dl>{doc.facts.map((f) => <div key={f.label}><dt>{t(f.label)}</dt><dd>{f.date ? formatDate(f.value) : f.value}</dd></div>)}</dl>
          </aside>
        )}
      </div>
      {n > 1 && (
        <div className="viewer-strip" ref={strip} role="listbox" aria-label={t('Pages')}>
          {doc.pages.map((p, k) => (
            <button key={k} data-i={k} role="option" aria-selected={k === i} className={k === i ? 'on' : ''} onClick={() => setI(k)} title={t('Page {page} of {count}', { page: k + 1, count: n })}>
              <LazyThumb src={p.thumb ?? p.src} />
              <span>{k + 1}</span>
            </button>
          ))}
        </div>
      )}
    </dialog>,
    document.body,
  );
}

/** Thumbnails load only when scrolled into view (registers have hundreds of pages). */
function LazyThumb({ src }: { src: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [show, setShow] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) { setShow(true); io.disconnect(); } }, { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return <span ref={ref} className="thumb">{show && <Resolved src={src} alt="" />}</span>;
}
