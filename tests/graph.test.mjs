import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaults, childOrder, normalizePreferences, renameOrders } from '../src/preferences.ts';
import { deletionPlan, findRoute, makeGraph, ordered, rankNote, reorder, visibleGraph } from '../src/graph.ts';

const note = (id, parents = [], plus = {}) => ({
  path: id, filename: id, title: id, parents, unresolved: false,
  tags: [], properties: {}, pinned: false, icon: '', created: 0, modified: 0, ...plus,
});

test('多上级在各分支可见，重复链接与自链接不重复渲染', () => {
  const g = makeGraph([note('A'), note('B'), note('C', ['A', 'A', 'C', 'B'])]);
  assert.deepEqual(g.parents.get('C'), ['A', 'B']);
  assert.deepEqual(g.children.get('A'), ['C']);
  assert.deepEqual(g.children.get('B'), ['C']);
  assert.deepEqual(g.roots, ['A', 'B']);
});

test('已有循环可从一级显示，定位时只走有限路径', () => {
  const g = makeGraph([note('A', ['B']), note('B', ['A']), note('C', ['B'])]);
  assert.deepEqual(g.roots, ['A']);
  assert.deepEqual(findRoute(g, 'C', null, false), ['A', 'B', 'C']);
});

test('定位可按所选上级切换路径', () => {
  const g = makeGraph([note('左'), note('右'), note('共享', ['左', '右']), note('孤立')]);
  assert.deepEqual(findRoute(g, '共享', '右', false), ['右', '共享']);
  assert.deepEqual(findRoute(g, '共享', '左', false), ['左', '共享']);
  assert.equal(findRoute(g, '孤立', null, false), null);
  assert.deepEqual(findRoute(g, '孤立', null, true), ['孤立']);
});

test('置顶、分支与叶子组依次显示，反向仅作用于组内', () => {
  const g = makeGraph([note('根'), note('A', ['根']), note('B', ['根']), note('C', ['根']),
    note('D', ['根']), note('Z', ['根'], {pinned: true}), note('下级一', ['C']), note('下级二', ['D'])]);
  const prefs = { ...defaults(), priority: 'branches', reverse: true };
  assert.deepEqual(ordered(g.children.get('根'), childOrder('根'), g, prefs), ['Z', 'D', 'C', 'B', 'A']);
});

test('自定义优先匹配标签、文本及任一列表项，缺项照常显示', () => {
  const g = makeGraph([note('A',[],{tags:['索引']}), note('B',[],{properties:{类型:' 项目 '}}),
    note('C',[],{properties:{类型:['其他','项目']}}), note('D',[],{tags:['索引/项目']}), note('E')]);
  const prefs = { ...defaults(), priority:'condition', priorityTag:'#索引', conditionField:'类型', conditionValue:'项目' };
  assert.deepEqual(['A','B','C','D','E'].map(id => rankNote(id,g,prefs)), [1,1,1,2,2]);
});

test('文件名、标题、创建与修改时间分别用于组内排序', () => {
  const g = makeGraph([note('A',[],{title:'乙',created:2,modified:1}), note('B',[],{title:'甲',created:1,modified:2})]);
  const sort = mode => ordered(['A','B'], 'roots', g, { ...defaults(), sort:mode });
  assert.deepEqual(sort('filename'), ['A','B']);
  assert.deepEqual(sort('title'), ['B','A']);
  assert.deepEqual(sort('created'), ['B','A']);
  assert.deepEqual(sort('modified'), ['A','B']);
});

test('新出现的目标也可正确接受之前或之后的手动移动', () => {
  const g = makeGraph(['A','B','C','D'].map(id => note(id)));
  const prefs = { ...defaults(), sort:'manual' };
  assert.deepEqual(reorder(['A','B','C','D'], ['A','B'], 'D', 'C', 'after', g, prefs), ['A','B','C','D']);
  assert.deepEqual(reorder(['A','B','C','D'], ['A','B'], 'B', 'D', 'after', g, prefs), ['A','C','D','B']);
});

test('手动排序只改变当前同级清单，跨优先组需要改优先级', () => {
  const g = makeGraph([note('P'), note('Q'), note('A',['P','Q']), note('B',['P','Q']), note('Z',['P'],{pinned:true})]);
  const prefs = { ...defaults(), sort:'manual', orders:{[childOrder('P')]:['A','B','Z'],[childOrder('Q')]:['A','B']} };
  const ids = g.children.get('P');
  assert.equal(reorder(ids, prefs.orders[childOrder('P')], 'A', 'Z', 'before', g, prefs), null);
  prefs.orders[childOrder('P')] = reorder(ids, prefs.orders[childOrder('P')], 'B', 'A', 'before', g, prefs);
  assert.deepEqual(ordered(ids, childOrder('P'), g, prefs), ['Z','B','A']);
  assert.deepEqual(ordered(g.children.get('Q'), childOrder('Q'), g, prefs), ['A','B']);
});

test('过滤只影响展示，排除子标签与路径均可生效', () => {
  const full = makeGraph([note('A'), note('B',['A'],{tags:['归档/旧']}), note('模板/C',['A'])]);
  const visible = visibleGraph(full, {...defaults(), omitTags:'归档', omitPaths:'模板/'});
  assert.deepEqual([...visible.notes.keys()], ['A']);
  assert.equal(rankNote('A',visible,{...defaults(),priority:'branches'}), 2);
  assert.deepEqual(full.children.get('A'), ['B','模板/C']);
});

