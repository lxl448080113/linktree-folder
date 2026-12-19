import type { Preferences } from './preferences.ts';

export interface Note {
  path: string;
  filename: string;
  title: string;
  parents: readonly string[];
  unresolved: boolean;
  tags: readonly string[];
  properties: Readonly<Record<string, unknown>>;
  pinned: boolean;
  icon: string;
  created: number;
  modified: number;
}

export interface Graph {
  notes: ReadonlyMap<string, Note>;
  parents: ReadonlyMap<string, readonly string[]>;
  children: ReadonlyMap<string, readonly string[]>;
  roots: readonly string[];
  orphans: readonly string[];
}

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
const empty: readonly string[] = [];
export const fold = (text: string) => text.trim().toLowerCase();
export const tagKey = (tag: string) => fold(tag).replace(/^#/, '');
const lines = (text: string) => text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);

export function walk(start: string, next: (id: string) => readonly string[]): Set<string> {
  const seen = new Set<string>();
  const stack = [start];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const child of next(id)) if (!seen.has(child)) stack.push(child);
  }
  return seen;
}

export function makeGraph(records: Iterable<Note>, explicitRoots: ReadonlySet<string> = new Set()): Graph {
  const notes = new Map(Array.from(records, note => [note.path, note]));
  const parents = new Map<string, string[]>();
  const children = new Map<string, string[]>();
  for (const path of notes.keys()) children.set(path, []);
  for (const [path, note] of notes) {
    const valid = Array.from(new Set(note.parents.filter(parent => parent !== path && notes.has(parent))));
    parents.set(path, valid);
    for (const parent of valid) children.get(parent)!.push(path);
  }

  const paths = [...notes.keys()].sort(collator.compare);
  const roots: string[] = [];
  const orphans: string[] = [];
  for (const path of paths) {
    if (parents.get(path)!.length) continue;
    (children.get(path)!.length || explicitRoots.has(path) ? roots : orphans).push(path);
  }

  // Cycles created by editing notes can make an entire component lack a root.
  const visited = new Set(orphans);
  const visit = (start: string) => {
    const pending = [start];
    while (pending.length) {
      const path = pending.pop()!;
      if (visited.has(path)) continue;
      visited.add(path);
      for (const child of children.get(path) ?? []) pending.push(child);
    }
  };
  for (const root of roots) visit(root);
  for (const path of paths) {
    if (visited.has(path)) continue;
    roots.push(path);
    visit(path);
  }
  return { notes, parents, children, roots, orphans };
}

export function visibleGraph(graph: Graph, prefs: Preferences): Graph {
  const omitPaths = lines(prefs.omitPaths).map(fold);
  const includePaths = lines(prefs.includePaths).map(fold);
  const omitTags = lines(prefs.omitTags).map(tagKey).filter(Boolean);
  const includeTags = new Set(lines(prefs.includeTags).map(tagKey).filter(Boolean));
  if (!omitPaths.length && !includePaths.length && !omitTags.length && !includeTags.size) return graph;
  return makeGraph([...graph.notes.values()].filter(note => {
    const path = fold(note.path);
    if (omitPaths.some(prefix => path.startsWith(prefix))) return false;
    if (note.tags.some(tag => omitTags.some(omit => tag === omit || tag.startsWith(omit + '/')))) return false;
    if (!includePaths.length && !includeTags.size) return true;
    return includePaths.some(prefix => path.startsWith(prefix)) || note.tags.some(tag => includeTags.has(tag));
  }), new Set(prefs.rootNotes));
}

export function rankNote(id: string, graph: Graph, prefs: Preferences): number {
  const note = graph.notes.get(id);
  if (!note) return 2;
  if (note.pinned) return 0;
  if (prefs.priority === 'branches' && (graph.children.get(id)?.length ?? 0) > 0) return 1;
  if (prefs.priority === 'condition') {
    const tag = tagKey(prefs.priorityTag);
    if (tag && note.tags.includes(tag)) return 1;
    const key = prefs.conditionField.trim();
    const expected = prefs.conditionValue.trim();
    const value = key && Object.hasOwn(note.properties, key) ? note.properties[key] : undefined;
    if (expected && (Array.isArray(value) ? value : [value]).some(v => typeof v === 'string' && v.trim() === expected)) return 1;
  }
  return 2;
}

