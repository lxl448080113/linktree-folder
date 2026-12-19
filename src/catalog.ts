import { getAllTags, getFrontMatterInfo, parseLinktext, parseYaml } from 'obsidian';
import type { App, TFile } from 'obsidian';
import { appendParent, linkTarget, parentValues, removeParent, SerialOperations, wouldMakeCycle } from './relationships.ts';
import { deletionPlan, makeGraph, tagKey, walk } from './graph.ts';
import type { DeletionPlan, Graph, Note } from './graph.ts';
import { PIN_FIELD } from './preferences.ts';
import type { Preferences } from './preferences.ts';

type Properties = Record<string, unknown>;

export function writableField(field: string): boolean {
  return !!field.trim() && !['__proto__', 'prototype', 'constructor'].includes(field.trim());
}

function properties(value: unknown): Properties {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Properties : {};
}

function readField(front: Properties, field: string, fallback = ''): unknown {
  if (Object.hasOwn(front, field)) return front[field];
  return fallback && Object.hasOwn(front, fallback) ? front[fallback] : undefined;
}

function textValue(value: unknown): string {
  const entry = Array.isArray(value) ? value[0] : value;
  return typeof entry === 'string' ? entry.trim() : '';
}

export class Catalog {
  constructor(private readonly app: App) {}

  file(path: string): TFile | null {
    const file = this.app.vault.getFileByPath(path);
    return file?.extension.toLowerCase() === 'md' ? file : null;
  }

  resolve(raw: unknown, source: string): string | null {
    const target = linkTarget(raw);
    if (!target) return null;
    const { path } = parseLinktext(target);
    if (!path) return null;
    const file = this.app.metadataCache.getFirstLinkpathDest(path, source);
    return file?.extension.toLowerCase() === 'md' ? file.path : null;
  }

  readParents(front: Properties, file: TFile, field: string): Pick<Note, 'parents' | 'unresolved'> {
    const parents = new Set<string>();
    let unresolved = false;
    for (const item of parentValues(readField(front, field))) {
      if (typeof item === 'string' && !item.trim()) continue;
      const parent = this.resolve(item, file.path);
      if (parent && parent !== file.path) parents.add(parent);
      else unresolved = true;
    }
    return { parents: [...parents], unresolved };
  }

  snapshot(prefs: Preferences): Graph {
    const notes: Note[] = [];
    for (const file of this.app.vault.getMarkdownFiles()) {
      const cache = this.app.metadataCache.getFileCache(file);
      const front = properties(cache?.frontmatter);
      const pin = readField(front, PIN_FIELD, prefs.fallbackPinField);
      notes.push({
        path: file.path,
        filename: file.basename,
        title: textValue(readField(front, prefs.titleField)) || file.basename,
        ...this.readParents(front, file, prefs.parentField),
        tags: [...new Set((cache ? getAllTags(cache) ?? [] : []).map(tagKey).filter(Boolean))],
        properties: front,
        pinned: pin === true || pin === 1 || pin === 'true' || pin === '1',
        icon: textValue(readField(front, prefs.iconField, prefs.fallbackIconField)),
        created: file.stat.ctime,
        modified: file.stat.mtime,
      });
    }
    return makeGraph(notes, new Set(prefs.rootNotes));
  }

  async currentProperties(file: TFile): Promise<Properties> {
    const info = getFrontMatterInfo(await this.app.vault.read(file));
    return info.exists ? properties(parseYaml(info.frontmatter)) : {};
  }

  parentLink(parent: TFile, child: TFile, wikiLinks: boolean): string {
    const link = this.app.metadataCache.fileToLinktext(parent, child.path, true);
    if (wikiLinks) return '[[' + link + ']]';
    const label = parent.basename.replace(/[[\]\\]/g, '\\$&');
    const destination = link.split('/').map(segment => encodeURIComponent(segment)
      .replace(/[()]/g, char => char === '(' ? '%28' : '%29')).join('/');
    return '[' + label + '](' + destination + ')';
  }

