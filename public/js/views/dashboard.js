// 作品看板：官方现在只提供"我的作品"列表（带赞、评论、分享、收藏），
// 账号粉丝数已经拿不到，所以用"作品合计"当账号整体表现，并且每天记一次快照画趋势。
import { h, fill, fmtNum, fmtCompact, fmtDate, loading, errorState, emptyState, openDrawer } from '../ui.js';
import { api } from '../api.js';
import { METRICS, fmtRate } from '../niches.js';
import { statLine, metricLine } from '../works.js';

const ALL_METRICS = ['collectRate', 'shareRate', 'commentRate'];
const today = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

// 把每条作品每天的快照加总成"每天的合计"
function dailyTotals(rows) {
  const byDate = new Map();
  for (const r of rows) {
    const t = byDate.get(r.date) || { date: r.date, likes: 0, comments: 0, shares: 0, collects: 0 };
    for (const k of ['likes', 'comments', 'shares', 'collects']) t[k] += r[k] || 0;
    byDate.set(r.date, t);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function figure(label, value, prev) {
  const d = typeof value === 'number' && typeof prev === 'number' ? value - prev : null;
  return h(
    'div',
    { class: 'figure' },
    h('span', { class: 'figure-label' }, label),
    h('strong', { class: 'figure-value' }, fmtNum(value)),
    d === null ? h('span', { class: 'figure-delta muted' }, '明天起显示变化') : h('span', { class: `figure-delta ${d > 0 ? 'up' : d < 0 ? 'down' : ''}` }, `${d > 0 ? '+' : ''}${fmtNum(d)} 较昨天`),
  );
}

export function sparkline(rows, key, label) {
  const values = rows.map((r) => r[key]).filter((v) => typeof v === 'number');
  if (values.length < 2) {
    return h('div', { class: 'spark-empty' }, h('span', {}, label), h('span', { class: 'muted' }, `已记录 ${values.length} 天，攒够 2 天出现趋势线`));
  }
  const W = 280, H = 64, pad = 4;
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [pad + (i * (W - 2 * pad)) / (values.length - 1), H - pad - ((v - min) / span) * (H - 2 * pad)]);
  const ns = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(ns, 'svg');
  s.setAttribute('viewBox', `0 0 ${W} ${H}`);
  s.setAttribute('class', 'spark');
  s.setAttribute('role', 'img');
  s.setAttribute('aria-label', `${label}：最近 ${values.length} 天从 ${fmtNum(values[0])} 到 ${fmtNum(values.at(-1))}`);
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' '));
  const dot = document.createElementNS(ns, 'circle');
  dot.setAttribute('cx', pts.at(-1)[0]);
  dot.setAttribute('cy', pts.at(-1)[1]);
  dot.setAttribute('r', 3);
  s.append(path, dot);
  return h('div', { class: 'spark-wrap' }, h('div', { class: 'spark-head' }, h('span', {}, label), h('span', { class: 'muted' }, `${rows[0].date.slice(5)} – ${rows.at(-1).date.slice(5)}`)), s);
}

