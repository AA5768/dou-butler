import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractWorkId, resolveShortLink, mapWork } from '../src/douyin.js';

test('extractWorkId 认出各种粘贴形式', () => {
  assert.deepEqual(extractWorkId('7683680826248866019'), { id: '7683680826248866019' });
  assert.deepEqual(extractWorkId('https://www.douyin.com/video/7683680826248866019?x=1'), { id: '7683680826248866019' });
  assert.deepEqual(extractWorkId('https://www.douyin.com/user/self?modal_id=7683680826248866019'), { id: '7683680826248866019' });
  assert.deepEqual(extractWorkId('7.94 复制打开抖音，看看【xx的作品】好看 https://v.douyin.com/iAbC12_x/ abc@def'), { shortLink: 'https://v.douyin.com/iAbC12_x/' });
  assert.deepEqual(extractWorkId('hello'), {});
});

test('resolveShortLink 只请求 v.douyin.com，不跟随跳转', async () => {
  let called = null;
  const fakeFetch = async (url, opts) => {
    called = { url, redirect: opts.redirect };
    return { headers: new Map([['location', 'https://www.iesdouyin.com/share/video/7683680826248866019/?region=CN']]) };
  };
  assert.equal(await resolveShortLink('https://v.douyin.com/iAbC12_x/', fakeFetch), '7683680826248866019');
  assert.equal(called.redirect, 'manual');
  assert.equal(await resolveShortLink('https://evil.example/x', fakeFetch), null);
});

test('mapWork 兼容详情和搜索两种形状，丢弃非 https 图片', () => {
  const a = mapWork({ ItemInfo: { BaseInfo: { Id: '123456789', ItemTitle: 't' }, StatisticsInfo: { DiggCountI64: 5 } } });
  assert.equal(a.id, '123456789');
  assert.equal(a.likes, 5);
  assert.equal(a.comments, null);
  const b = mapWork({ item_id: '987654321', title: 's', cover: 'javascript:x', statistics: { digg_count: 7 } });
  assert.equal(b.likes, 7);
  assert.equal(b.cover, '');
  assert.equal(mapWork({ item_id: 'abc' }), null);
});
