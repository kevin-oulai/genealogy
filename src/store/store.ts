import { create } from 'zustand';
import { produce } from 'immer';
import type { TreeData, TreeMeta } from '../model/types';
import { emptyTree, uid } from '../model/types';
import { idbRepository, memoryRepository, type TreeRepository } from './db';
import { t } from '../i18n';

export type ViewMode = 'all' | 'focus';
export type Theme = 'system' | 'light' | 'dark';

export interface Toast { id: number; text: string; undoable?: boolean; tone?: 'info' | 'error' }

interface State {
  ready: boolean;
  trees: TreeMeta[];
  treeId: string | null;
  treeName: string;
  tree: TreeData;
  past: { tree: TreeData; label: string }[];
  future: { tree: TreeData; label: string }[];
  lastKey: string | null;
  lastAt: number;
  selectedId: string | null;
  viewMode: ViewMode;
  depth: number;
  panelOpen: boolean;
  highlight: string[] | null;
  toasts: Toast[];
  theme: Theme;
  saveState: 'saved' | 'saving' | 'error';
  /** Bumped to ask the canvas to centre on a person. */
  centerRequest: { id: string; n: number } | null;
}

interface Actions {
  init(): Promise<void>;
  apply(label: string, recipe: (t: TreeData) => void, opts?: { coalesce?: string; select?: (t: TreeData) => string | undefined; silent?: boolean }): boolean;
  undo(): void;
  redo(): void;
  select(id: string | null, opts?: { center?: boolean; panel?: boolean }): void;
  setPanel(open: boolean): void;
  setView(mode: ViewMode, depth?: number): void;
  setHighlight(ids: string[] | null): void;
  toast(text: string, opts?: Partial<Toast>): void;
  dismiss(id: number): void;
  setTheme(t: Theme): void;
  openTree(id: string): Promise<void>;
  newTree(name: string, data?: TreeData): Promise<void>;
  renameTree(name: string): void;
  deleteTree(id: string): Promise<void>;
  center(id: string): void;
}

let repo: TreeRepository = idbRepository;
let toastSeq = 0;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('roots-sync') : null;
const LS_LAST = 'roots:lastTree';
const LS_THEME = 'roots:theme';

