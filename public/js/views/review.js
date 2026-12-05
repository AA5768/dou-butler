// 作品复盘：拿自己作品的口播全文 + 数据，交给你电脑上的 AI 复盘。结果存成 Markdown 文件。
import { h, fill, fmtCompact, fmtDate, loading, errorState, emptyState, toast, markdown } from '../ui.js';
import { api } from '../api.js';
import { metricLine } from '../works.js';

export async function render(root, { params }) {
  const picker = h('div', { class: 'picker' }, loading());
  const main = h('div', { class: 'panel-body' });
  fill(
    root,
    h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, '作品复盘'), h('p', { class: 'muted' }, '用官方转写的口播全文和作品数据，让你电脑上的 AI 帮你复盘：开头钩子、结构节奏、数据说明了什么、下期拍什么。'))),
    h('div', { class: 'split' }, h('section', { class: 'panel side' }, h('header', { class: 'panel-head' }, h('h2', {}, '我的作品')), picker), h('section', { class: 'panel grow' }, main)),
  );

  const [mine, eng] = await Promise.all([api('/api/works/mine'), api('/api/ai/engines')]);
  if (!mine.ok) return fill(picker, errorState(mine.error));
  const works = mine.data.works;
  if (!works.length) {
    fill(picker, emptyState('还没有公开作品', '官方只能复盘你自己的公开作品。'));
    return fill(main, emptyState('发布第一条作品后再来', ''));
  }
  const engineName = eng.ok ? eng.data.engines.find((e) => e.id === eng.data.active)?.name : null;

  let current = params.get('work') && works.some((w) => w.id === params.get('work')) ? params.get('work') : works[0].id;
  const buttons = new Map();
  fill(
    picker,
    works.map((w) => {
      const b = h('button', { type: 'button', class: 'pick', onClick: () => select(w.id) }, h('span', { class: 'pick-title' }, w.title || w.caption || w.id), h('span', { class: 'row-meta' }, `${fmtCompact(w.likes)} 赞 · ${fmtCompact(w.collects)} 收藏`));
      buttons.set(w.id, b);
      return b;
    }),
  );

  async function select(id) {
    current = id;
    buttons.forEach((b, k) => b.classList.toggle('on', k === id));
    const w = works.find((x) => x.id === id);
    const reviewBox = h('div', { class: 'review' }, loading('读取上次的复盘…'));
    const textBox = h('details', { class: 'transcript' }, h('summary', {}, '口播全文（官方转写）'), loading());
    const btn = h('button', { class: 'btn primary', disabled: !engineName }, engineName ? `用 ${engineName} 复盘这条` : '没有可用的 AI');
    fill(
      main,
      h('header', { class: 'panel-head' }, h('h2', { class: 'clamp' }, w.title || w.caption || '作品'), h('span', { class: 'muted' }, fmtDate(w.createdAt, true))),
      h('div', { class: 'stat-grid' }, [['点赞', w.likes], ['评论', w.comments], ['分享', w.shares], ['收藏', w.collects]].map(([k, v]) => h('div', {}, h('span', { class: 'muted' }, k), h('strong', {}, fmtCompact(v))))),
      h('p', { class: 'niche-metrics' }, '比率：', metricLine(w, ['collectRate', 'shareRate', 'commentRate'])),
      textBox,
      h('div', { class: 'actions' }, btn, !engineName && h('a', { class: 'link', href: '#/settings' }, '去设置 AI →')),
      reviewBox,
    );

    api(`/api/works/${id}/text`).then((r) => {
      if (current !== id) return;
      const t = r.ok ? r.data.text : '';
      fill(textBox, h('summary', {}, `口播全文（官方转写，${[...t].length} 字）`), t ? h('div', { class: 'prose' }, t.split('\n').filter((l) => l.trim()).map((l) => h('p', {}, l))) : h('p', { class: 'muted' }, r.ok ? '这条暂时没有文本' : r.error?.message));
    });

    api(`/api/reviews/${id}`).then((r) => {
      if (current !== id) return;
      fill(reviewBox, r.ok && r.data.text ? markdown(r.data.text) : h('p', { class: 'muted' }, '还没复盘过这条。点上面的按钮，大约半分钟到一分钟。'));
    });

    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = `${engineName} 正在复盘，大约 30～60 秒…`;
      fill(reviewBox, loading('AI 正在读口播稿、看数据…'));
      const r = await api(`/api/reviews/${id}`, { method: 'POST' });
      btn.disabled = false;
      btn.textContent = `重新复盘`;
      if (current !== id) return;
      if (!r.ok) {
        toast(r.error?.message || '复盘失败');
        return fill(reviewBox, errorState(r.error));
      }
      fill(reviewBox, markdown(r.data.text));
      toast('复盘好了，已保存到本机');
    });
  }
  select(current);
}
