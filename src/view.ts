import { ItemView, setIcon } from 'obsidian';
import type { WorkspaceLeaf } from 'obsidian';
import type LinkTreePlugin from './main.ts';
import { findRoute, makeGraph, ordered, rankNote, tagKey } from './graph.ts';
import type { Graph, Note } from './graph.ts';
import { childOrder, ORPHAN_ORDER, ROOT_ORDER } from './preferences.ts';
import { matches, parseQuery } from './search.ts';

export const TREE_VIEW = 'linktree-folder-tree';
const DRAG_TYPE = 'application/x-linktree-folder-note';

export interface TreeLocation {
  path: string;
  parent: string | null;
  orderKey: string;
}

interface Occurrence extends TreeLocation {
  trail: string[];
}

const trailKey = (trail: readonly string[]) => JSON.stringify(trail);
const pageSize = 24;

type DropAction = 'add' | 'before' | 'after';
const dropClasses = ['is-linktree-parent-target', 'is-linktree-drop-before', 'is-linktree-drop-after'];

export class LinkTreeView extends ItemView {
  private input?: HTMLInputElement;
  private result?: HTMLElement;
  private body?: HTMLElement;
  private expansion = new Map<string, boolean>();
  private searchExpansion = new Map<string, boolean>();
  private rows = new Map<string, HTMLElement>();
  private orphanOpen = false;
  private collapseByDefault = false;
  private selectedQuery = '';
  private searchGraph?: Graph;
  private searchId = 0;
  private searchTimer?: number;
  private lastParent: string | null = null;
  private lastPath = '';
  private lastTarget?: HTMLElement;

  constructor(leaf: WorkspaceLeaf, private readonly plugin: LinkTreePlugin) { super(leaf); }

  getViewType(): string { return TREE_VIEW; }
  getDisplayText(): string { return this.plugin.manifest.name; }
  getIcon(): string { return 'folder-tree'; }

  async onOpen(): Promise<void> {
    const panel = this.contentEl;
    panel.empty();
    panel.addClass('linktree-panel');
    const bar = panel.createDiv({ cls: 'linktree-toolbar' });
    this.input = bar.createEl('input', { type: 'search', placeholder: '搜索双链树… / Search tree…' });
    this.input.setAttribute('aria-label', '搜索双链树 / Search tree');
    const plus = bar.createEl('button', { cls: 'linktree-tool', attr: { type: 'button', 'aria-label': '新建顶层笔记 / New top-level note' } });
    setIcon(plus, 'plus');
    plus.title = '新建顶层笔记 / New top-level note';
    this.registerDomEvent(plus, 'click', () => this.plugin.askToCreate(null));
    this.registerDomEvent(this.input, 'input', () => this.updateQuery(this.input?.value ?? ''));
    this.registerDomEvent(this.input, 'keydown', event => {
      if (event.key === 'Escape' && this.input?.value) {
        this.input.value = '';
        this.updateQuery('');
      }
    });
    this.result = panel.createDiv({ cls: 'linktree-status', attr: { 'aria-live': 'polite' } });
    this.body = panel.createDiv({ cls: 'linktree-scroll', attr: { role: 'navigation', 'aria-label': '双链树笔记列表 / Note tree' } });
    this.refresh();
  }

  async onClose(): Promise<void> {
    this.searchId++;
    window.clearTimeout(this.searchTimer);
    this.clearTarget();
    this.rows.clear();
    this.body = undefined;
    this.input = undefined;
    this.result = undefined;
    this.contentEl.empty();
  }

  refresh(): void {
    if (!this.body) return;
    if (this.selectedQuery) this.scheduleSearch();
    else this.render();
  }

  private updateQuery(value: string): void {
    this.selectedQuery = value.trim();
    this.searchId++;
    this.searchExpansion.clear();
    window.clearTimeout(this.searchTimer);
    if (this.selectedQuery) {
      this.scheduleSearch();
    } else {
      this.searchGraph = undefined;
      if (this.result) this.result.textContent = '';
      this.render();
    }
  }

