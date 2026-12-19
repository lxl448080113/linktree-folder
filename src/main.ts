import { Menu, Notice, Plugin, TFile } from 'obsidian';
import type { TAbstractFile } from 'obsidian';
import { Catalog, NoteChanges } from './catalog.ts';
import { ConfirmDialog, IconDialog, NameDialog, NotePicker } from './dialogs.ts';
import { makeGraph, ordered, reorder, visibleGraph, walk } from './graph.ts';
import type { Graph } from './graph.ts';
import { childOrder, normalizePreferences, ORPHAN_ORDER, PIN_FIELD, renameOrders, renamedPath, ROOT_ORDER } from './preferences.ts';
import type { Preferences } from './preferences.ts';
import { SerialOperations } from './relationships.ts';
import { LinkTreeSettings } from './settings-tab.ts';
import { LinkTreeView, TREE_VIEW } from './view.ts';
import type { TreeLocation } from './view.ts';

export default class LinkTreePlugin extends Plugin {
  preferences!: Preferences;
  catalog!: Catalog;
  private changes!: NoteChanges;
  graph = makeGraph([]);
  visible = makeGraph([]);
  activePath = '';
  dragOrigin: TreeLocation | null = null;
  private refreshTimer?: number;
  private settingsQueue = new SerialOperations();
  private active = false;