export async function render(root, { fresh = false, niches = [], features = {} } = {}) {
  const q = fresh ? '?fresh=1' : '';
  const figuresBox = h('section', { class: 'panel' }, loading());
  const trendBox = h('section', { class: 'panel' }, loading());
  const listBox = h('div', { class: 'panel-body' }, loading());
  // 用第一个赛道的重点指标；没设赛道就三个都看
  const metrics = niches[0]?.metrics || ALL_METRICS;

  fill(
    root,
    h(
      'header',
      { class: 'page-head' },
      h('div', {}, h('h1', {}, '作品看板'), h('p', { class: 'muted' }, '你公开作品的数据，每天自动记一次快照，存在你自己的电脑上。')),
      h('a', { class: 'btn', href: '#/dashboard?fresh=1' }, '刷新数据'),
    ),
    figuresBox,
    trendBox,
    h('section', { class: 'panel' }, h('header', { class: 'panel-head' }, h('h2', {}, '每条作品'), h('span', { class: 'muted' }, niches[0] ? `按「${niches[0].name}」重点看 ${metrics.map((m) => METRICS[m].label).join('、')}` : '比率都以点赞为分母')), listBox),
  );

  const [mine, snaps] = await Promise.all([api(`/api/works/mine${q}`), api('/api/snapshots/works')]);
  if (!mine.ok) {
    fill(figuresBox, errorState(mine.error, () => render(root, { fresh: true, niches, features })));
    trendBox.remove();
    fill(listBox);
    return;
  }
  const works = mine.data.works;
  const totals = mine.data.totals || {};
  const days = dailyTotals(snaps.ok ? snaps.data.rows : []);
  const prev = [...days].reverse().find((d) => d.date < today());

  fill(
    figuresBox,
    h('header', { class: 'panel-head' }, h('h2', {}, `作品合计 · ${works.length} 条公开作品`), h('span', { class: 'muted' }, '粉丝数官方已不再提供')),
    h('div', { class: 'figures' }, figure('点赞', totals.likes, prev?.likes), figure('收藏', totals.collects, prev?.collects), figure('分享', totals.shares, prev?.shares), figure('评论', totals.comments, prev?.comments)),
    h('p', { class: 'footnote' }, `收藏率 ${fmtRate(totals.likes ? totals.collects / totals.likes : null)} · 分享率 ${fmtRate(totals.likes ? totals.shares / totals.likes : null)} · 评论率 ${fmtRate(totals.likes ? totals.comments / totals.likes : null)}。播放量、完播率、粉丝数去抖音创作者中心看。`),
  );
  fill(trendBox, h('header', { class: 'panel-head' }, h('h2', {}, '趋势')), h('div', { class: 'spark-grid' }, sparkline(days, 'likes', '点赞合计'), sparkline(days, 'collects', '收藏合计')));

  if (!works.length) {
    return fill(listBox, emptyState('还没有公开作品', '官方只列出公开作品，私密和定时中的作品不会出现。'));
  }
  fill(
    listBox,
    h(
      'div',
      { class: 'rows' },
      works.map((w) =>
        h(
          'button',
          { class: 'row work-row', type: 'button', onClick: () => openMyWork(w, snaps.ok ? snaps.data.rows.filter((r) => r.id === w.id) : [], metrics, features) },
          h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, h('span', { class: 'clamp' }, w.title || w.caption || '（无标题）')), h('span', { class: 'row-meta' }, fmtDate(w.createdAt, true))),
          h('span', { class: 'row-side' }, statLine(w), metricLine(w, metrics)),
          h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'),
        ),
      ),
    ),
  );
}

function openMyWork(w, rows, metrics, features) {
  const body = openDrawer('作品数据', h('div', {}));
  fill(
    body,
    h('h3', { class: 'work-title clamp-4' }, w.title || w.caption || '（无标题）'),
    h('p', { class: 'muted' }, fmtDate(w.createdAt, true)),
    h('div', { class: 'stat-grid' }, [['点赞', w.likes], ['评论', w.comments], ['分享', w.shares], ['收藏', w.collects]].map(([k, v]) => h('div', {}, h('span', { class: 'muted' }, k), h('strong', {}, fmtCompact(v))))),
    h('p', { class: 'niche-metrics' }, '比率：', metricLine(w, ALL_METRICS)),
    h('section', { class: 'drawer-section' }, h('h4', {}, '每天的变化'), h('div', { class: 'spark-grid one' }, sparkline(rows, 'likes', '点赞'), sparkline(rows, 'collects', '收藏'))),
    h(
      'div',
      { class: 'actions' },
      features.review !== false && h('a', { class: 'btn primary', href: `#/review?work=${w.id}` }, 'AI 复盘这条'),
      w.link && h('a', { class: 'btn', href: w.link, target: '_blank', rel: 'noopener noreferrer' }, '在抖音打开 ↗'),
    ),
  );
}