  private scheduleSearch(): void {
    window.clearTimeout(this.searchTimer);
    const revision = ++this.searchId;
    if (this.result) this.result.textContent = '正在搜索… / Searching…';
    this.searchTimer = window.setTimeout(() => {
      void this.runSearch(revision).catch(() => {
        if (revision === this.searchId && this.result) this.result.textContent = '搜索未完成，请重试。 / Search could not complete. Try again.';
      });
    }, 120);
  }

  private async runSearch(revision: number): Promise<void> {
    if (this.searchId !== revision || !this.selectedQuery || !this.result) return;
    const query = parseQuery(this.selectedQuery);
    const candidates = [...this.plugin.visible.notes.values()];
    let found: Note[];
    if (query.usesContent) {
      found = [];
      for (let i = 0; i < candidates.length; i += pageSize) {
        const batch = await Promise.all(candidates.slice(i, i + pageSize).map(async note => {
          const file = this.plugin.catalog.file(note.path);
          if (!file) return null;
          const content = await this.app.vault.cachedRead(file).catch(() => '');
          return matches(note, query, content) ? note : null;
        }));
        if (this.searchId !== revision) return;
        for (const note of batch) if (note) found.push(note);
      }
    } else {
      found = candidates.filter(note => matches(note, query));
    }
    if (this.searchId !== revision || !this.result) return;
    this.searchGraph = makeGraph(found);
    this.result.textContent = found.length ? `找到 ${found.length} 篇笔记 / Matches: ${found.length}` : '未找到匹配笔记 / No matching notes';
    this.render();
  }

  activeFileChanged(path: string): void {
    for (const row of this.rows.values()) row.classList.toggle('is-linktree-current', row.dataset.path === path);
    if (path && this.plugin.preferences.autoReveal && !this.selectedQuery) this.reveal(path);
  }

  recentParent(path: string): string | null {
    return path === this.lastPath ? this.lastParent : null;
  }

  reveal(path: string, cycle = false): boolean {
    if (this.selectedQuery || this.searchGraph) this.updateQuery('');
    if (this.input) this.input.value = '';
    const graph = this.plugin.visible;
    const prefs = this.plugin.preferences;
    const validParents = graph.parents.get(path) ?? [];
    const currentIdx = path === this.lastPath && this.lastParent ? validParents.indexOf(this.lastParent) : -1;
    const preferred = cycle && validParents.length ? validParents[(currentIdx + 1) % validParents.length] : this.recentParent(path);
    const trail = findRoute(graph, path, preferred, !prefs.hideOrphans);
    if (!trail) return false;

    if (prefs.autoCollapse) {
      this.expansion.clear();
      this.collapseByDefault = true;
    }
    for (let i = 1; i < trail.length; i++) this.expansion.set(trailKey(trail.slice(0, i)), true);
    if (graph.orphans.includes(path)) this.orphanOpen = true;
    this.lastPath = path;
    this.lastParent = trail.length > 1 ? trail[trail.length - 2] : null;
    this.render();
    this.rows.get(trailKey(trail))?.scrollIntoView({ block: 'nearest' });
    return true;
  }

