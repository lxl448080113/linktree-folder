import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matches, parseQuery } from '../src/search.ts';

const note = { filename:'十月复盘',title:'十月 复盘',path:'项目/十月复盘.md',tags:['项目/进行中','复盘'],
  properties:{类型:['索引','归档'],状态:'完成'},parents:[],created:0,modified:0,pinned:false,unresolved:false,icon:'' };
const find = (query, content) => matches(note, parseQuery(query), content);

test('标题、路径和标签可以组合筛选', () => {
  assert.ok(find('file:"十月 复盘" path:项目 tag:#项目'));
  assert.equal(find('file:十一月'), false);
});

test('引号、OR 和排除项可组合使用', () => {
  assert.ok(find('file:十一月 OR file:"十月 复盘" -tag:已归档'));
  assert.equal(find('file:十月 -path:项目'), false);
});

test('属性匹配与正文搜索支持常用条件', () => {
  assert.ok(find('property:类型=索引'));
  assert.ok(find('property:状态'));
  assert.equal(find('property:类型=活跃'),false);
  assert.ok(find('content:"完成 验收"', '工作日志记录 完成 验收'));
  assert.equal(parseQuery('file:项目 tag:索引').usesContent,false);
});