function compareNotes(a: Note, b: Note, mode: Preferences['sort']): number {
  let compare: number;
  if (mode === 'created') compare = a.created - b.created;
  else if (mode === 'modified') compare = a.modified - b.modified;
  else if (mode === 'title') compare = collator.compare(a.title, b.title);
  else compare = collator.compare(a.filename, b.filename);
  return compare || collator.compare(a.path, b.path) || (a.path < b.path ? -1 : a.path !== b.path ? 1 : 0);
}

/** Merge unsaved newcomers into the specific parent's order before applying a move. */
export function completeOrder(ids: readonly string[], stored: readonly string[] | undefined, graph: Graph): string[] {
  const rest = new Set(ids);
  const known = (stored ?? []).filter(id => rest.delete(id));
  return known.concat([...rest].sort((a, b) => compareNotes(graph.notes.get(a)!, graph.notes.get(b)!, 'filename')));
}

export function ordered(ids: readonly string[], key: string, graph: Graph, prefs: Preferences): string[] {
  const base = prefs.sort === 'manual'
    ? completeOrder(ids, prefs.orders[key], graph)
    : [...ids].sort((a, b) => compareNotes(graph.notes.get(a)!, graph.notes.get(b)!, prefs.sort));
  if (prefs.reverse) base.reverse();
  const groups: [string[], string[], string[]] = [[], [], []];
  for (const id of base) groups[rankNote(id, graph, prefs)].push(id);
  return groups.flat();
}

export function reorder(
  ids: readonly string[], stored: readonly string[] | undefined, source: string, target: string,
  side: 'before' | 'after', graph: Graph, prefs: Preferences,
): string[] | null {
  if (source === target || !ids.includes(source) || !ids.includes(target)) return null;
  if (rankNote(source, graph, prefs) !== rankNote(target, graph, prefs)) return null;
  const order = completeOrder(ids, stored, graph).filter(id => id !== source);
  const afterInStorage = (side === 'after') !== prefs.reverse;
  order.splice(order.indexOf(target) + (afterInStorage ? 1 : 0), 0, source);

  // Preserve stored positions of siblings temporarily hidden by the view's filters.
  const visible = new Set(ids);
  let next = 0;
  const retained = (stored ?? []).map(id => visible.has(id) ? order[next++] : id);
  return retained.concat(order.slice(next));
}

export function findRoute(
  graph: Graph, target: string, preferredParent: string | null, orphans: boolean,
): string[] | null {
  if (orphans && graph.orphans.includes(target)) return [target];
  function search(goal: string, avoid?: string): string[] | null {
    const trail = new Map<string, string | null>();
    const queue: string[] = [];
    for (const root of graph.roots) {
      if (root === avoid) continue;
      trail.set(root, null);
      queue.push(root);
    }
    for (let i = 0; i < queue.length; i++) {
      const id = queue[i];
      if (id === goal) {
        const route = [id];
        for (let parent = trail.get(id); parent; parent = trail.get(parent)) route.unshift(parent);
        return route;
      }
      for (const child of graph.children.get(id) ?? empty) {
        if (child === avoid || trail.has(child)) continue;
        trail.set(child, id);
        queue.push(child);
      }
    }
    return null;
  }

  if (preferredParent && graph.parents.get(target)?.includes(preferredParent)) {
    const route = search(preferredParent, target);
    if (route) return route.concat(target);
  }
  return search(target);
}

export interface DeletionPlan {
  files: string[];
  protected: string[];
  blockedRoot: boolean;
}

export function deletionPlan(graph: Graph, start: string, visible: ReadonlySet<string>): DeletionPlan {
  const root = graph.notes.get(start);
  if (!root) return { files: [], protected: [], blockedRoot: false };
  const cyclic = root.parents.length === 1 && walk(start, id => graph.children.get(id) ?? empty).has(root.parents[0]);
  if (root.parents.length > 1 || root.unresolved || cyclic) return { files: [], protected: [start], blockedRoot: true };

  const candidates = walk(start, id => (graph.children.get(id) ?? empty).filter(child => visible.has(child)));
  const keep = new Set<string>();
  for (const id of candidates) {
    if (id === start || keep.has(id)) continue;
    const note = graph.notes.get(id)!;
    if (note.unresolved || note.parents.some(parent => !candidates.has(parent))) {
      for (const saved of walk(id, child => (graph.children.get(child) ?? empty).filter(path => path !== start && candidates.has(path)))) {
        keep.add(saved);
      }
    }
  }
  return {
    files: [...candidates].filter(id => !keep.has(id)).reverse(),
    protected: [...keep],
    blockedRoot: false,
  };
}