  private render(): void {
    const body = this.body;
    if (!body) return;
    const graph = this.searchGraph ?? this.plugin.visible;
    const prefs = this.plugin.preferences;
    const search = !!this.selectedQuery;
    if (search && !this.searchGraph) return;
    const activeElement = body.ownerDocument.activeElement;
    const focused = body.contains(activeElement) ? activeElement?.closest<HTMLElement>('.linktree-row') : null;
    const focusKey = focused?.dataset.key;
    const focusCaret = activeElement?.classList.contains('linktree-caret');
    const scroll = body.scrollTop;
    this.rows.clear();
    this.clearTarget();
    body.empty();

    const roots = ordered(search ? [...graph.roots, ...graph.orphans] : graph.roots, ROOT_ORDER, graph, prefs);
    this.appendRows(body, roots, null, ROOT_ORDER, [], graph, search);
    if (!search && !prefs.hideOrphans && graph.orphans.length) {
      const group = body.createEl('button', {
        cls: 'linktree-orphans', attr: { type: 'button', 'aria-expanded': String(this.orphanOpen) },
      });
      const caret = group.createSpan({ cls: 'linktree-orphans-arrow' });
      setIcon(caret, this.orphanOpen ? 'chevron-down' : 'chevron-right');
      group.createSpan({ text: '孤立笔记 / Isolated notes' });
      group.createSpan({ cls: 'linktree-count', text: String(graph.orphans.length) });
      group.addEventListener('click', () => { this.orphanOpen = !this.orphanOpen; this.render(); });
      if (this.orphanOpen) this.appendRows(body.createDiv({ cls: 'linktree-subtree' }),
        ordered(graph.orphans, ORPHAN_ORDER, graph, prefs), null, ORPHAN_ORDER, [], graph, search);
    }
    if (!search && !roots.length && (prefs.hideOrphans || !graph.orphans.length)) {
      body.createDiv({
        cls: 'linktree-empty',
        text: `暂无层级。可以给笔记添加「${prefs.parentField}」链接。 / Add links to “${prefs.parentField}” to start the tree.`,
      });
    }
    body.scrollTop = scroll;
    if (focusKey) {
      this.rows.get(focusKey)?.querySelector<HTMLElement>(focusCaret ? '.linktree-caret' : '.linktree-label')?.focus({ preventScroll: true });
    }
  }

  private appendRows(
    container: HTMLElement, ids: readonly string[], parent: string | null, orderKey: string, path: string[],
    graph: Graph, search: boolean,
  ): void {
    // Always stop a repeated path, including when a loop already exists in Markdown metadata.
    const pending: { outlet: HTMLElement; id: string; parent: string | null; key: string; trail: string[] }[] = [];
    for (const id of [...ids].reverse()) pending.push({ outlet: container, id, parent, key: orderKey, trail: [...path, id] });
    const prefs = this.plugin.preferences;
    const state = search ? this.searchExpansion : this.expansion;
    while (pending.length) {
      const item = pending.pop()!;
      const note = graph.notes.get(item.id);
      if (!note) continue;
      const spot: Occurrence = { path: item.id, parent: item.parent, orderKey: item.key, trail: item.trail };
      const nested = (graph.children.get(item.id) ?? []).filter(child => !item.trail.includes(child));
      const key = trailKey(item.trail);
      const expanded = state.get(key) ?? (item.key !== ORPHAN_ORDER && item.trail.length === 1 &&
        (search || !this.collapseByDefault));
      const section = item.outlet.createDiv({ cls: 'linktree-branch' });
      const row = section.createDiv({ cls: 'linktree-row', attr: { 'data-path': item.id, 'data-key': key } });
      this.rows.set(key, row);
      row.classList.toggle('is-linktree-current', this.plugin.activePath === item.id);
      if (prefs.exposeProperties) for (const [field, value] of Object.entries(note.properties)) {
        const safe = field.toLowerCase().replace(/[^\p{L}\p{N}_-]/gu, '-');
        if (safe && (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || Array.isArray(value))) {
          row.setAttribute('data-lt-' + safe, Array.isArray(value) ? value.join(',') : String(value));
        }
      }
      const highlight = prefs.highlights.find(entry => note.tags.includes(tagKey(entry.tag)));
      if (highlight) row.style.setProperty('--linktree-mark', highlight.color + Math.round(255 * highlight.opacity).toString(16).padStart(2, '0'));

      const toggle = () => { state.set(key, !expanded); this.render(); };
      if (nested.length) {
        const caret = row.createEl('button', { cls: 'linktree-caret', attr: { type: 'button', 'aria-expanded': String(expanded) } });
        caret.setAttribute('aria-label', `${expanded ? '收起 / Collapse' : '展开 / Expand'} ${note.title}`);
        setIcon(caret, expanded ? 'chevron-down' : 'chevron-right');
        caret.addEventListener('click', toggle);
      } else {
        row.createSpan({ cls: 'linktree-caret-spacer', attr: { 'aria-hidden': 'true' } });
      }

      const button = row.createEl('button', { cls: 'linktree-label', attr: { type: 'button' } });
      if (note.icon) button.createSpan({ cls: 'linktree-note-icon', text: note.icon, attr: { 'aria-hidden': 'true' } });
      button.createSpan({ cls: 'linktree-title', text: note.title });
      button.title = note.path;
      button.addEventListener('click', event => {
        this.lastPath = note.path;
        this.lastParent = item.parent;
        if (prefs.expandOnClick && nested.length && !event.metaKey && !event.ctrlKey && !event.shiftKey) toggle();
        void this.plugin.openNote(note.path, event.metaKey || event.ctrlKey);
      });
      if (note.pinned) {
        const pin = row.createSpan({ cls: 'linktree-pin', attr: { title: '置顶 / Pinned', 'aria-label': '已置顶 / Pinned note' } });
        setIcon(pin, 'pin');
      }
      if (nested.length) row.createSpan({ cls: 'linktree-count', text: String(nested.length) });
      row.addEventListener('contextmenu', event => {
        event.preventDefault();
        this.plugin.noteMenu(spot).showAtMouseEvent(event);
      });
      if (!search) this.attachDrag(row, spot);

      if (expanded && nested.length) {
        const group = section.createDiv({ cls: 'linktree-subtree' });
        const owner = childOrder(item.id);
        for (const child of ordered(nested, owner, graph, prefs).reverse()) {
          pending.push({ outlet: group, id: child, parent: item.id, key: owner, trail: [...item.trail, child] });
        }
      }
    }
  }

