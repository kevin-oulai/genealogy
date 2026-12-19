import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Home, Maximize, Minus, Plus, LocateFixed, Heart, Baby, Users, ArrowUp } from 'lucide-react';
import { routeEdges, type LayoutResult, type NodeBox, type EdgePath } from '../layout/layout';
import { lineage } from '../layout/view';
import { fullName, initials, isLiving, lifespan, parentsOf, childrenOf } from '../model/people';
import type { Person, TreeData } from '../model/types';
import { useStore } from '../store/store';
import type { AddKind } from './AddPersonDialog';
import { t as tr, useT } from '../i18n';

interface View { x: number; y: number; k: number }
const MIN_K = 0.08, MAX_K = 2.5;
const clampK = (k: number) => Math.min(MAX_K, Math.max(MIN_K, k));
const reduceMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = (t: number) => 1 - Math.pow(1 - t, 3);

interface Props {
  tree: TreeData;
  layout: LayoutResult;
  issuesBy: Map<string, number>;
  /** Estimated birth years for people without a recorded birth date. */
  estBirth?: Map<string, number>;
  onAdd: (kind: AddKind, id: string) => void;
  onOpen: (id: string) => void;
}

export function TreeCanvas({ tree, layout, issuesBy, estBirth, onAdd, onOpen }: Props) {
  const t = useT();
  const selectedId = useStore((s) => s.selectedId);
  const highlight = useStore((s) => s.highlight);
  const centerRequest = useStore((s) => s.centerRequest);
  const panelOpen = useStore((s) => s.panelOpen);
  const viewMode = useStore((s) => s.viewMode);
  const select = useStore((s) => s.select);

  const rootRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const view = useRef<View>({ x: 0, y: 0, k: 1 });
  const [vs, setVs] = useState<View & { w: number; h: number }>({ x: 0, y: 0, k: 1, w: 1, h: 1 });
  const raf = useRef(0);
  const anim = useRef(0);

  // ---------- view application ----------
  const commit = useCallback(() => {
    const v = view.current;
    if (worldRef.current) worldRef.current.style.transform = `translate3d(${v.x}px,${v.y}px,0) scale(${v.k})`;
    if (!raf.current) raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      const el = rootRef.current;
      setVs({ ...view.current, w: el?.clientWidth ?? 1, h: el?.clientHeight ?? 1 });
    });
  }, []);

  const animateTo = useCallback((target: View, ms = 380) => {
    cancelAnimationFrame(anim.current);
    if (reduceMotion()) ms = 0;
    const from = { ...view.current };
    const t0 = performance.now();
    const step = (now: number) => {
      const t = ms ? Math.min(1, (now - t0) / ms) : 1;
      const e = ease(t);
      // zoom interpolated in log space for perceptual smoothness
      const k = Math.exp(Math.log(from.k) + (Math.log(target.k) - Math.log(from.k)) * e);
      view.current = { x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e, k };
      commit();
      if (t < 1) anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  }, [commit]);

  const size = () => ({ w: rootRef.current?.clientWidth ?? 800, h: rootRef.current?.clientHeight ?? 600 });

  const fit = useCallback((ids?: string[]) => {
    const { w, h } = size();
    const o = layout.opts;
    let { minX, minY, maxX, maxY } = layout.bounds;
    if (ids?.length) {
      minX = minY = Infinity; maxX = maxY = -Infinity;
      for (const id of ids) {
        const n = layout.nodes.get(id);
        if (!n) continue;
        minX = Math.min(minX, n.x - o.cardW / 2); maxX = Math.max(maxX, n.x + o.cardW / 2);
        minY = Math.min(minY, n.y); maxY = Math.max(maxY, n.y + o.cardH);
      }
      if (!isFinite(minX)) return;
    }
    const pad = 60;
    const k = clampK(Math.min((w - pad * 2) / Math.max(1, maxX - minX), (h - pad * 2) / Math.max(1, maxY - minY), 1.1));
    animateTo({ k, x: w / 2 - ((minX + maxX) / 2) * k, y: h / 2 - ((minY + maxY) / 2) * k });
  }, [layout, animateTo]);

  const centerOn = useCallback((id: string, opts: { keepZoom?: boolean } = {}) => {
    const n = layout.nodes.get(id);
    if (!n) return;
    const { w, h } = size();
    const k = opts.keepZoom ? view.current.k : Math.max(view.current.k, 0.75);
    animateTo({ k, x: w / 2 - n.x * k, y: h / 2 - (n.y + layout.opts.cardH / 2) * k });
  }, [layout, animateTo]);

  const zoomBy = useCallback((f: number, cx?: number, cy?: number, animate = true) => {
    const { w, h } = size();
    const px = cx ?? w / 2, py = cy ?? h / 2;
    const v = view.current;
    const k = clampK(v.k * f);
    const target = { k, x: px - ((px - v.x) / v.k) * k, y: py - ((py - v.y) / v.k) * k };
    if (animate) animateTo(target, 200); else { view.current = target; commit(); }
  }, [animateTo, commit]);

  // initial fit / centre
  const didInit = useRef(false);
  useLayoutEffect(() => {
    if (didInit.current || !layout.nodes.size) return;
    didInit.current = true;
    const { w, h } = size();
    const o = layout.opts;
    const { minX, minY, maxX, maxY } = layout.bounds;
    const k = clampK(Math.min((w - 120) / Math.max(1, maxX - minX), (h - 120) / Math.max(1, maxY - minY), 1));
    const kk = Math.max(k, 0.7);
    const home = (tree.homeId && layout.nodes.get(tree.homeId)) || null;
    if (k >= 0.45 || !home) view.current = { k, x: w / 2 - ((minX + maxX) / 2) * k, y: h / 2 - ((minY + maxY) / 2) * k };
    else view.current = { k: kk, x: w / 2 - home.x * kk, y: h / 2 - (home.y + o.cardH / 2) * kk };
    commit();
  }, [layout, tree.homeId, commit]);

  useEffect(() => {
    const ro = new ResizeObserver(() => commit());
    if (rootRef.current) ro.observe(rootRef.current);
    return () => ro.disconnect();
  }, [commit]);

  useEffect(() => {
    if (centerRequest) {
      // wait a frame so a just-changed layout is rendered
      requestAnimationFrame(() => centerOn(centerRequest.id));
    }
  }, [centerRequest]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the selected person visible when the details panel / bottom sheet opens.
  useEffect(() => {
    if (!panelOpen || !selectedId) return;
    const t = setTimeout(() => {
      const n = layout.nodes.get(selectedId);
      const root = rootRef.current;
      if (!n || !root) return;
      const cr = root.getBoundingClientRect();
      const pr = document.querySelector('.panel')?.getBoundingClientRect();
      let bottom = cr.height;
      if (pr && pr.top > cr.top && pr.left <= cr.left + 1) bottom = pr.top - cr.top; // bottom sheet
      const v = view.current;
      const sx = n.x * v.k + v.x, sy = n.y * v.k + v.y;
      const w = layout.opts.cardW * v.k, h = layout.opts.cardH * v.k;
      if (sx - w / 2 < 16 || sx + w / 2 > cr.width - 16 || sy < 16 || sy + h > bottom - 16) {
        animateTo({ k: v.k, x: cr.width / 2 - n.x * v.k, y: Math.max(40, bottom / 2) - (n.y + layout.opts.cardH / 2) * v.k });
      }
    }, 240);
    return () => clearTimeout(t);
  }, [panelOpen, selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  const prevMode = useRef(viewMode);
  useEffect(() => {
    if (prevMode.current !== viewMode) { prevMode.current = viewMode; setTimeout(() => fit(), 360); }
  }, [viewMode, fit]);

  useEffect(() => {
    if (highlight?.length) fit(highlight);
  }, [highlight]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- animated relayout with a stable camera ----------
  const [shown, setShown] = useState<{ nodes: Map<string, NodeBox>; edges: EdgePath[] }>({ nodes: layout.nodes, edges: layout.edges });
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const relayoutAnim = useRef(0);
  const selRef = useRef(selectedId);
  selRef.current = selectedId;
  useEffect(() => {
    const prev = shownRef.current.nodes;
    cancelAnimationFrame(relayoutAnim.current);
    // Keep the selected person fixed on screen across relayouts.
    const anchorId = selRef.current && prev.get(selRef.current) && layout.nodes.get(selRef.current) ? selRef.current : null;
    const dxA = anchorId ? layout.nodes.get(anchorId)!.x - prev.get(anchorId)!.x : 0;
    const dyA = anchorId ? layout.nodes.get(anchorId)!.y - prev.get(anchorId)!.y : 0;
    const big = layout.nodes.size > 700 || prev.size === 0 || reduceMotion();
    if (big) {
      setShown({ nodes: layout.nodes, edges: layout.edges });
      if (dxA || dyA) { view.current = { ...view.current, x: view.current.x - dxA * view.current.k, y: view.current.y - dyA * view.current.k }; commit(); }
      return;
    }
    const v0 = { ...view.current };
    const t0 = performance.now();
    const ms = 340;
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / ms);
      const e = ease(t);
      const nodes = new Map<string, NodeBox>();
      for (const [id, n] of layout.nodes) {
        const p = prev.get(id);
        nodes.set(id, p ? { ...n, x: p.x + (n.x - p.x) * e, y: p.y + (n.y - p.y) * e } : n);
      }
      if (dxA || dyA) { view.current = { k: v0.k, x: v0.x - dxA * e * v0.k, y: v0.y - dyA * e * v0.k }; commit(); }
      setShown({ nodes, edges: t < 1 ? routeEdges(layout.fams, nodes, layout.opts) : layout.edges });
      if (t < 1) relayoutAnim.current = requestAnimationFrame(step);
    };
    relayoutAnim.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(relayoutAnim.current);
  }, [layout]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- pointer interaction: pan, pinch, inertia ----------
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{
    mode: 'none' | 'pan' | 'pinch'; sx: number; sy: number; vx: number; vy: number; moved: boolean;
    lx: number; ly: number; lt: number; velX: number; velY: number;
    d0: number; mx: number; my: number; k0: number; x0: number; y0: number; onCard: boolean;
  }>({ mode: 'none', sx: 0, sy: 0, vx: 0, vy: 0, moved: false, lx: 0, ly: 0, lt: 0, velX: 0, velY: 0, d0: 1, mx: 0, my: 0, k0: 1, x0: 0, y0: 0, onCard: false });
  const suppressClick = useRef(false);
  const [dragging, setDragging] = useState(false);

  const local = (e: { clientX: number; clientY: number }) => {
    const r = rootRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const startPinch = () => {
    const [a, b] = [...ptrs.current.values()];
    const g = gesture.current;
    g.mode = 'pinch'; g.moved = true;
    g.d0 = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    g.mx = (a.x + b.x) / 2; g.my = (a.y + b.y) / 2;
    g.k0 = view.current.k; g.x0 = view.current.x; g.y0 = view.current.y;
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement).closest('.qa, .zoom-ctrls, .view-switch, .minimap')) return;
    cancelAnimationFrame(anim.current);
    const p = local(e);
    ptrs.current.set(e.pointerId, p);
    const g = gesture.current;
    if (ptrs.current.size === 2) { startPinch(); rootRef.current?.setPointerCapture(e.pointerId); return; }
    if (ptrs.current.size > 2) return;
    Object.assign(g, { mode: 'pan', sx: p.x, sy: p.y, vx: view.current.x, vy: view.current.y, moved: false, lx: p.x, ly: p.y, lt: performance.now(), velX: 0, velY: 0, onCard: !!(e.target as HTMLElement).closest('.card') });
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!ptrs.current.has(e.pointerId)) return;
    const p = local(e);
    ptrs.current.set(e.pointerId, p);
    const g = gesture.current;
    if (g.mode === 'pinch' && ptrs.current.size >= 2) {
      const [a, b] = [...ptrs.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const k = clampK(g.k0 * (d / g.d0));
      const wx = (g.mx - g.x0) / g.k0, wy = (g.my - g.y0) / g.k0;
      view.current = { k, x: mx - wx * k, y: my - wy * k };
      commit();
      return;
    }
    if (g.mode !== 'pan') return;
    const dx = p.x - g.sx, dy = p.y - g.sy;
    if (!g.moved && Math.hypot(dx, dy) > (e.pointerType === 'touch' ? 8 : 4)) {
      g.moved = true;
      setDragging(true);
      rootRef.current?.setPointerCapture(e.pointerId);
    }
    if (!g.moved) return;
    const now = performance.now();
    const dt = Math.max(1, now - g.lt);
    g.velX = 0.8 * ((p.x - g.lx) / dt) + 0.2 * g.velX;
    g.velY = 0.8 * ((p.y - g.ly) / dt) + 0.2 * g.velY;
    g.lx = p.x; g.ly = p.y; g.lt = now;
    view.current = { ...view.current, x: g.vx + dx, y: g.vy + dy };
    commit();
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (!ptrs.current.has(e.pointerId)) return;
    ptrs.current.delete(e.pointerId);
    const g = gesture.current;
    if (g.moved) suppressClick.current = true;
    if (g.mode === 'pinch') {
      if (ptrs.current.size === 1) {
        const [p] = [...ptrs.current.values()];
        Object.assign(g, { mode: 'pan', sx: p.x, sy: p.y, vx: view.current.x, vy: view.current.y, moved: true, lx: p.x, ly: p.y, lt: performance.now(), velX: 0, velY: 0 });
      } else if (ptrs.current.size === 0) g.mode = 'none';
      return;
    }
    if (ptrs.current.size) return;
    setDragging(false);
    if (g.mode === 'pan' && g.moved && performance.now() - g.lt < 80 && !reduceMotion()) {
      // inertia
      let vx = g.velX * 16, vy = g.velY * 16;
      const step = () => {
        vx *= 0.92; vy *= 0.92;
        if (Math.hypot(vx, vy) < 0.4) return;
        view.current = { ...view.current, x: view.current.x + vx, y: view.current.y + vy };
        commit();
        anim.current = requestAnimationFrame(step);
      };
      anim.current = requestAnimationFrame(step);
    }
    g.mode = 'none';
  };
  const onClickCapture = (e: React.MouseEvent) => {
    if (suppressClick.current) { e.stopPropagation(); e.preventDefault(); suppressClick.current = false; }
  };

  // wheel: mouse wheel zooms, trackpad two-finger scroll pans, pinch (ctrlKey) zooms
  useEffect(() => {
    const el = rootRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      cancelAnimationFrame(anim.current);
      const p = local(e);
      const isMouseWheel = e.deltaMode === 1 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 40 && Number.isInteger(e.deltaY));
      if (e.ctrlKey || e.metaKey || (isMouseWheel && !e.shiftKey)) {
        const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
        zoomBy(Math.exp(-dy * (e.ctrlKey && !isMouseWheel ? 0.01 : 0.0022)), p.x, p.y, false);
      } else {
        view.current = { ...view.current, x: view.current.x - (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX), y: view.current.y - (e.shiftKey && !e.deltaX ? 0 : e.deltaY) };
        commit();
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomBy, commit]);

  // ---------- keyboard: spatial navigation ----------
  const navigate = useCallback((dir: 'left' | 'right' | 'up' | 'down') => {
    const nodes = layout.nodes;
    const curId = selectedId && nodes.has(selectedId) ? selectedId : tree.homeId && nodes.has(tree.homeId) ? tree.homeId : nodes.keys().next().value;
    if (!curId) return;
    const cur = nodes.get(curId)!;
    if (!selectedId || !nodes.has(selectedId)) { select(curId); return; }
    let best: NodeBox | undefined;
    let bestScore = Infinity;
    const consider = (n: NodeBox, score: number) => { if (score < bestScore) { bestScore = score; best = n; } };
    if (dir === 'left' || dir === 'right') {
      for (const n of nodes.values()) {
        if (n.y !== cur.y || n.id === cur.id) continue;
        const dx = n.x - cur.x;
        if ((dir === 'left' && dx < 0) || (dir === 'right' && dx > 0)) consider(n, Math.abs(dx));
      }
    } else {
      const rel = dir === 'up' ? parentsOf(tree, curId) : childrenOf(tree, curId);
      for (const id of rel) { const n = nodes.get(id); if (n) consider(n, Math.abs(n.x - cur.x)); }
      if (!best) for (const n of nodes.values()) {
        const dy = n.y - cur.y;
        if ((dir === 'up' && dy < 0) || (dir === 'down' && dy > 0)) consider(n, Math.abs(dy) * 4 + Math.abs(n.x - cur.x));
      }
    }
    if (best) {
      select(best.id);
      // keep in view
      const { w, h } = size();
      const v = view.current;
      const sx = best.x * v.k + v.x, sy = best.y * v.k + v.y;
      if (sx < 80 || sx > w - 80 || sy < 60 || sy > h - 100) centerOn(best.id, { keepZoom: true });
    }
  }, [layout, selectedId, tree, select, centerOn]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, select')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const map: Record<string, () => void> = {
      ArrowLeft: () => navigate('left'), ArrowRight: () => navigate('right'), ArrowUp: () => navigate('up'), ArrowDown: () => navigate('down'),
      '+': () => zoomBy(1.25), '=': () => zoomBy(1.25), '-': () => zoomBy(0.8), f: () => fit(), h: () => tree.homeId && (select(tree.homeId), centerOn(tree.homeId)),
      Enter: () => selectedId && onOpen(selectedId),
      p: () => selectedId && onAdd('parents', selectedId), c: () => selectedId && onAdd('child', selectedId),
      s: () => selectedId && onAdd('sibling', selectedId), m: () => selectedId && onAdd('partner', selectedId),
    };
    const fn = map[e.key];
    if (fn) { e.preventDefault(); fn(); }
  };

  // Focus follows selection (roving tabindex).
  useEffect(() => {
    if (!selectedId) return;
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(selectedId)}"]`);
    if (el && rootRef.current?.contains(document.activeElement)) el.focus({ preventScroll: true });
  }, [selectedId, shown]);

  // ---------- derived render data ----------
  const o = layout.opts;
  const hiSet = useMemo(() => {
    if (highlight?.length) return new Set(highlight);
    return null;
  }, [highlight]);
  const lineageSet = useMemo(() => (selectedId && !hiSet ? lineage(tree, selectedId) : null), [tree, selectedId, hiSet]);
  const edgeHi = (e: EdgePath) => {
    if (hiSet) {
      if (e.kind === 'partner') return hiSet.has(e.ends[0]) && hiSet.has(e.ends[1]!);
      const fam = tree.families[e.famId];
      return !!e.childId && hiSet.has(e.childId) && !!fam?.partners.some((p) => hiSet.has(p));
    }
    if (!lineageSet || !selectedId) return false;
    if (e.kind === 'partner') return e.ends.includes(selectedId);
    const fam = tree.families[e.famId];
    return !!e.childId && lineageSet.has(e.childId) && !!fam?.partners.some((p) => lineageSet.has(p)) && (lineageSet.has(selectedId));
  };

  const margin = 260;
  const vx0 = (-vs.x) / vs.k - margin, vy0 = (-vs.y) / vs.k - margin;
  const vx1 = (vs.w - vs.x) / vs.k + margin, vy1 = (vs.h - vs.y) / vs.k + margin;
  const visibleNodes: NodeBox[] = [];
  for (const n of shown.nodes.values()) {
    if (n.x + o.cardW / 2 < vx0 || n.x - o.cardW / 2 > vx1 || n.y + o.cardH < vy0 || n.y > vy1) continue;
    visibleNodes.push(n);
  }
  const lod = vs.k < 0.42 ? 'lod-low' : '';
  const sel = selectedId ? shown.nodes.get(selectedId) : undefined;
  const tabTarget = selectedId && shown.nodes.has(selectedId) ? selectedId : tree.homeId;
  const qaScale = 1 / Math.max(0.55, Math.min(1.3, vs.k));

  return (
    <div
      ref={rootRef}
      className={`canvas ${dragging ? 'dragging' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClickCapture={onClickCapture}
      onClick={(e) => { if (!(e.target as HTMLElement).closest('.card, .qa, button')) select(null, { panel: panelOpen ? false : undefined }); }}
      onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest('.card, button')) { const p = local(e); zoomBy(1.6, p.x, p.y); } }}
      onKeyDown={onKeyDown}
      role="application"
      aria-roledescription="family tree"
      aria-label={t('Family tree. Use arrow keys to move between relatives, Enter to open details, P, C, S, M to add parent, child, sibling or partner.')}
    >
      <div ref={worldRef} className={`world ${lod} ${hiSet ? 'dim' : ''}`}>
        <svg className="edges" aria-hidden="true">
          {shown.edges.map((e) => (
            <path key={e.key} d={e.d} className={`${e.kind} ${e.dashed ? 'dashed' : ''} ${edgeHi(e) ? 'hi' : ''}`} />
          ))}
        </svg>
        {visibleNodes.map((n) => {
          const p = tree.persons[n.id];
          if (!p) return null;
          return (
            <Card
              key={n.id}
              p={p}
              x={n.x - o.cardW / 2}
              y={n.y}
              selected={n.id === selectedId}
              hi={!!hiSet?.has(n.id)}
              home={n.id === tree.homeId}
              issues={issuesBy.get(n.id) ?? 0}
              est={p.birth?.date ? undefined : estBirth?.get(n.id)}
              locale={t.locale}
              tabbable={n.id === tabTarget}
              onSelect={select}
              onOpen={onOpen}
            />
          );
        })}
        {sel && !hiSet && (
          <QuickAdd n={sel} o={o} scale={qaScale} onAdd={(k) => onAdd(k, sel.id)} hasTwoParents={parentsOf(tree, sel.id).length >= 2} />
        )}
      </div>
      {!layout.nodes.size && <div className="empty-hint">{t('No people to show.')}</div>}
      <Minimap layout={layout} vs={vs} selectedId={selectedId} onJump={(wx, wy) => { const { w, h } = size(); animateTo({ k: view.current.k, x: w / 2 - wx * view.current.k, y: h / 2 - wy * view.current.k }, 250); }} />
      <div className="zoom-ctrls" role="toolbar" aria-label={t('Zoom')}>
        <button className="icon-btn" onClick={() => zoomBy(1.25)} aria-label={t('Zoom in')} title={`${t('Zoom in')} (+)`}><Plus size={18} /></button>
        <button className="icon-btn" onClick={() => zoomBy(0.8)} aria-label={t('Zoom out')} title={`${t('Zoom out')} (−)`}><Minus size={18} /></button>
        <button className="icon-btn" data-fit onClick={() => fit()} aria-label={t('Fit tree to screen')} title={`${t('Fit tree to screen')} (F)`}><Maximize size={17} /></button>
        <button className="icon-btn" onClick={() => tree.homeId && (select(tree.homeId), centerOn(tree.homeId))} aria-label={t('Go to home person')} title={`${t('Go to home person')} (H)`}><Home size={17} /></button>
        {selectedId && <button className="icon-btn" onClick={() => centerOn(selectedId)} aria-label={t('Center on selected person')} title={t('Center on selected person')}><LocateFixed size={17} /></button>}
      </div>
    </div>
  );
}

const Card = memo(function Card({ p, x, y, selected, hi, home, issues, est, tabbable, onSelect, onOpen }: {
  p: Person; x: number; y: number; selected: boolean; hi: boolean; home: boolean; issues: number; est?: number; locale: string; tabbable: boolean;
  onSelect: (id: string) => void; onOpen: (id: string) => void;
}) {
  const name = fullName(p);
  const span = lifespan(p);
  const place = p.birth?.place?.split(',')[0];
  const living = isLiving(p);
  const estText = est !== undefined ? `~${Math.round(est)}` : '';
  const label = [name, span.replace('–', ' – '), estText && tr('born about {year} (estimated)', { year: Math.round(est!) }), home && tr('home person'), issues && tr('{count} data issues', { count: issues })].filter(Boolean).join(', ');
  return (
    <button
      className={`card sex-${p.sex} ${selected ? 'selected' : ''} ${hi ? 'hi' : ''} ${living ? '' : 'deceased'}`}
      style={{ transform: `translate(${x}px, ${y}px)` }}
      data-id={p.id}
      tabIndex={tabbable ? 0 : -1}
      aria-label={label}
      aria-pressed={selected}
      onClick={() => (selected ? onOpen(p.id) : onSelect(p.id))}
      onDoubleClick={() => onOpen(p.id)}
      onFocus={(e) => { if (!selected && e.currentTarget.matches(':focus-visible')) onSelect(p.id); }}
    >
      <span className="avatar" aria-hidden="true">{p.photo ? <img src={p.photo} alt="" draggable={false} /> : initials(p)}</span>
      <span className="info">
        <span className={`nm ${p.given || p.surname ? '' : 'unnamed'}`}>{name}</span>
        {(span || estText) && <span className="sub">{span}{estText && <i className="est" title={tr('Estimated from relatives')}>{span ? ' · ' : ''}{estText}</i>}</span>}
        {place && <span className="sub">{place}</span>}
      </span>
      {home && <Home className="home-mark" size={13} aria-hidden="true" />}
      {issues > 0 && <span className="issue-mark" aria-hidden="true">⚠</span>}
    </button>
  );
});

function QuickAdd({ n, o, scale, onAdd, hasTwoParents }: { n: NodeBox; o: LayoutResult['opts']; scale: number; onAdd: (k: AddKind) => void; hasTwoParents: boolean }) {
  const gap = 22;
  const t = useT();
  const items: { k: AddKind; x: number; y: number; label: string; icon: React.ReactNode; key: string }[] = [
    ...(hasTwoParents ? [] : [{ k: 'parents' as AddKind, x: n.x, y: n.y - gap, label: t('Add parent'), icon: <ArrowUp size={16} />, key: 'P' }]),
    { k: 'partner', x: n.x + o.cardW / 2 + gap, y: n.y + o.cardH / 2, label: t('Add partner'), icon: <Heart size={15} />, key: 'M' },
    { k: 'child', x: n.x, y: n.y + o.cardH + gap, label: t('Add child'), icon: <Baby size={16} />, key: 'C' },
    { k: 'sibling', x: n.x - o.cardW / 2 - gap, y: n.y + o.cardH / 2, label: t('Add sibling'), icon: <Users size={15} />, key: 'S' },
  ];
  return (
    <>
      {items.map((it) => (
        <button
          key={it.k}
          className="qa"
          style={{ transform: `translate(${it.x}px, ${it.y}px) scale(${scale})` }}
          onClick={(e) => { e.stopPropagation(); onAdd(it.k); }}
          aria-label={`${it.label} (${it.key})`}
          title={`${it.label} (${it.key})`}
        >
          {it.icon}
        </button>
      ))}
    </>
  );
}

function Minimap({ layout, vs, selectedId, onJump }: { layout: LayoutResult; vs: View & { w: number; h: number }; selectedId: string | null; onJump: (x: number, y: number) => void }) {
  const { minX, minY, maxX, maxY } = layout.bounds;
  const W = 180, H = 120, pad = 8;
  const bw = Math.max(1, maxX - minX), bh = Math.max(1, maxY - minY);
  const s = Math.min((W - pad * 2) / bw, (H - pad * 2) / bh);
  if (layout.nodes.size < 12) return null;
  const ox = (W - bw * s) / 2 - minX * s, oy = (H - bh * s) / 2 - minY * s;
  const vx = (-vs.x / vs.k) * s + ox, vy = (-vs.y / vs.k) * s + oy, vw = (vs.w / vs.k) * s, vh = (vs.h / vs.k) * s;
  const o = layout.opts;
  const jump = (e: React.PointerEvent) => {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    onJump((e.clientX - r.left - ox) / s, (e.clientY - r.top - oy) / s);
  };
  return (
    <svg className="minimap" viewBox={`0 0 ${W} ${H}`} onPointerDown={jump} onPointerMove={(e) => e.buttons && jump(e)} aria-label={tr('Minimap')} role="img">
      {[...layout.nodes.values()].map((n) => (
        <rect key={n.id} className={`n ${n.id === selectedId ? 'sel' : ''}`} x={(n.x - o.cardW / 2) * s + ox} y={n.y * s + oy} width={Math.max(1.5, o.cardW * s)} height={Math.max(1.5, o.cardH * s)} rx={1} />
      ))}
      <rect className="vp" x={vx} y={vy} width={vw} height={vh} rx={3} />
    </svg>
  );
}
