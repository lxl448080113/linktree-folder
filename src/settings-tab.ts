import { Notice, PluginSettingTab, Setting } from 'obsidian';
import type { App, Plugin } from 'obsidian';
import { writableField } from './catalog.ts';
import { ICON_FIELD, PIN_FIELD } from './preferences.ts';
import type { Preferences, PriorityMode, SortMode } from './preferences.ts';

interface SettingsHost extends Plugin {
  preferences: Preferences;
  settingsEdited(): void;
}

export class LinkTreeSettings extends PluginSettingTab {
  constructor(app: App, private readonly host: SettingsHost) { super(app, host); }

  display(): void {
    const pane = this.containerEl;
    const prefs = this.host.preferences;
    pane.empty();

    new Setting(pane).setName('笔记属性 / Note properties').setHeading();
    this.text(pane, '上级关系属性 / Parent property', '保存笔记上级链接的 YAML 属性。 / YAML property that stores the parent links.', prefs.parentField, value => {
      if (!writableField(value) || value === prefs.iconField || value === PIN_FIELD) {
        new Notice('请选择有效的上级属性，并与图标、置顶属性分开。 / Use a valid parent property distinct from the icon and pin properties.');
        return;
      }
      prefs.parentField = value;
    }, '上级概念');
    this.text(pane, '显示标题属性 / Title property', '留空使用笔记文件名。 / Leave empty to use the file name.', prefs.titleField, value => { prefs.titleField = value; }, 'title');
    this.text(pane, '笔记图标属性 / Icon property', '保存笔记图标的字段。 / Property that stores the note icon.', prefs.iconField, value => {
      if (!writableField(value) || value === prefs.parentField || value === PIN_FIELD) {
        new Notice('请选择有效的图标属性，并与上级、置顶属性分开。 / Use a valid icon property distinct from the parent and pin properties.');
        return;
      }
      prefs.iconField = value;
    }, ICON_FIELD);
    this.toggle(pane, '命令选择器使用显示标题 / Use titles in the note picker', '选择上级笔记时显示自定义标题。 / Show custom titles when choosing a parent note.', 'useTitleInPicker');
    this.toggle(pane, '用双向链接保存上级 / Use wikilinks for parents', '开启后写入 [[笔记]]。关闭后写入 Markdown 链接。 / Use [[Note]] when on and Markdown links when off.', 'wikiLinks');
    this.toggle(pane, '只有一个上级时保存为文本 / Store a single parent as text', '新增第二个上级时会转换为列表，保留原有链接。 / Adding a second parent converts the value to a list and keeps the existing link.', 'singleParentAsText');

    new Setting(pane).setName('同级排序 / Sibling sorting').setHeading();
    new Setting(pane).setName('排序方式 / Sort by').addDropdown(dropdown => {
      dropdown.addOption('filename', '文件名 / File name').addOption('title', '笔记标题 / Note title')
        .addOption('created', '创建时间 / Date created').addOption('modified', '修改时间 / Date modified').addOption('manual', '手动排序 / Manual')
        .setValue(prefs.sort).onChange(value => { prefs.sort = value as SortMode; this.host.settingsEdited(); });
    });
    this.toggle(pane, '反向排序 / Reverse order', '反转各优先组内部的顺序，分组前后顺序固定。 / Reverse the order within each priority group.', 'reverse');
    new Setting(pane).setName('节点排序优先级 / Node priority').setDesc('手动置顶始终排在同级最前。 / Pinned notes always appear first among siblings.')
      .addDropdown(dropdown => dropdown.addOption('default', '默认 / Default')
        .addOption('branches', '分支优先 / Branches first').addOption('condition', '自定义条件优先 / Custom condition first')
        .setValue(prefs.priority).onChange(value => {
          prefs.priority = value as PriorityMode;
          this.host.settingsEdited();
          this.display();
        }));
    if (prefs.priority === 'condition') {
      this.text(pane, '优先标签 / Priority tag', '匹配一个完整标签，正文和属性标签都可用。 / Match one exact tag in the note body or properties.', prefs.priorityTag, value => { prefs.priorityTag = value; }, '#项目');
      this.text(pane, '优先属性名 / Priority property', '标签和属性条件满足任意一项即可。 / A note gets priority when either condition matches.', prefs.conditionField, value => { prefs.conditionField = value; }, '类型');
      this.text(pane, '优先属性值 / Priority value', '匹配完整文本，或列表内任一文本项。 / Match the full text or any text item in a list.', prefs.conditionValue, value => { prefs.conditionValue = value; }, '索引');
    }

    new Setting(pane).setName('显示与过滤 / Display and filters').setHeading();
    this.toggle(pane, '隐藏孤立笔记 / Hide isolated notes', '隐藏当前视图中没有上下级的笔记分组。 / Hide the group for notes with no visible parents or children.', 'hideOrphans');
    this.toggle(pane, '点击标题时展开或收起 / Toggle branches when opening a note', '点击标题同时打开笔记并切换分支。 / Clicking the title opens the note and toggles its branch.', 'expandOnClick');
    this.toggle(pane, '自动定位当前笔记 / Reveal the active note', '切换笔记时自动展开当前路径。 / Expand the path whenever you switch notes.', 'autoReveal');
    this.toggle(pane, '定位时收起其他分支 / Collapse other branches on reveal', '使用定位命令时聚焦当前路径。 / Focus the tree on the revealed path.', 'autoCollapse');
    this.toggle(pane, '将笔记属性提供给 CSS / Expose note properties to CSS', '添加用于自定义样式的 data-* 属性。 / Add data attributes for custom styles.', 'exposeProperties');
    this.area(pane, '排除路径 / Exclude paths', '每行一个路径前缀。 / Enter one path prefix per line.', 'omitPaths', '模板/');
    this.area(pane, '排除标签 / Exclude tags', '每行一个标签，连同其子标签一起隐藏。 / Enter one tag per line, including its nested tags.', 'omitTags', '#归档');
    this.area(pane, '包含路径 / Include paths', '每行一个路径前缀。路径和包含标签任一项匹配即可。 / Enter one path prefix per line. A path or an included tag can match.', 'includePaths', '项目/');
    this.area(pane, '包含标签 / Include tags', '每行一个完整标签。两项包含规则都留空时显示所有未被排除的笔记。 / Enter one exact tag per line. Empty include rules show all notes that pass the exclusion filters.', 'includeTags', '#在做');

    new Setting(pane).setName('标签高亮 / Tag highlights').setHeading();
    new Setting(pane).setName('添加高亮 / Add a highlight').setDesc('输入完整标签并按回车。 / Enter an exact tag and press Enter.')
      .addText(text => {
        text.setPlaceholder('#关注');
        text.inputEl.addEventListener('keydown', event => {
          if (event.key !== 'Enter' || event.isComposing) return;
          const tag = text.getValue().trim();
          if (!tag) return;
          prefs.highlights.push({ tag, color: '#7966cf', opacity: 0.28 });
          this.host.settingsEdited();
          this.display();
        });
      });
    for (const highlight of prefs.highlights) {
      new Setting(pane).setName(highlight.tag)
        .addColorPicker(picker => picker.setValue(highlight.color).onChange(color => {
          highlight.color = color; this.host.settingsEdited();
        }))
        .addSlider(slider => slider.setLimits(0.05, 0.85, 0.05).setValue(highlight.opacity).setDynamicTooltip()
          .onChange(value => { highlight.opacity = value; this.host.settingsEdited(); }))
        .addExtraButton(button => button.setIcon('trash').setTooltip('移除高亮 / Remove highlight').onClick(() => {
          prefs.highlights = prefs.highlights.filter(item => item !== highlight);
          this.host.settingsEdited();
          this.display();
        }));
    }
  }