export const useStore = create<State & Actions>((set, get) => {
  const scheduleSave = () => {
    clearTimeout(saveTimer);
    set({ saveState: 'saving' });
    saveTimer = setTimeout(async () => {
      const { treeId, treeName, tree, trees } = get();
      if (!treeId) return;
      const meta: TreeMeta = { id: treeId, name: treeName, updatedAt: Date.now(), count: Object.keys(tree.persons).length };
      try {
        await repo.save(meta, tree);
        set({ saveState: 'saved', trees: [meta, ...trees.filter((m) => m.id !== treeId)] });
        channel?.postMessage({ type: 'saved', id: treeId });
      } catch (e) {
        console.error(e);
        set({ saveState: 'error' });
      }
    }, 350);
  };

  return {
    ready: false,
    trees: [],
    treeId: null,
    treeName: '',
    tree: emptyTree(),
    past: [],
    future: [],
    lastKey: null,
    lastAt: 0,
    selectedId: null,
    viewMode: 'all',
    depth: 3,
    panelOpen: false,
    highlight: null,
    toasts: [],
    theme: (localStorage.getItem(LS_THEME) as Theme) || 'system',
    saveState: 'saved',
    centerRequest: null,

    async init() {
      try { await repo.list(); } catch { repo = memoryRepository(); }
      navigator.storage?.persist?.().catch(() => {});
      const trees = await repo.list();
      set({ trees });
      const last = localStorage.getItem(LS_LAST);
      const target = trees.find((m) => m.id === last) ?? trees[0];
      if (target) await get().openTree(target.id);
      set({ ready: true });
      channel?.addEventListener('message', async (ev) => {
        const { treeId } = get();
        if (ev.data?.type === 'saved') {
          set({ trees: await repo.list() });
          if (ev.data.id === treeId) {
            const data = await repo.load(treeId!);
            if (data) set({ tree: data });
          }
        }
      });
    },

    apply(label, recipe, opts = {}) {
      const { tree, past, lastKey, lastAt } = get();
      let selectId: string | undefined;
      let next: TreeData;
      try {
        next = produce(tree, (d) => { recipe(d); selectId = opts.select?.(d); });
      } catch (e) {
        get().toast(t((e as Error).message), { tone: 'error' });
        return false;
      }
      if (next === tree) return true;
      const now = Date.now();
      const coalesce = opts.coalesce && opts.coalesce === lastKey && now - lastAt < 1500;
      set({
        tree: next,
        past: coalesce ? past : [...past.slice(-149), { tree, label }],
        future: [],
        lastKey: opts.coalesce ?? null,
        lastAt: now,
        ...(selectId ? { selectedId: selectId } : {}),
      });
      if (!opts.silent && !opts.coalesce) get().toast(label, { undoable: true });
      scheduleSave();
      return true;
    },

    undo() {
      const { past, tree, future, selectedId } = get();
      const prev = past[past.length - 1];
      if (!prev) return;
      set({
        tree: prev.tree, past: past.slice(0, -1), future: [...future, { tree, label: prev.label }], lastKey: null,
        selectedId: selectedId && prev.tree.persons[selectedId] ? selectedId : null,
      });
      get().toast(t('Undid: {label}', { label: prev.label }));
      scheduleSave();
    },
    redo() {
      const { past, tree, future } = get();
      const nxt = future[future.length - 1];
      if (!nxt) return;
      set({ tree: nxt.tree, future: future.slice(0, -1), past: [...past, { tree, label: nxt.label }], lastKey: null });
      get().toast(t('Redid: {label}', { label: nxt.label }));
      scheduleSave();
    },

    select(id, opts = {}) {
      set({ selectedId: id, ...(opts.panel !== undefined ? { panelOpen: opts.panel && !!id } : {}), ...(id ? {} : { highlight: null }) });
      if (id && opts.center) get().center(id);
    },
    center(id) { set({ centerRequest: { id, n: (get().centerRequest?.n ?? 0) + 1 } }); },
    setPanel(open) { set({ panelOpen: open }); },
    setView(mode, depth) { set({ viewMode: mode, ...(depth ? { depth } : {}) }); },
    setHighlight(ids) { set({ highlight: ids }); },
    toast(text, opts = {}) {
      const id = ++toastSeq;
      set({ toasts: [{ id, text, ...opts }] });
      setTimeout(() => get().dismiss(id), opts.tone === 'error' ? 6000 : 4000);
    },
    dismiss(id) { set({ toasts: get().toasts.filter((t) => t.id !== id) }); },
    setTheme(theme) { localStorage.setItem(LS_THEME, theme); set({ theme }); },

    async openTree(id) {
      const data = await repo.load(id);
      const meta = get().trees.find((m) => m.id === id);
      if (!data || !meta) return;
      localStorage.setItem(LS_LAST, id);
      set({ treeId: id, treeName: meta.name, tree: data, past: [], future: [], selectedId: null, panelOpen: false, highlight: null, viewMode: 'all' });
    },
    async newTree(name, data) {
      const id = uid('T');
      const tree = data ?? emptyTree();
      const meta: TreeMeta = { id, name, updatedAt: Date.now(), count: Object.keys(tree.persons).length };
      await repo.save(meta, tree);
      set({ trees: [meta, ...get().trees] });
      await get().openTree(id);
    },
    renameTree(name) { set({ treeName: name }); scheduleSave(); },
    async deleteTree(id) {
      await repo.remove(id);
      const trees = get().trees.filter((m) => m.id !== id);
      set({ trees });
      if (get().treeId === id) {
        if (trees[0]) await get().openTree(trees[0].id);
        else set({ treeId: null, tree: emptyTree(), treeName: '', selectedId: null, past: [], future: [] });
      }
    },
  };
});