  /** Re-read candidate notes before a destructive operation. Cache-only relationships can be stale. */
  async freshDeletion(graph: Graph, root: string, visible: ReadonlySet<string>, field: string): Promise<DeletionPlan> {
    const candidates = [...walk(root, id => (graph.children.get(id) ?? []).filter(child => visible.has(child)))];
    const updates = new Map<string, Note | null>();
    const batchSize = 24;
    for (let start = 0; start < candidates.length; start += batchSize) {
      await Promise.all(candidates.slice(start, start + batchSize).map(async path => {
        const file = this.file(path);
        const prior = graph.notes.get(path);
        if (!file || !prior) {
          updates.set(path, null);
          return;
        }
        try {
          const front = await this.currentProperties(file);
          updates.set(path, { ...prior, ...this.readParents(front, file, field) });
        } catch {
          updates.set(path, { ...prior, unresolved: true });
        }
      }));
    }
    const records: Note[] = [];
    for (const [path, prior] of graph.notes) {
      const fresh = updates.get(path);
      if (fresh !== null) records.push(fresh ?? prior);
    }
    return deletionPlan(makeGraph(records), root, visible);
  }
}

export class NoteChanges {
  readonly queue = new SerialOperations();

  constructor(private readonly app: App, private readonly catalog: Catalog) {}

  private requireNote(path: string): TFile {
    const file = this.catalog.file(path);
    if (!file) throw new Error('笔记已移动或不存在，请刷新后再试。 / The note was moved or could not be found. Refresh and try again.');
    return file;
  }

  addUpper(childPath: string, parentPath: string, prefs: Preferences): Promise<boolean> {
    return this.queue.run(async () => {
      if (!writableField(prefs.parentField)) throw new Error('请选择有效的上级关系属性。 / Choose a valid parent property.');
      const child = this.requireNote(childPath);
      const parent = this.requireNote(parentPath);
      if (await wouldMakeCycle(childPath, parentPath, async id => {
        const file = this.requireNote(id);
        const front = await this.catalog.currentProperties(file);
        return this.catalog.readParents(front, file, prefs.parentField).parents;
      })) throw new Error('这个上级会形成循环，未添加链接。 / Adding this parent would create a cycle.');

      let changed = false;
      await this.app.fileManager.processFrontMatter(child, (front: Properties) => {
        if (child.path !== childPath || parent.path !== parentPath ||
            this.catalog.file(childPath) !== child || this.catalog.file(parentPath) !== parent) {
          throw new Error('笔记已移动，请从新位置重试。 / The note was moved. Try again from its new location.');
        }
        const prior = readField(front, prefs.parentField);
        const next = appendParent(prior, parentPath, this.catalog.parentLink(parent, child, prefs.wikiLinks),
          value => this.catalog.resolve(value, childPath), prefs.singleParentAsText);
        if (next !== prior) {
          front[prefs.parentField] = next;
          changed = true;
        }
      });
      return changed;
    });
  }

  unlink(childPath: string, parentPath: string, prefs: Preferences): Promise<boolean> {
    return this.queue.run(async () => {
      const child = this.requireNote(childPath);
      let changed = false;
      await this.app.fileManager.processFrontMatter(child, (front: Properties) => {
        const prior = readField(front, prefs.parentField);
        const next = removeParent(prior, parentPath,
          value => this.catalog.resolve(value, childPath), prefs.singleParentAsText);
        if (prior === next) return;
        if (next === undefined) delete front[prefs.parentField];
        else front[prefs.parentField] = next;
        changed = true;
      });
      return changed;
    });
  }

  setField(path: string, field: string, value: string | boolean | undefined): Promise<void> {
    if (!writableField(field)) return Promise.reject(new Error('请选择有效的笔记属性。 / Choose a valid note property.'));
    return this.queue.run(async () => {
      await this.app.fileManager.processFrontMatter(this.requireNote(path), (front: Properties) => {
        if (value === undefined) delete front[field];
        else front[field] = value;
      });
    });
  }
}
