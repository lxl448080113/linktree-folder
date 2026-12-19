import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appendParent, linkTarget, removeParent, SerialOperations, wouldMakeCycle } from '../src/relationships.ts';

const resolve = value => {
  const link = linkTarget(value);
  return link ? (link.endsWith('.md') ? link : link + '.md') : null;
};

test('新增上级按顺序追加，保留原链接与未解析项', () => {
  const original = ['[[项目一|入口]]', '[[暂未建立]]', '[项目二](项目二.md)'];
  const next = appendParent(original, '项目三.md', '[[项目三]]', resolve);
  assert.deepEqual(next, [...original, '[[项目三]]']);
  assert.equal(original.length, 3);
});

test('把原来的单个文本转为列表，保留原文字', () => {
  assert.deepEqual(appendParent('[[笔记甲|原显示名]]', '笔记乙.md', '[[笔记乙]]', resolve, true),
    ['[[笔记甲|原显示名]]', '[[笔记乙]]']);
});

test('空属性可按偏好直接保存单个链接', () => {
  assert.deepEqual(appendParent(null, '笔记.md', '[[笔记]]', resolve), ['[[笔记]]']);
  assert.equal(appendParent('', '笔记.md', '[[笔记]]', resolve, true), '[[笔记]]');
});

test('已有上级的别名或 Markdown 链接不会被重复追加', () => {
  const original = ['[[上级|别名]]', '[[资料]]'];
  assert.strictEqual(appendParent(original, '上级.md', '[改名](上级.md)', resolve), original);
});

test('异常的单个属性值不会被悄悄覆盖', () => {
  assert.throws(() => appendParent({ foo: true }, '上级.md', '[[上级]]', resolve), /链接文本或列表/);
});

test('明确移除一个上级时，保留其他上级及格式', () => {
  assert.equal(removeParent(['[[甲]]', '[[乙|别名]]'], '甲.md', resolve, true), '[[乙|别名]]');
  assert.equal(removeParent('[[甲]]', '甲.md', resolve), undefined);
  assert.deepEqual(removeParent(['[[乙]]'], '甲.md', resolve), ['[[乙]]']);
});

test('识别双向链接和带百分号编码的 Markdown 链接', () => {
  assert.equal(linkTarget('[[父级#标题|别名]]'), '父级#标题');
  assert.equal(linkTarget('[引用](<查询%20记录.md>)'), '查询 记录.md');
  assert.equal(linkTarget('[网页](https://example.com)'), null);
  assert.equal(linkTarget('说明文字'), null);
});

test('判断真实祖先关系，覆盖多上级、过滤节点和自链接', async () => {
  const graph = { A: ['R'], B: ['A', 'Q'], C: ['B'], Q: [], R: [] };
  const read = async id => graph[id];
  assert.equal(await wouldMakeCycle('A', 'B', read), true);
  assert.equal(await wouldMakeCycle('A', 'C', read), true);
  assert.equal(await wouldMakeCycle('A', 'A', read), true);
  assert.equal(await wouldMakeCycle('B', 'R', read), false);
});

test('已有循环不会阻塞无关笔记的祖先检查', async () => {
  const graph = { A: ['B'], B: ['C'], C: ['A'] };
  let reads = 0;
  assert.equal(await wouldMakeCycle('X', 'A', async id => { reads++; return graph[id]; }), false);
  assert.equal(reads, 3);
});

test('串行写入能识别两次快速拖拽产生的潜在循环', async () => {
  const queue = new SerialOperations();
  const edges = { A: [], B: [] };
  const save = (child, parent) => queue.run(async () => {
    if (await wouldMakeCycle(child, parent, async x => edges[x])) throw new Error('循环');
    edges[child].push(parent);
  });
  const results = await Promise.allSettled([save('A', 'B'), save('B', 'A')]);
  assert.deepEqual(results.map(result => result.status), ['fulfilled', 'rejected']);
  assert.deepEqual(edges, { A: ['B'], B: [] });
  assert.equal(await queue.run(async () => '后续动作仍可执行'), '后续动作仍可执行');
});
