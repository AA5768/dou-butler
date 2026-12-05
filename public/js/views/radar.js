import { h, fill, add, loading, errorState, emptyState, removedNotice } from '../ui.js';
import { api } from '../api.js';
import { workRow, openWorkDrawer } from '../works.js';
import { NICHES } from '../niches.js';

const TIMES = [['0', '不限时间'], ['1', '一天内'], ['7', '一周内'], ['180', '半年内']];
const SORTS = [['0', '综合'], ['1', '最多赞'], ['2', '最新']];

// 记住上次的搜索，切换页面再回来不丢
const memo = { keyword: '', time: '180', sort: '1', niche: null, works: [], cursor: null, searchId: null, hasMore: false };

function segmented(name, options, value, onChange) {
  const box = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': name });
  for (const [v, label] of options) {
    const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(v === value), class: v === value ? 'on' : '' }, label);
    b.addEventListener('click', () => {
      box.querySelectorAll('button').forEach((x) => {
        x.classList.remove('on');
        x.setAttribute('aria-checked', 'false');
      });
      b.classList.add('on');
      b.setAttribute('aria-checked', 'true');
      onChange(v);
    });
    add(box, b);
  }
  return box;
}

export async function render(root, { niches, autoSearch = false, features = {} }) {
  if (features.radar === false) {
    return fill(root, h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, '选题雷达'))), h('section', { class: 'panel' }, removedNotice('官方下线了作品搜索', '抖音官方在 2026-12-04 的更新里删掉了视频搜索和用户搜索，所以选题雷达暂时用不了。你设置的赛道和关键词都还保存着，官方重新开放后这里会自动恢复。')));
  }
  // 用户没选赛道时，展示全部预设，引导去设置
  const usingAll = !niches.length;
  const pool = usingAll ? NICHES : niches;
  if (!memo.niche || !pool.some((n) => n.id === memo.niche)) memo.niche = pool[0]?.id || null;

  const input = h('input', { class: 'field big', type: 'search', placeholder: '搜一个选题方向，或者点下面赛道里的推荐词', value: memo.keyword, 'aria-label': '关键词', maxlength: '50' });
  const results = h('div', { class: 'panel-body' });
  const history = h('div', { class: 'chips' });
  const keywordChips = h('div', { class: 'chips' });
  const tipLine = h('p', { class: 'footnote' });
  const more = h('button', { class: 'btn', hidden: true }, '加载更多');

  const nicheTabs = segmented('赛道', pool.map((n) => [n.id, n.name]), memo.niche, (v) => {
    memo.niche = v;
    paintKeywords();
  });

  fill(root, 
    h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, '选题雷达'), h('p', { class: 'muted' }, '看你的赛道最近什么作品火，点开看官方 AI 解读，好的加入追踪。'))),
    h(
      'section',
      { class: 'panel' },
      h('header', { class: 'panel-head' }, h('h2', {}, usingAll ? '按赛道找选题' : '我的赛道'), h('a', { class: 'link', href: '#/settings' }, usingAll ? '去设置我的赛道 →' : '调整赛道 →')),
      usingAll && h('p', { class: 'footnote' }, '你还没设置自己的赛道，这里先列出全部。设置后只显示你关心的方向。'),
      h('div', { class: 'scroll-x' }, nicheTabs),
      keywordChips,
      tipLine,
    ),
    h(
      'section',
      { class: 'panel' },
      h('form', { class: 'search-form', onSubmit: (e) => { e.preventDefault(); search(); } }, input, h('button', { class: 'btn primary', type: 'submit' }, '搜索')),
      h('div', { class: 'filters' }, segmented('时间', TIMES, memo.time, (v) => { memo.time = v; if (memo.keyword) search(); }), segmented('排序', SORTS, memo.sort, (v) => { memo.sort = v; if (memo.keyword) search(); })),
      history,
    ),
    h('section', { class: 'panel' }, results, h('div', { class: 'more' }, more)),
  );

  more.addEventListener('click', () => search(true));

  function paintKeywords() {
    const n = pool.find((x) => x.id === memo.niche);
    fill(keywordChips, 
      ...(n?.keywords || []).map((k) => h('button', { class: 'chip strong', type: 'button', onClick: () => { input.value = k; search(); } }, k)),
    );
    if (n && !n.keywords.length) add(keywordChips, h('span', { class: 'muted' }, '这个自定义赛道还没有关键词，去设置里加几个。'));
    tipLine.textContent = n?.tip || '';
  }
  paintKeywords();

  api('/api/radar/history').then((r) => {
    const list = r.ok ? r.data.keywords : [];
    if (!list.length) return;
    add(history, h('span', { class: 'muted' }, '最近搜过'), ...list.map((k) => h('button', { class: 'chip', type: 'button', onClick: () => { input.value = k; search(); } }, k)));
  });

  function paint() {
    if (!memo.works.length) {
      const widen = memo.keyword && memo.time !== '0'
        ? h('button', { class: 'btn primary', onClick: () => { memo.time = memo.time === '180' ? '0' : '180'; render(root, { niches, autoSearch: true }); } }, memo.time === '180' ? '不限时间再搜一次' : '放宽到半年内再搜')
        : null;
      fill(results, memo.keyword ? emptyState('没有搜到结果', '官方搜索对时间筛选比较严格，时间范围窄的时候常常搜不到。', widen) : emptyState('点一个推荐词，或者自己输入关键词', '按「最多赞」排序最能看出这个方向什么内容受欢迎。'));
      more.hidden = true;
      return;
    }
    const n = pool.find((x) => x.id === memo.niche);
    fill(results, 
      h('header', { class: 'panel-head' }, h('h2', {}, `「${memo.keyword}」`), h('span', { class: 'muted' }, `${memo.works.length} 条`)),
      h('div', { class: 'rows' }, memo.works.map((w) => workRow(w, { onOpen: (x) => openWorkDrawer(x, { niches, niche: usingAll ? null : memo.niche }), metrics: n?.metrics }))),
    );
    more.hidden = !memo.hasMore;
  }

  async function search(next = false) {
    const keyword = input.value.trim();
    if (!keyword) return input.focus();
    if (!next) {
      memo.keyword = keyword;
      memo.works = [];
      memo.cursor = null;
      memo.searchId = null;
      fill(results, loading('正在搜索…'));
    } else {
      more.disabled = true;
      more.textContent = '加载中…';
    }
    const params = new URLSearchParams({ keyword: memo.keyword, time: memo.time, sort: memo.sort });
    if (next && memo.cursor != null) params.set('cursor', memo.cursor);
    if (next && memo.searchId) params.set('searchId', memo.searchId);
    const r = await api(`/api/radar/search?${params}`);
    more.disabled = false;
    more.textContent = '加载更多';
    if (!r.ok) return fill(results, errorState(r.error, () => search(next)));
    const seen = new Set(memo.works.map((w) => w.id));
    memo.works.push(...r.data.works.filter((w) => !seen.has(w.id)));
    memo.cursor = r.data.cursor;
    memo.searchId = r.data.searchId;
    memo.hasMore = r.data.hasMore;
    paint();
  }

  paint();
  if (autoSearch && memo.keyword) search();
}
