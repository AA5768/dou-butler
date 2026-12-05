// 收藏灵感库：官方删掉了搜索，但"我的收藏"还在。你收藏的就是你觉得值得学的——
// 按你的赛道关键词自动归类，按收藏率排，看哪类内容最能让人收藏；还能让 AI 总结共同点。
import { h, fill, fmtCompact, fmtDate, loading, errorState, emptyState, toast, markdown, openDrawer } from '../ui.js';
import { api } from '../api.js';
import { statLine, metricLine } from '../works.js';
import { NICHES } from '../niches.js';

const SORTS = [['collectRate', '收藏率'], ['likes', '点赞'], ['newest', '最新']];
const memo = { niche: 'all', sort: 'collectRate' };

const rate = (w) => (w.likes ? (w.collects || 0) / w.likes : -1);

// 用赛道关键词匹配标题和文案，命中就归到这个赛道（可能同时属于几个）
function classify(w, pool) {
  const text = `${w.title || ''} ${w.caption || ''}`.toLowerCase().replace(/\s+/g, '');
  const hit = (k) => k && text.includes(String(k).toLowerCase().replace(/\s+/g, ''));
  return pool.filter((n) => [n.name, ...(n.keywords || []), ...(n.match || [])].some(hit)).map((n) => n.id);
}

function segmented(label, options, value, onChange) {
  const box = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': label });
  const paint = (v) =>
    fill(
      box,
      options.map(([id, text, count]) => {
        const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(id === v), class: id === v ? 'on' : '' }, text, count !== undefined && h('span', { class: 'count' }, String(count)));
        b.addEventListener('click', () => {
          paint(id);
          onChange(id);
        });
        return b;
      }),
    );
  paint(value);
  return box;
}

export async function render(root, { niches = [], fresh = false } = {}) {
  const list = h('div', { class: 'panel-body' }, loading());
  const filterBox = h('div', { class: 'filters' });
  const insightBox = h('div', { class: 'review' });
  const insightBtn = h('button', { class: 'btn' }, '让 AI 总结我收藏的共同点');

  fill(
    root,
    h(
      'header',
      { class: 'page-head' },
      h('div', {}, h('h1', {}, '收藏灵感库'), h('p', { class: 'muted' }, '你在抖音收藏的视频，就是你觉得值得学的。按赛道归类、按收藏率排，找出最能让人收藏的内容长什么样。')),
      h('a', { class: 'btn', href: '#/favorites?fresh=1' }, '刷新'),
    ),
    h('section', { class: 'panel' }, filterBox, list),
    h('section', { class: 'panel' }, h('header', { class: 'panel-head' }, h('h2', {}, 'AI 看规律'), h('span', { class: 'muted' }, '只看标题和数据，官方不提供别人作品的口播稿')), h('div', { class: 'actions' }, insightBtn), insightBox),
  );

  insightBtn.addEventListener('click', async () => {
    insightBtn.disabled = true;
    insightBtn.textContent = 'AI 正在看你的收藏，大约 30 秒…';
    fill(insightBox, loading());
    const r = await api('/api/favorites/insight', { method: 'POST' });
    insightBtn.disabled = false;
    insightBtn.textContent = '再总结一次';
    if (!r.ok) {
      toast(r.error?.message || '总结失败');
      return fill(insightBox, errorState(r.error));
    }
    fill(insightBox, h('p', { class: 'footnote' }, `${r.data.engine} 生成`), markdown(r.data.text));
  });

  const r = await api(`/api/favorites${fresh ? '?fresh=1' : ''}`);
  if (!r.ok) return fill(list, errorState(r.error, () => render(root, { niches, fresh: true })));
  const works = r.data.works;
  if (!works.length) {
    fill(filterBox);
    insightBtn.disabled = true;
    return fill(list, emptyState('还没有收藏', '在抖音里收藏几条你觉得做得好的视频，再回来看。'));
  }

  const pool = niches.length ? niches : NICHES;
  const tagged = works.map((w) => ({ ...w, niches: classify(w, pool) }));
  if (memo.niche !== 'all' && memo.niche !== 'none' && !pool.some((n) => n.id === memo.niche)) memo.niche = 'all';

  const nicheOpts = [
    ['all', '全部', tagged.length],
    ...pool.map((n) => [n.id, n.name, tagged.filter((w) => w.niches.includes(n.id)).length]).filter(([, , c]) => c > 0 || niches.length),
    ['none', '没归类', tagged.filter((w) => !w.niches.length).length],
  ];

  function paint() {
    let rows = tagged.filter((w) => memo.niche === 'all' || (memo.niche === 'none' ? !w.niches.length : w.niches.includes(memo.niche)));
    rows = [...rows].sort((a, b) => (memo.sort === 'likes' ? (b.likes || 0) - (a.likes || 0) : memo.sort === 'newest' ? String(b.createdAt).localeCompare(String(a.createdAt)) : rate(b) - rate(a)));
    if (!rows.length) return fill(list, emptyState('这个分类下没有收藏', niches.length ? '' : '在「设置」里选好你的赛道，归类会更准。'));
    const n = pool.find((x) => x.id === memo.niche);
    fill(
      list,
      h(
        'div',
        { class: 'rows' },
        rows.map((w) =>
          h(
            'button',
            { class: 'row work-row', type: 'button', onClick: () => openFavorite(w, pool) },
            h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, h('span', { class: 'clamp' }, w.title || w.caption || '（无标题）')), h('span', { class: 'row-meta' }, [fmtDate(w.createdAt), ...w.niches.map((id) => pool.find((x) => x.id === id)?.name)].filter(Boolean).join(' · '))),
            h('span', { class: 'row-side' }, statLine(w), metricLine(w, n?.metrics || ['collectRate', 'shareRate'])),
            h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'),
          ),
        ),
      ),
    );
  }

  fill(
    filterBox,
    h('div', { class: 'scroll-x' }, segmented('按赛道', nicheOpts, memo.niche, (v) => { memo.niche = v; paint(); })),
    segmented('排序', SORTS, memo.sort, (v) => { memo.sort = v; paint(); }),
    !niches.length && h('p', { class: 'footnote' }, h('a', { class: 'link', href: '#/settings' }, '设置你的赛道'), '后，只按你关心的方向归类。'),
  );
  paint();
}

function openFavorite(w, pool) {
  const body = openDrawer('收藏的作品', h('div', {}));
  fill(
    body,
    h('h3', { class: 'work-title clamp-4' }, w.title || '（无标题）'),
    w.caption && w.caption !== w.title && h('p', { class: 'muted pre' }, w.caption.slice(0, 400)),
    h('p', { class: 'muted' }, [fmtDate(w.createdAt, true), ...w.niches.map((id) => pool.find((x) => x.id === id)?.name)].filter(Boolean).join(' · ')),
    h('div', { class: 'stat-grid' }, [['点赞', w.likes], ['评论', w.comments], ['分享', w.shares], ['收藏', w.collects]].map(([k, v]) => h('div', {}, h('span', { class: 'muted' }, k), h('strong', {}, fmtCompact(v))))),
    h('p', { class: 'niche-metrics' }, '比率：', metricLine(w, ['collectRate', 'shareRate', 'commentRate'])),
    h('div', { class: 'actions' }, w.link && h('a', { class: 'btn primary', href: w.link, target: '_blank', rel: 'noopener noreferrer' }, '在抖音打开 ↗')),
  );
}