  private clearTarget(): void {
    this.lastTarget?.classList.remove(...dropClasses);
    this.lastTarget = undefined;
  }

  private actionFor(row: HTMLElement, spot: TreeLocation, event: DragEvent): DropAction | null {
    const source = this.plugin.dragOrigin;
    if (!source || source.path === spot.path || !event.dataTransfer?.types.includes(DRAG_TYPE)) return null;
    const prefs = this.plugin.preferences;
    const bounds = row.getBoundingClientRect();
    if (prefs.sort === 'manual' && source.orderKey === spot.orderKey && bounds.height > 0) {
      const relativeY = (event.clientY - bounds.top) / bounds.height;
      if (relativeY < 0.28 || relativeY > 0.72) {
        if (rankNote(source.path, this.plugin.visible, prefs) !== rankNote(spot.path, this.plugin.visible, prefs)) return null;
        return relativeY < 0.28 ? 'before' : 'after';
      }
    }
    return 'add';
  }

  private attachDrag(row: HTMLElement, spot: TreeLocation): void {
    row.draggable = true;
    row.addEventListener('dragstart', event => {
      if (!event.dataTransfer) return;
      // Only drags started by a note row in this plugin can change the vault.
      this.plugin.dragOrigin = spot;
      event.dataTransfer.setData(DRAG_TYPE, spot.path);
      event.dataTransfer.effectAllowed = 'copyMove';
    });
    row.addEventListener('dragend', () => { this.plugin.dragOrigin = null; this.clearTarget(); });
    row.addEventListener('dragover', event => {
      this.clearTarget();
      const action = this.actionFor(row, spot, event);
      if (!action || !event.dataTransfer) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = action === 'add' ? 'copy' : 'move';
      row.classList.add(action === 'add' ? dropClasses[0] : action === 'before' ? dropClasses[1] : dropClasses[2]);
      this.lastTarget = row;
    });
    row.addEventListener('dragleave', event => {
      if (event.relatedTarget instanceof Node && row.contains(event.relatedTarget)) return;
      if (this.lastTarget === row) this.clearTarget();
    });
    row.addEventListener('drop', event => {
      const action = this.actionFor(row, spot, event);
      const source = this.plugin.dragOrigin;
      this.plugin.dragOrigin = null;
      this.clearTarget();
      if (!action || !source) return;
      event.preventDefault();
      event.stopPropagation();
      if (action === 'add') void this.plugin.addParents([source.path], spot.path);
      else this.plugin.manualDrop(source, spot, action);
    });
  }
}