test('包含标签和包含路径取并集', () => {
  const full = makeGraph([note('项目/A'), note('参考/B',[],{tags:['保留']}), note('C')]);
  const visible = visibleGraph(full,{...defaults(),includePaths:'项目/',includeTags:'#保留'});
  assert.deepEqual([...visible.notes.keys()], ['项目/A','参考/B']);
});

test('批量回收保留外部共享节点及其下级', () => {
  const full = makeGraph([note('A'),note('B'),note('共享',['A','B']),note('共享下级',['共享']),
    note('独有',['A']),note('独有下级',['独有'])]);
  const plan = deletionPlan(full,'A',new Set(full.notes.keys()));
  assert.deepEqual(new Set(plan.files), new Set(['A','独有','独有下级']));
  assert.deepEqual(new Set(plan.protected),new Set(['共享','共享下级']));
  assert.equal(plan.files.at(-1),'A');
});

test('隐藏的其他上级也会保护共享笔记，隐藏下级不会被批量回收', () => {
  const full = makeGraph([note('A'), note('B'), note('共享',['A','B']), note('隐藏',['A']), note('独有',['A'])]);
  const plan = deletionPlan(full,'A',new Set(['A','共享','独有']));
  assert.deepEqual(new Set(plan.files), new Set(['A','独有']));
  assert.deepEqual(plan.protected,['共享']);
});

test('共享根阻止整支回收，无法解析的上级保护其分支', () => {
  const full = makeGraph([note('A'),note('B'),note('共享',['A','B']),note('待解析',['A'],{unresolved:true}),note('下级',['待解析'])]);
  assert.equal(deletionPlan(full,'共享',new Set(full.notes.keys())).blockedRoot,true);
  assert.deepEqual(new Set(deletionPlan(full,'A',new Set(full.notes.keys())).protected),new Set(['共享','待解析','下级']));
});

test('重命名文件夹时同步顶层及每个父节点的手动顺序', () => {
  const next = renameOrders({ roots:['旧/A.md','旧文本.md'], 'note:旧/A.md':['旧/B.md','外.md'] },'旧','新');
  assert.deepEqual(next, { roots:['新/A.md','旧文本.md'], 'note:新/A.md':['新/B.md','外.md'] });
});

test('保留已保存的排序、优先级、手动顺序和只读属性别名', () => {
  const prefs = normalizePreferences({
    parentField: '父级', sort: 'manual', reverse: true, priority: 'condition',
    conditionField: '类型', conditionValue: '索引', orders: { roots: ['A'], 'note:父.md': ['B'] },
    fallbackPinField: 'original_pin', fallbackIconField: 'original_icon',
  });
  assert.equal(prefs.parentField, '父级');
  assert.equal(prefs.sort, 'manual');
  assert.equal(prefs.reverse, true);
  assert.equal(prefs.priority, 'condition');
  assert.equal(prefs.iconField, 'linktree_icon');
  assert.equal(prefs.fallbackPinField, 'original_pin');
  assert.equal(prefs.fallbackIconField, 'original_icon');
  assert.deepEqual(prefs.orders, { roots: ['A'], 'note:父.md': ['B'] });
});

test('约 1,200 篇合成笔记可建树，部分多上级分支不重复计数', () => {
  const fixture = Array.from({length:1209},(_, i) => note(String(i), i < 6 ? [] :
    i < 106 ? [String(i % 6)] : i % 12 === 0 ? [String(6 + i % 100),String(i % 6)] : [String(6 + i % 100)]));
  const g = makeGraph(fixture);
  assert.equal(g.notes.size,1209);
  assert.equal(g.roots.length,6);
  assert.ok([...g.parents.values()].some(ids => ids.length === 2));
  assert.equal(g.orphans.length,0);
});

test('反向的手动排序仍遵循拖拽落点，保留隐藏同级的顺序', () => {
  const g = makeGraph(['A', 'B', 'C', 'D'].map(id => note(id)));
  const prefs = { ...defaults(), sort: 'manual', reverse: true, orders: { roots: ['A', 'B', 'C'] } };
  prefs.orders.roots = reorder(['A', 'C', 'D'], prefs.orders.roots, 'A', 'D', 'before', g, prefs);
  assert.deepEqual(prefs.orders.roots, ['C', 'B', 'D', 'A']);
  assert.deepEqual(ordered(['A', 'C', 'D'], 'roots', g, prefs), ['A', 'D', 'C']);
  assert.deepEqual(ordered(['A', 'B', 'C', 'D'], 'roots', g, prefs), ['A', 'D', 'B', 'C']);
});

test('新建的明确顶层笔记没有下级时也可显示，追加上级后跟随关系', () => {
  const roots = new Set(['顶层']);
  assert.deepEqual(makeGraph([note('顶层')], roots).roots, ['顶层']);
  const graph = makeGraph([note('顶层', ['下级']), note('下级')], roots);
  assert.deepEqual(graph.roots, ['下级']);
  assert.deepEqual(graph.children.get('下级'), ['顶层']);
});

test('根节点位于已有循环时禁止整支回收', () => {
  const graph = makeGraph([note('A', ['B']), note('B', ['C']), note('C', ['A'])]);
  assert.deepEqual(deletionPlan(graph, 'A', new Set(['A', 'B'])), {
    files: [], protected: ['A'], blockedRoot: true,
  });
});