  private text(
    pane: HTMLElement, name: string, hint: string, value: string, change: (text: string) => void, placeholder: string,
  ): void {
    new Setting(pane).setName(name).setDesc(hint).addText(text => {
      text.setValue(value).setPlaceholder(placeholder);
      text.inputEl.addEventListener('change', () => {
        change(text.getValue().trim());
        this.host.settingsEdited();
      });
    });
  }

  private area(
    pane: HTMLElement, name: string, hint: string,
    key: 'omitPaths' | 'omitTags' | 'includePaths' | 'includeTags', placeholder: string,
  ): void {
    new Setting(pane).setName(name).setDesc(hint).addTextArea(text => {
      text.setValue(this.host.preferences[key]).setPlaceholder(placeholder);
      text.inputEl.addEventListener('change', () => {
        this.host.preferences[key] = text.getValue();
        this.host.settingsEdited();
      });
    });
  }

  private toggle(pane: HTMLElement, name: string, hint: string, key: keyof Pick<Preferences,
    'wikiLinks' | 'singleParentAsText' | 'useTitleInPicker' | 'reverse' | 'hideOrphans' | 'expandOnClick'
    | 'autoReveal' | 'autoCollapse' | 'exposeProperties'>): void {
    new Setting(pane).setName(name).setDesc(hint).addToggle(toggle => {
      toggle.setValue(this.host.preferences[key]).onChange(value => {
        this.host.preferences[key] = value;
        this.host.settingsEdited();
      });
    });
  }
}
