export type SortMode = 'filename' | 'title' | 'created' | 'modified' | 'manual';
export type PriorityMode = 'default' | 'branches' | 'condition';

export const PIN_FIELD = 'linktree_pinned';
export const ICON_FIELD = 'linktree_icon';

export interface Highlight {
  tag: string;
  color: string;
  opacity: number;
}

export interface Preferences {
  parentField: string;
  titleField: string;
  iconField: string;
  fallbackPinField: string;
  fallbackIconField: string;
  sort: SortMode;
  reverse: boolean;
  priority: PriorityMode;
  priorityTag: string;
  conditionField: string;
  conditionValue: string;
  omitPaths: string;
  omitTags: string;
  includePaths: string;
  includeTags: string;
  hideOrphans: boolean;
  autoReveal: boolean;
  autoCollapse: boolean;
  expandOnClick: boolean;
  wikiLinks: boolean;
  singleParentAsText: boolean;
  useTitleInPicker: boolean;
  exposeProperties: boolean;
  highlights: Highlight[];
  orders: Record<string, string[]>;
  rootNotes: string[];
}

export function defaults(): Preferences {
  return {
    parentField: '上级概念', titleField: '', iconField: ICON_FIELD,
    fallbackPinField: '', fallbackIconField: '',
    sort: 'filename', reverse: false, priority: 'default', priorityTag: '',
    conditionField: '', conditionValue: '',
    omitPaths: '', omitTags: '', includePaths: '', includeTags: '',
    hideOrphans: true, autoReveal: false, autoCollapse: false, expandOnClick: false,
    wikiLinks: true, singleParentAsText: false, useTitleInPicker: false, exposeProperties: false,
    highlights: [], orders: {}, rootNotes: [],
  };
}

export const ROOT_ORDER = 'roots';
export const ORPHAN_ORDER = 'orphans';
export function childOrder(path: string): string { return 'note:' + path; }

function dictionary(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

export function normalizePreferences(data: unknown): Preferences {
  const raw = dictionary(data);
  const prefs = defaults();
  const texts = [
    'parentField', 'titleField', 'iconField', 'fallbackPinField', 'fallbackIconField',
    'priorityTag', 'conditionField', 'conditionValue', 'omitPaths', 'omitTags', 'includePaths', 'includeTags',
  ] as const;
  for (const key of texts) {
    const value = raw[key];
    if (typeof value === 'string') prefs[key] = value;
  }
  prefs.parentField = prefs.parentField.trim() || '上级概念';
  prefs.iconField = prefs.iconField.trim() || ICON_FIELD;
  prefs.fallbackPinField = prefs.fallbackPinField.trim();
  prefs.fallbackIconField = prefs.fallbackIconField.trim();

  const flags = [
    'reverse', 'hideOrphans', 'autoReveal', 'autoCollapse', 'expandOnClick',
    'wikiLinks', 'singleParentAsText', 'useTitleInPicker', 'exposeProperties',
  ] as const;
  for (const key of flags) {
    const value = raw[key];
    if (typeof value === 'boolean') prefs[key] = value;
  }

  const sort = raw.sort;
  if (sort === 'filename' || sort === 'title' || sort === 'created' || sort === 'modified' || sort === 'manual') prefs.sort = sort;
  if (raw.priority === 'branches' || raw.priority === 'condition') prefs.priority = raw.priority;

  for (const [key, ids] of Object.entries(dictionary(raw.orders))) {
    if (!Array.isArray(ids)) continue;
    if (key !== ROOT_ORDER && key !== ORPHAN_ORDER && !key.startsWith('note:')) continue;
    prefs.orders[key] = [...new Set(ids.filter((id): id is string => typeof id === 'string'))];
  }

  if (Array.isArray(raw.rootNotes)) {
    prefs.rootNotes = [...new Set(raw.rootNotes.filter((path): path is string => typeof path === 'string' && !!path))];
  }

  const highlights = raw.highlights;
  if (Array.isArray(highlights)) {
    for (const value of highlights) {
      const entry = dictionary(value);
      if (typeof entry.tag !== 'string' || !entry.tag.trim() ||
          typeof entry.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(entry.color)) continue;
      const opacity = typeof entry.opacity === 'number' && Number.isFinite(entry.opacity)
        ? Math.max(0, Math.min(1, entry.opacity)) : 0.28;
      prefs.highlights.push({ tag: entry.tag.trim(), color: entry.color, opacity });
    }
  }
  return prefs;
}

export function renamedPath(path: string, from: string, to: string): string {
  return path === from || path.startsWith(from + '/') ? to + path.slice(from.length) : path;
}

export function renameOrders(orders: Preferences['orders'], from: string, to: string): Preferences['orders'] {
  const rename = (path: string) => renamedPath(path, from, to);
  const output: Preferences['orders'] = {};
  for (const [key, ids] of Object.entries(orders)) {
    const next = key.startsWith('note:') ? childOrder(rename(key.slice(5))) : key;
    output[next] = Array.from(new Set([...(output[next] ?? []), ...ids.map(rename)]));
  }
  return output;
}
