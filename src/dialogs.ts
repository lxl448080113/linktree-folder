import { FuzzySuggestModal, Modal, Notice, Setting } from 'obsidian';
import type { App } from 'obsidian';
import type { Note } from './graph.ts';

export class NotePicker extends FuzzySuggestModal<Note> {
  constructor(
    app: App, private readonly list: Note[], private readonly showTitle: boolean,
    private readonly pick: (path: string) => void,
  ) {
    super(app);
    this.setPlaceholder('搜索一篇上级笔记 / Find a parent note');
  }
  getItems(): Note[] { return this.list; }
  getItemText(note: Note): string { return this.showTitle ? note.title : note.filename; }
  onChooseItem(note: Note): void { this.pick(note.path); }
}

export class NameDialog extends Modal {
  constructor(
    app: App, private readonly heading: string, private readonly initial: string,
    private readonly create: (name: string) => void,
  ) { super(app); }

  onOpen(): void {
    this.setTitle(this.heading);
    const input = this.contentEl.createEl('input', { type: 'text', cls: 'linktree-wide-input' });
    input.value = this.initial;
    input.setAttribute('aria-label', '笔记名称 / Note name');
    const submit = () => {
      const title = input.value.trim().replace(/\.md$/i, '').trim();
      if (!title || title === '.' || title === '..' || /[\\/:*?"<>|\x00-\x1F]/.test(title) || title.endsWith('.')) {
        new Notice('请输入可用的笔记名称。 / Enter a valid note name.');
        return;
      }
      this.close();
      this.create(title);
    };
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        submit();
      }
    });
    new Setting(this.contentEl)
      .addButton(button => button.setButtonText('取消 / Cancel').onClick(() => this.close()))
      .addButton(button => button.setButtonText('新建 / Create').setCta().onClick(submit));
    input.focus();
    input.select();
  }

  onClose(): void { this.contentEl.empty(); }
}

export class ConfirmDialog extends Modal {
  constructor(
    app: App, private readonly heading: string, private readonly details: readonly string[],
    private readonly confirm: () => void,
  ) { super(app); }

  onOpen(): void {
    this.setTitle(this.heading);
    for (const paragraph of this.details) this.contentEl.createEl('p', { text: paragraph });
    new Setting(this.contentEl)
      .addButton(button => button.setButtonText('取消 / Cancel').onClick(() => this.close()))
      .addButton(button => button.setButtonText('移入回收站 / Move to trash').setWarning().onClick(() => {
        this.close();
        this.confirm();
      }));
  }

  onClose(): void { this.contentEl.empty(); }
}

const iconChoices: ReadonlyArray<[string, string]> = [
  ['🧭', '导航方向 / Navigation'], ['🗂️', '索引目录 / Index'], ['🔗', '链接关系 / Links'], ['📚', '书籍学习 / Books and learning'],
  ['🪴', '种子想法 / Seed idea'], ['🧩', '拼图模块 / Puzzle piece'], ['📌', '置顶要点 / Pinned item'], ['🏗️', '搭建工程 / Construction'],
  ['🎯', '目标 / Target'], ['💡', '灵感 / Idea'], ['🚀', '启动发布 / Launch'], ['🛠️', '工具维护 / Tools'],
  ['🗓️', '日程计划 / Calendar'], ['✍️', '写作草稿 / Writing'], ['📊', '统计图表 / Chart'], ['🧪', '研究试验 / Research'],
  ['🔖', '书签 / Bookmark'], ['📝', '笔记 / Note'], ['📁', '文件夹 / Folder'], ['🧵', '线索 / Thread'],
  ['☑️', '已完成 / Done'], ['⌛', '进行中 / In progress'], ['🔔', '提醒 / Reminder'], ['⚙️', '齿轮 设置 / Settings'],
  ['🌳', '树知识体系 / Knowledge tree'], ['⭐', '星标重点 / Star'], ['❤️', '收藏喜欢 / Favorite'], ['🗺️', '地图 / Map'],
  ['🧠', '思考 / Thinking'], ['💬', '讨论 / Discussion'], ['📥', '收集 / Inbox'], ['🖋️', '记录 / Journal'],
];

export class IconDialog extends Modal {
  constructor(app: App, private readonly current: string, private readonly set: (icon: string) => void) { super(app); }

  onOpen(): void {
    this.setTitle('管理笔记图标 / Manage note icon');
    const search = this.contentEl.createEl('input', { type: 'search', placeholder: '搜索中文关键词或输入表情 / Search by keyword or emoji', cls: 'linktree-wide-input' });
    search.setAttribute('aria-label', '搜索图标 / Find an icon');
    const grid = this.contentEl.createDiv({ cls: 'linktree-icon-grid' });
    const render = () => {
      grid.empty();
      const needle = search.value.trim().toLowerCase();
      for (const [icon, label] of iconChoices) {
        if (needle && !label.toLowerCase().includes(needle) && !icon.includes(needle)) continue;
        const button = grid.createEl('button', { text: icon, cls: icon === this.current ? "mod-cta" : "" });
        button.setAttribute('aria-label', label);
        button.title = label;
        button.addEventListener('click', () => { this.close(); this.set(icon); });
      }
      if (!grid.childElementCount) grid.createEl('small', { text: '可以在下方输入自定义图标。 / Enter a custom icon below.' });
    };
    search.addEventListener('input', render);
    render();
    const manual = this.contentEl.createEl('input', { type: 'text', placeholder: '自定义图标 / Custom icon', cls: 'linktree-wide-input' });
    manual.value = this.current;
    manual.setAttribute('aria-label', '自定义图标 / Custom icon');
    new Setting(this.contentEl)
      .addButton(button => button.setButtonText('移除图标 / Remove icon').onClick(() => { this.close(); this.set(''); }))
      .addButton(button => button.setButtonText('使用自定义图标 / Use custom icon').setCta().onClick(() => {
        const icon = manual.value.trim();
        if (!icon) {
          new Notice('请先输入图标。 / Enter an icon first.');
          return;
        }
        this.close();
        this.set(icon);
      }));
  }
  onClose(): void { this.contentEl.empty(); }
}
