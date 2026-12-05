import { h, fill, fmtNum, loading, errorState } from '../ui.js';
import { api } from '../api.js';

function greeting() {
  const hr = new Date().getHours();
  if (hr < 6) return '夜深了';
  if (hr < 11) return '早上好';
  if (hr < 14) return '中午好';
  if (hr < 18) return '下午好';
  return '晚上好';
}

export async function render(root, { niches = [], features = {} } = {}) {
  const hero = h('section', { class: 'hero' }, loading());
  const modules = h('section', { class: 'panel' }, h('header', { class: 'panel-head' }, h('h2', {}, '今天可以做')), h('div', { class: 'rows' }, loading()));
  const nicheNote = niches.length
    ? h('p', { class: 'niche-line' }, '我的赛道：', niches.map((n) => h('span', { class: 'tag' }, n.name)), h('a', { class: 'link', href: '#/settings' }, '调整'))
    : h('a', { class: 'notice action', href: '#/settings' }, h('span', {}, h('strong', {}, '第一步：选你的赛道。'), ' 母婴、财经、知识、带货、美妆、穿搭……选好后，看板和灵感库都按你的方向来。'), h('span', { class: 'chev' }, '›'));
  fill(root, hero, nicheNote, modules);

  const [mine, fav] = await Promise.all([features.myWorks === false ? null : api('/api/works/mine'), features.favorites === false ? null : api('/api/favorites')]);

  if (mine && !mine.ok) {
    fill(hero, errorState(mine.error, () => render(root, { niches, features })));
  } else {
    const t = mine?.data.totals || {};
    const n = mine?.data.works.length ?? 0;
    fill(
      hero,
      h(
        'div',
        { class: 'hero-text' },
        h('p', { class: 'muted' }, greeting()),
        h('h1', {}, n ? `你有 ${n} 条公开作品` : '欢迎使用 AI 抖管家'),
        n ? h('p', { class: 'hero-figures' }, h('span', {}, h('b', {}, fmtNum(t.likes)), ' 赞'), h('span', {}, h('b', {}, fmtNum(t.collects)), ' 收藏'), h('span', {}, h('b', {}, fmtNum(t.shares)), ' 分享'), h('span', {}, h('b', {}, fmtNum(t.comments)), ' 评论')) : h('p', { class: 'muted' }, '发布公开作品后，这里会显示作品合计数据。'),
      ),
    );
  }

  const item = (href, title, desc, status) =>
    h('a', { class: 'row', href }, h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, title), h('span', { class: 'row-meta' }, desc)), h('span', { class: 'row-side muted' }, status), h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'));

  const favN = fav?.ok ? fav.data.works.length : null;
  fill(
    modules.querySelector('.rows'),
    features.myWorks !== false && item('#/dashboard', '作品看板', '每条作品的数据、每天的趋势、收藏率和分享率', mine?.ok ? `${mine.data.works.length} 条作品` : ''),
    features.review !== false && item('#/review', '作品复盘', '用口播全文和数据，让 AI 帮你复盘、想下期选题', 'AI'),
    features.favorites !== false && item('#/favorites', '收藏灵感库', '你收藏的视频按赛道归类，看哪类最能让人收藏', favN !== null ? `${favN} 条收藏` : ''),
    features.radar !== false && item('#/radar', '选题雷达', '搜同领域作品，用官方 AI 解读拆爆款', ''),
    features.comments !== false && item('#/comments', '评论收件箱', 'AI 按你的口吻起草回复，你确认后才发出', ''),
    features.avatar !== false && item('#/avatar', '分身工坊', '让 AI 分身替你回评论、回私信', ''),
  );
}