  async onload(): Promise<void> {
    this.preferences = normalizePreferences(await this.loadData());
    this.catalog = new Catalog(this.app);
    this.changes = new NoteChanges(this.app, this.catalog);
    this.active = true;
    this.registerView(TREE_VIEW, leaf => new LinkTreeView(leaf, this));
    this.addSettingTab(new LinkTreeSettings(this.app, this));
    this.addRibbonIcon('folder-tree', '打开知识树 / Open tree', () => { void this.openTree().catch(error => this.notify(error)); });
    this.commands();

    this.registerEvent(this.app.metadataCache.on('changed', () => this.scheduleRefresh()));
    this.registerEvent(this.app.metadataCache.on('resolved', () => this.scheduleRefresh()));
    this.registerEvent(this.app.vault.on('create', () => this.scheduleRefresh()));
    this.registerEvent(this.app.vault.on('delete', file => this.removed(file)));
    this.registerEvent(this.app.vault.on('rename', (file, prior) => {
      this.preferences.orders = renameOrders(this.preferences.orders, prior, file.path);
      this.preferences.rootNotes = this.preferences.rootNotes.map(path => renamedPath(path, prior, file.path));
      this.savePreferences();
      this.scheduleRefresh();
    }));
    this.registerEvent(this.app.workspace.on('file-open', file => {
      this.activePath = file?.path ?? '';
      for (const view of this.views()) view.activeFileChanged(this.activePath);
    }));
    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
      if (file instanceof TFile && file.extension.toLowerCase() === 'md') this.addToFileMenu(menu, [file.path]);
    }));
    this.registerEvent(this.app.workspace.on('files-menu', (menu, files) => {
      const paths = files.filter((file): file is TFile => file instanceof TFile && file.extension.toLowerCase() === 'md')
        .map(file => file.path);
      if (paths.length) this.addToFileMenu(menu, paths);
    }));
    this.app.workspace.onLayoutReady(() => {
      if (!this.active) return;
      this.activePath = this.app.workspace.getActiveFile()?.path ?? '';
      this.refreshNow();
      if (this.preferences.autoReveal && this.activePath) for (const view of this.views()) view.activeFileChanged(this.activePath);
    });
  }

  onunload(): void {
    this.active = false;
    window.clearTimeout(this.refreshTimer);
    this.dragOrigin = null;
  }

  private commands(): void {
    this.addCommand({ id: 'open-tree', name: '打开知识树 / Open tree', callback: () => { void this.openTree().catch(error => this.notify(error)); } });
    this.addCommand({ id: 'reveal-note', name: '定位当前笔记 / Reveal active note', checkCallback: checking => {
      const path = this.currentNote();
      if (!path) return false;
      if (!checking) this.perform(async () => {
        const view = await this.openTree();
        if (!view?.reveal(path, true)) throw new Error('当前笔记未显示，请检查过滤和孤立笔记设置。 / Check the filters and isolated-note settings to reveal this note.');
      });
      return true;
    }});
    this.addCommand({ id: 'choose-parent', name: '添加上级 / Add a parent', checkCallback: checking => {
      const path = this.currentNote();
      if (!path) return false;
      if (!checking) this.chooseUpper([path]);
      return true;
    }});
    this.addCommand({ id: 'unlink-parent', name: '移除一个上级 / Remove a parent', checkCallback: checking => {
      const path = this.currentNote();
      const parents = path ? [...(this.graph.parents.get(path) ?? [])] : [];
      if (!path || !parents.length) return false;
      if (!checking) {
        const options = parents.flatMap(id => this.graph.notes.get(id) ?? []);
        new NotePicker(this.app, options, this.preferences.useTitleInPicker, parent => this.unlink(path, parent)).open();
      }
      return true;
    }});
    this.addCommand({ id: 'toggle-pin', name: '切换笔记置顶 / Toggle pin', checkCallback: checking => {
      const path = this.currentNote();
      if (!path) return false;
      if (!checking) this.togglePin(path);
      return true;
    }});
    this.addCommand({ id: 'edit-icon', name: '管理当前笔记图标 / Manage active note icon', checkCallback: checking => {
      const path = this.currentNote();
      if (!path) return false;
      if (!checking) this.editIcon(path);
      return true;
    }});
    this.addCommand({ id: 'new-root-note', name: '新建顶层笔记 / New top-level note', callback: () => this.askToCreate(null) });
    this.navigation('go-parent', '跳转到上级 / Go to parent', 'parent');
    this.navigation('go-child', '跳转到第一个下级 / Go to first child', 'child');
    this.navigation('go-previous', '跳转到上一个同级 / Go to previous sibling', 'previous');
    this.navigation('go-next', '跳转到下一个同级 / Go to next sibling', 'next');
  }

  private navigation(id: string, name: string, action: 'parent' | 'child' | 'previous' | 'next'): void {
    this.addCommand({ id, name, checkCallback: checking => {
      const path = this.currentNote();
      if (!path) return false;
      const graph = this.visible;
      const parents = graph.parents.get(path) ?? [];
      const recent = this.views().map(view => view.recentParent(path)).find(candidate => candidate && parents.includes(candidate));
      const parent = recent ?? parents[0];
      let target: string | undefined;
      if (action === 'parent') target = parent ?? this.graph.parents.get(path)?.[0];
      else if (action === 'child') target = ordered(graph.children.get(path) ?? [], childOrder(path), graph, this.preferences)[0];
      else {
        const orphan = !parent && graph.orphans.includes(path);
        const siblings = ordered(parent ? graph.children.get(parent) ?? [] : orphan ? graph.orphans : graph.roots,
          parent ? childOrder(parent) : orphan ? ORPHAN_ORDER : ROOT_ORDER, graph, this.preferences);
        const index = siblings.indexOf(path);
        if (index >= 0 && siblings.length > 1) {
          const offset = action === 'next' ? 1 : -1;
          target = siblings[(index + siblings.length + offset) % siblings.length];
        }
      }
      if (!target) return false;
      if (!checking) void this.openNote(target);
      return true;
    }});
  }

  private currentNote(): string | undefined {
    const file = this.app.workspace.getActiveFile();
    return file?.extension.toLowerCase() === 'md' ? file.path : undefined;
  }

  private views(): LinkTreeView[] {
    return this.app.workspace.getLeavesOfType(TREE_VIEW).map(leaf => leaf.view).filter((view): view is LinkTreeView => view instanceof LinkTreeView);
  }

  async openTree(): Promise<LinkTreeView | undefined> {
    const workspace = this.app.workspace;
    const leaf = workspace.getLeavesOfType(TREE_VIEW)[0] ?? workspace.getLeftLeaf(false);
    if (!leaf) return undefined;
    if (leaf.view.getViewType() !== TREE_VIEW) await leaf.setViewState({ type: TREE_VIEW, active: true });
    await workspace.revealLeaf(leaf);
    return leaf.view instanceof LinkTreeView ? leaf.view : undefined;
  }

  async openNote(path: string, newTab = false): Promise<void> {
    const file = this.catalog.file(path);
    if (!file) { new Notice('笔记已移动或不存在。 / The note was moved or could not be found.'); return; }
    try { await this.app.workspace.getLeaf(newTab ? 'tab' : false).openFile(file, { active: true }); }
    catch (error) { this.notify(error); }
  }

  private refreshNow(): void {
    this.graph = this.catalog.snapshot(this.preferences);
    this.visible = visibleGraph(this.graph, this.preferences);
    for (const view of this.views()) view.refresh();
  }

  private scheduleRefresh(): void {
    window.clearTimeout(this.refreshTimer);
    if (!this.active) return;
    this.refreshTimer = window.setTimeout(() => {
      if (this.active) this.refreshNow();
    }, 85);
  }

  settingsEdited(): void {
    this.savePreferences();
    this.scheduleRefresh();
  }

  private savePreferences(): void {
    const data = JSON.parse(JSON.stringify(this.preferences)) as Preferences;
    void this.settingsQueue.run(() => this.saveData(data)).catch(error => this.notify(error));
  }

  private removed(file: TAbstractFile): void {
    const matches = (path: string) => path === file.path || path.startsWith(file.path + '/');
    const roots = this.preferences.rootNotes.filter(path => !matches(path));
    let changed = roots.length !== this.preferences.rootNotes.length;
    this.preferences.rootNotes = roots;
    for (const [key, ids] of Object.entries(this.preferences.orders)) {
      if (key.startsWith('note:') && matches(key.slice(5))) {
        delete this.preferences.orders[key];
        changed = true;
      } else {
        const remaining = ids.filter(path => !matches(path));
        if (remaining.length !== ids.length) {
          this.preferences.orders[key] = remaining;
          changed = true;
        }
      }
    }
    if (changed) this.savePreferences();
    this.scheduleRefresh();
  }

  manualDrop(source: TreeLocation, target: TreeLocation, side: 'before' | 'after'): void {
    if (this.preferences.sort !== 'manual' || source.orderKey !== target.orderKey) return;
    const key = target.orderKey;
    const graph = this.visible;
    const siblings = key === ROOT_ORDER ? graph.roots :
      key === ORPHAN_ORDER ? graph.orphans : graph.children.get(target.parent ?? '') ?? [];
    const sequence = reorder(siblings, this.preferences.orders[key], source.path, target.path, side, graph, this.preferences);
    if (!sequence) return;
    this.preferences.orders[key] = sequence;
    this.savePreferences();
    for (const view of this.views()) view.refresh();
  }

  private notify(error: unknown): void {
    new Notice(error instanceof Error ? error.message : String(error), 5500);
  }

  private perform(action: () => Promise<unknown>): void {
    void action().catch(error => this.notify(error));
  }

  private addToFileMenu(menu: Menu, paths: string[]): void {
    menu.addItem(item => item.setTitle('在双链树中添加上级 / Add a parent in linktree folder').setIcon('link')
      .onClick(() => this.chooseUpper(paths)));
  }

  noteMenu(location: TreeLocation): Menu {
    const menu = new Menu();
    const note = this.graph.notes.get(location.path);
    if (!note) return menu;
    menu.addItem(item => item.setTitle('新建下级笔记 / New child note').setIcon('file-plus').onClick(() => this.askToCreate(location.path)));
    menu.addItem(item => item.setTitle('添加上级链接 / Add parent link').setIcon('link').onClick(() => this.chooseUpper([location.path])));
    if (location.parent) {
      const parent = location.parent;
      menu.addItem(item => item.setTitle('移除当前上级链接 / Remove this parent link').setIcon('unlink').onClick(() => this.unlink(location.path, parent)));
    }
    menu.addItem(item => item.setTitle(note.pinned ? '取消置顶 / Unpin note' : '置顶笔记 / Pin note').setIcon('pin').onClick(() => this.togglePin(note.path)));
    menu.addItem(item => item.setTitle('管理图标 / Manage icon').setIcon('image').onClick(() => this.editIcon(note.path)));
    menu.addSeparator();
    menu.addItem(item => item.setTitle('将笔记移入回收站… / Move note to trash…').setIcon('trash-2').onClick(() => this.askToTrashNote(note.path)));
    if (this.visible.children.get(note.path)?.length) {
      menu.addItem(item => item.setTitle('回收此分支的独有笔记… / Trash notes exclusive to this branch…').setIcon('trash-2').onClick(() => this.askToTrashBranch(note.path)));
    }
    return menu;
  }

  chooseUpper(children: string[]): void {
    const blocked = new Set(children);
    for (const id of children) for (const descendant of walk(id, path => this.graph.children.get(path) ?? [])) {
      blocked.add(descendant);
    }
    const list = [...this.visible.notes.values()].filter(n => !blocked.has(n.path) &&
      children.some(id => !this.graph.parents.get(id)?.includes(n.path)));
    if (!list.length) { new Notice('没有可添加的上级笔记。 / No eligible parent notes.'); return; }
    new NotePicker(this.app, list, this.preferences.useTitleInPicker, path => { void this.addParents(children, path); }).open();
  }

  async addParents(children: string[], parent: string): Promise<void> {
    const prefs = { ...this.preferences };
    if (children.length === 1) {
      try {
        const changed = await this.changes.addUpper(children[0], parent, prefs);
        new Notice(changed ? '已追加上级链接 / Parent link added' : '已关联这个上级 / Parent link already exists');
      } catch (error) { this.notify(error); }
    } else {
      let added = 0;
      let existing = 0;
      const errors: string[] = [];
      for (const id of new Set(children)) {
        try {
          if (await this.changes.addUpper(id, parent, prefs)) added++;
          else existing++;
        } catch (error) {
          errors.push(error instanceof Error ? error.message : String(error));
        }
      }
      const summary = `已添加 ${added} 篇，已有链接 ${existing} 篇 / Added: ${added}, already linked: ${existing}`;
      new Notice(errors.length ? `${summary}\n跳过 ${errors.length} 篇 / Skipped: ${errors.length}\n${errors[0]}` : summary);
    }
    this.scheduleRefresh();
  }

  private unlink(path: string, parent: string): void {
    this.perform(async () => {
      const changed = await this.changes.unlink(path, parent, { ...this.preferences });
      new Notice(changed ? '已移除当前上级链接 / Parent link removed' : '这个链接已经不存在 / Parent link no longer exists');
      this.scheduleRefresh();
    });
  }

  askToCreate(parent: string | null): void {
    new NameDialog(this.app, parent ? '新建下级笔记 / New child note' : '新建顶层笔记 / New top-level note', '未命名', title => {
      this.perform(async () => {
        const prefs = { ...this.preferences };
        const file = await this.changes.queue.run(async () => {
          if (parent && !this.catalog.file(parent)) throw new Error('上级笔记已不存在。 / The parent note no longer exists.');
          const folder = this.app.fileManager.getNewFileParent(parent ?? this.activePath);
          const prefix = folder.path === '/' || !folder.path ? '' : folder.path + '/';
          let n = 1;
          let path: string;
          do {
            path = prefix + title + (n === 1 ? '' : ' ' + n) + '.md';
            n++;
          } while (this.app.vault.getAbstractFileByPath(path));
          return this.app.vault.create(path, '');
        });
        if (parent) {
          try { await this.changes.addUpper(file.path, parent, prefs); }
          catch (error) {
            this.notify(new Error('笔记已创建，上级链接写入失败。 / The note was created, but its parent link could not be saved.\n' +
              (error instanceof Error ? error.message : String(error))));
          }
        } else {
          this.preferences.rootNotes.push(file.path);
          this.savePreferences();
        }
        await this.openNote(file.path);
        this.scheduleRefresh();
      });
    }).open();
  }

  private togglePin(path: string): void {
    if (this.preferences.parentField === PIN_FIELD) {
      new Notice('请将上级关系属性与置顶属性分开。 / Use separate properties for parent links and pins.');
      return;
    }
    this.perform(async () => {
      const enabled = !this.graph.notes.get(path)?.pinned;
      const value = enabled || (this.preferences.fallbackPinField ? false : undefined);
      await this.changes.setField(path, PIN_FIELD, value);
      new Notice(enabled ? '已置顶 / Note pinned' : '已取消置顶 / Note unpinned');
      this.scheduleRefresh();
    });
  }

  private editIcon(path: string): void {
    if ([this.preferences.parentField, PIN_FIELD].includes(this.preferences.iconField)) {
      new Notice('请将图标属性与上级、置顶属性分开。 / Use separate properties for icons, parent links, and pins.');
      return;
    }
    const field = this.preferences.iconField;
    new IconDialog(this.app, this.graph.notes.get(path)?.icon ?? '', icon => {
      this.perform(async () => {
        const value = icon || (this.preferences.fallbackIconField ? '' : undefined);
        await this.changes.setField(path, field, value);
        this.scheduleRefresh();
      });
    }).open();
  }

  private askToTrashNote(path: string): void {
    const file = this.catalog.file(path);
    if (!file) return;
    const note = this.graph.notes.get(path);
    const title = note?.title ?? file.basename;
    const info = [`将「${title}」移入本库回收站。 / Move “${title}” to the vault trash.`];
    const showedShared = (note?.parents.length ?? 0) > 1 || !!note?.unresolved;
    const field = this.preferences.parentField;
    if (showedShared) {
      info.push('这是共享笔记或含有未解析的上级关系。删除文件会影响每个引用位置。如只想解除当前关联，请使用「移除当前上级链接」。 / This note has multiple or unresolved parents. Moving it to trash affects every location. Use Remove this parent link to unlink only this branch.');
    }
    new ConfirmDialog(this.app, '确认移入回收站 / Confirm move to trash', info, () => {
      this.perform(() => this.changes.queue.run(async () => {
        if (this.catalog.file(path) !== file) throw new Error('笔记已移动，请重新确认。 / The note was moved. Review the action again.');
        const current = this.catalog.readParents(await this.catalog.currentProperties(file), file, field);
        if (this.preferences.parentField !== field || (!showedShared && (current.parents.length > 1 || current.unresolved))) {
          throw new Error('笔记关系已变化，请重新确认。 / Note relationships changed. Review the action again.');
        }
        await this.app.vault.trash(file, false);
        this.scheduleRefresh();
        new Notice('已移入本库回收站 / Moved to the vault trash');
      }));
    }).open();
  }

  private askToTrashBranch(path: string): void {
    this.perform(async () => {
      const field = this.preferences.parentField;
      const original = this.catalog.snapshot(this.preferences);
      const visible = new Set(visibleGraph(original, this.preferences).notes.keys());
      const preview = await this.catalog.freshDeletion(original, path, visible, field);
      if (preview.blockedRoot) throw new Error('当前笔记是共享笔记或有循环、未解析的上级，本次回收已取消。 / This note has multiple parents, a cycle, or an unresolved parent. The trash operation was canceled.');
      if (!preview.files.length) return;
      const files = preview.files.map(id => this.catalog.file(id));
      const heading = '确认回收分支中的独有笔记 / Confirm trashing notes exclusive to this branch';
      const title = original.notes.get(path)?.title ?? path;
      const messages = [`将「${title}」及分支独有下级共 ${preview.files.length} 篇移入本库回收站。 / ` +
        `Move “${title}” and its exclusive descendants to the vault trash (total: ${preview.files.length}).`];
      if (preview.protected.length) {
        messages.push(`保留 ${preview.protected.length} 篇仍有关联的笔记及其下级。 / Kept linked notes and descendants: ${preview.protected.length}.`);
      }
      new ConfirmDialog(this.app, heading, messages, () => {
        this.perform(() => this.changes.queue.run(async () => {
          if (this.preferences.parentField !== field) throw new Error('上级属性已修改，请重新确认。 / The parent property changed. Review the action again.');
          const graph = this.catalog.snapshot(this.preferences);
          const currentVisible = new Set(visibleGraph(graph, this.preferences).notes.keys());
          const current = await this.catalog.freshDeletion(graph, path, currentVisible, field);
          const previousSet = new Set(preview.files);
          if (current.blockedRoot || current.files.length !== previousSet.size ||
              current.files.some(id => !previousSet.has(id))) throw new Error('笔记关系已变化，请重新预览。 / Note relationships changed. Preview the branch again.');
          if (files.some((file, index) => !file || this.catalog.file(preview.files[index]) !== file)) {
            throw new Error('有笔记已移动，请重新预览。 / A note was moved. Preview the branch again.');
          }
          let done = 0;
          try {
            for (const file of files) {
              await this.app.vault.trash(file!, false);
              done++;
            }
          } catch (error) {
            throw new Error(`已回收 ${done} 篇，操作中止。 / Trash operation stopped after moving ${done}.\n` +
              (error instanceof Error ? error.message : String(error)));
          } finally { this.scheduleRefresh(); }
          new Notice(`已回收 ${done} 篇，共享笔记已保留。 / Moved to trash: ${done}. Shared notes were kept.`);
        }));
      }).open();
    });
  }
}
