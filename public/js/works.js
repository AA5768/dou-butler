// 作品行和作品详情抽屉：看板、雷达、评论页共用

import { h, fill, add, fmtCompact, fmtDate, fmtDuration, openDrawer, loading, errorState, toast } from './ui.js';
import { api } from './api.js';
import { METRICS, fmtRate } from './niches.js';

// 按赛道重点指标显示比率
export function metricLine(w, metrics = []) {
  return h(
    'span',
    { class: 'stats metrics' },
    metrics.map((key) => {
      const m = METRICS[key];
      const value = m ? m.calc(w) : null;
      // 数据不全（比如搜索结果只有点赞）时不显示，避免一排"—"
      return value === null ? null : h('span', { title: m.hint }, h('b', {}, fmtRate(value)), ` ${m.label}`);
    }),
  );
}

export function statLine(w) {
  const items = [
    ['赞', w.likes],
    ['评论', w.comments],
    ['分享', w.shares],
    ['收藏', w.collects],
  ].filter(([, v]) => v !== null && v !== undefined);
  return h('span', { class: 'stats' }, items.map(([k, v]) => h('span', {}, h('b', {}, fmtCompact(v)), ` ${k}`)));
}

export function workRow(w, { onOpen, extra, metrics, nicheName } = {}) {
  const meta = [w.author, fmtDate(w.createdAt), w.durationSec ? fmtDuration(w.durationSec) : null].filter(Boolean).join(' · ');
  return h(
    'button',
    { class: 'row work-row', type: 'button', onClick: () => onOpen(w) },
    w.cover ? h('img', { class: 'thumb', src: w.cover, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }) : h('span', { class: 'thumb placeholder', 'aria-hidden': 'true' }, '抖'),
    h(
      'span',
      { class: 'row-main' },
      h('span', { class: 'row-title' }, h('span', { class: 'clamp' }, w.title || '（无标题）'), w.missing && h('span', { class: 'tag warn' }, '查不到'), nicheName && h('span', { class: 'tag' }, nicheName)),
      h('span', { class: 'row-meta' }, meta),
    ),
    h('span', { class: 'row-side' }, statLine(w), metrics?.length ? metricLine(w, metrics) : null, extra),
    h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'),
  );
}

// tracked: 当前是否已追踪；onChange: 追踪状态或赛道变化后的回调
// niches: 用户的赛道列表；niche: 加入追踪时默认归到哪个赛道
export function openWorkDrawer(w, { tracked = false, onChange, niches = [], niche = null } = {}) {
  const body = openDrawer('作品详情', h('div', {}));
  let isTracked = tracked;
  let tag = w.niche || niche || '';

  const nicheSelect = niches.length
    ? h('select', { class: 'field small', 'aria-label': '归到赛道' }, h('option', { value: '' }, '不归类'), niches.map((n) => h('option', { value: n.id, selected: n.id === tag }, n.name)))
    : null;
  nicheSelect?.addEventListener('change', async () => {
    tag = nicheSelect.value;
    paintStats(w);
    if (!isTracked) return;
    const r = await api(`/api/works/tracked/${w.id}`, { method: 'PATCH', body: { niche: tag || null } });
    if (!r.ok) return toast(r.error?.message || '保存失败');
    toast('已更新赛道');
    onChange?.(true);
  });

  const trackBtn = h('button', { class: 'btn' });
  const paintTrack = () => {
    trackBtn.textContent = isTracked ? '取消追踪' : '加入追踪';
    trackBtn.classList.toggle('primary', !isTracked);
  };
  paintTrack();
  trackBtn.addEventListener('click', async () => {
    trackBtn.disabled = true;
    const r = isTracked
      ? await api(`/api/works/tracked/${w.id}`, { method: 'DELETE' })
      : await api('/api/works/tracked', { method: 'POST', body: { input: w.id, niche: tag || null, author: w.author || '' } });
    trackBtn.disabled = false;
    if (!r.ok) return toast(r.error?.message || '操作失败');
    isTracked = !isTracked;
    paintTrack();
    toast(isTracked ? '已加入追踪，每天会记录它的数据' : '已取消追踪');
    onChange?.(isTracked);
  });

  const aiBox = h('div', { class: 'ai-text' });
  const commentBox = h('div', {});

  const statsBox = h('div', {});
  function paintStats(x) {
    const n = niches.find((y) => y.id === tag);
    fill(statsBox, 
      h('div', { class: 'stat-grid' }, [
        ['点赞', x.likes],
        ['评论', x.comments],
        ['分享', x.shares],
        ['收藏', x.collects],
      ].map(([k, v]) => h('div', {}, h('span', { class: 'muted' }, k), h('strong', {}, fmtCompact(v))))),
      n && h('p', { class: 'niche-metrics' }, `按「${n.name}」赛道重点看：`, metricLine(x, n.metrics)),
    );
  }
  paintStats(w);
  // 搜索结果只带点赞数，打开时补齐完整数据
  if (w.comments === null || w.comments === undefined) {
    api(`/api/works/${w.id}`).then((r) => {
      if (r.ok && r.data.work) {
        Object.assign(w, { likes: r.data.work.likes ?? w.likes, comments: r.data.work.comments, shares: r.data.work.shares, collects: r.data.work.collects });
        paintStats(w);
      }
    });
  }

  add(body, 
    h('h3', { class: 'work-title clamp-4' }, w.title || '（无标题）'),
    h('p', { class: 'muted' }, [w.author, fmtDate(w.createdAt, true)].filter(Boolean).join(' · ')),
    statsBox,
    h(
      'div',
      { class: 'actions' },
      trackBtn,
      nicheSelect,
      w.link && h('a', { class: 'btn', href: w.link, target: '_blank', rel: 'noopener noreferrer' }, '在抖音打开 ↗'),
    ),
    h('section', { class: 'drawer-section' }, h('h4', {}, '官方 AI 解读'), aiBox),
    h('section', { class: 'drawer-section' }, h('h4', {}, '热门评论'), commentBox),
  );

  // AI 解读：搜索结果自带；否则单独请求
  if (w.aiText) add(aiBox, textBlock(w.aiText));
  else {
    add(aiBox, loading());
    api(`/api/works/${w.id}/text`).then((r) => {
      fill(aiBox, r.ok && r.data.text ? textBlock(r.data.text) : h('p', { class: 'muted' }, r.ok ? '这条作品没有 AI 解读' : r.error?.message));
    });
  }

  add(commentBox, loading());
  api(`/api/works/${w.id}/comments`).then((r) => {
    if (!r.ok) return fill(commentBox, errorState(r.error));
    const list = r.data.comments.slice(0, 5);
    fill(commentBox, 
      list.length ? h('ul', { class: 'comment-list' }, list.map(commentItem)) : h('p', { class: 'muted' }, '还没有评论'),
      h('a', { class: 'link', href: `#/comments?work=${w.id}` }, `在评论收件箱看全部 ${r.data.total || ''} 条 →`),
    );
  });
}

export function commentItem(c) {
  return h(
    'li',
    { class: 'comment' },
    h('p', {}, c.text),
    h('p', { class: 'row-meta' }, [c.nickname, fmtDate(c.createdAt, true), c.likes ? `${fmtCompact(c.likes)} 赞` : null, c.replies ? `${c.replies} 条回复` : null].filter(Boolean).join(' · ')),
  );
}

function textBlock(text) {
  // 保留原文换行，纯文本展示
  return h('div', { class: 'prose' }, text.split('\n').filter((l) => l.trim()).map((line) => h('p', {}, line)));
}
