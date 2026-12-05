// 评论收件箱：看评论 → 勾选 → AI 按你的口吻起草 → 你改、你选 → 确认后发出
import { h, fill, add, loading, errorState, emptyState, toast, fmtDate, fmtCompact, confirmDialog, removedNotice } from '../ui.js';
import { api } from '../api.js';

const STATUS = {
  draft: ['草稿', ''],
  skipped: ['已跳过', ''],
  sending: ['发送中', 'warn'],
  sent: ['已提交', 'ok'],
  unknown: ['结果不确定', 'warn'],
  failed: ['发送失败', 'warn'],
};

export async function render(root, { params, features = {} }) {
  if (features.comments === false) {
    return fill(
      root,
      h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, '评论收件箱'))),
      h('section', { class: 'panel' }, removedNotice('官方下线了评论读取和回复', '抖音官方在 2026-12-04 的更新里删掉了评论相关的命令，所以评论收件箱暂时用不了。想让评论区自动回复，可以去「分身工坊」开通分身的"作品评论区"场景，由官方分身按你的人设回复。')),
      h('a', { class: 'notice action', href: '#/avatar' }, h('span', {}, h('strong', {}, '去分身工坊'), ' 让官方 AI 分身接管评论区回复'), h('span', { class: 'chev' }, '›')),
    );
  }
  const picker = h('div', { class: 'picker' }, loading());
  const main = h('div', { class: 'panel-body' });
  const engineLine = h('span', { class: 'muted' });

  fill(root, 
    h(
      'header',
      { class: 'page-head' },
      h('div', {}, h('h1', {}, '评论收件箱'), h('p', { class: 'muted' }, '勾选评论，让 AI 按你的口吻起草回复；你改好、选好，确认后才会发出。')),
      h('a', { class: 'btn', href: '#/settings?section=voice' }, '调整回复口吻'),
    ),
    h('div', { class: 'split' }, h('section', { class: 'panel side' }, h('header', { class: 'panel-head' }, h('h2', {}, '选一条作品')), picker), h('section', { class: 'panel grow' }, main)),
  );

  api('/api/ai/engines').then((r) => {
    if (!r.ok) return;
    const active = r.data.engines.find((e) => e.id === r.data.active);
    engineLine.textContent = active ? `起草用：${active.name}` : '没有可用的 AI，可以手写回复';
  });

  const [mine, tracked] = await Promise.all([api('/api/works/mine'), api('/api/works/tracked')]);
  const err = [mine, tracked].find((r) => !r.ok);
  if (err) return fill(picker, errorState(err.error));
  const works = [
    ...mine.data.works.map((w) => ({ ...w, group: '我的作品', own: true })),
    ...tracked.data.works.filter((w) => !w.missing && !mine.data.works.some((m) => m.id === w.id)).map((w) => ({ ...w, group: '追踪的作品（只能练习）', own: false })),
  ];
  if (!works.length) {
    fill(picker, emptyState('没有可看的作品', '你的作品公开后会出现在这里；也可以先在看板里追踪几条作品练习起草。', h('a', { class: 'btn', href: '#/dashboard' }, '去追踪作品')));
    fill(main, emptyState('选一条作品看评论', ''));
    return;
  }

  let current = params.get('work') && works.find((w) => w.id === params.get('work')) ? params.get('work') : works[0].id;
  const buttons = new Map();
  const groups = [...new Set(works.map((w) => w.group))];
  fill(picker, 
    ...groups.map((g) =>
      h(
        'div',
        { class: 'picker-group' },
        h('p', { class: 'picker-label' }, g),
        works.filter((w) => w.group === g).map((w) => {
          const b = h('button', { type: 'button', class: 'pick', onClick: () => select(w.id) }, h('span', { class: 'pick-title' }, w.title || w.id), h('span', { class: 'row-meta' }, `${w.comments ?? '—'} 条评论`));
          buttons.set(w.id, b);
          return b;
        }),
      ),
    ),
  );

  async function select(id) {
    current = id;
    buttons.forEach((b, k) => b.classList.toggle('on', k === id));
    fill(main, loading());
    const work = works.find((w) => w.id === id);
    const [cr, dr] = await Promise.all([api(`/api/works/${id}/comments`), api(`/api/replies?videoId=${id}`)]);
    if (current !== id) return;
    if (!cr.ok) return fill(main, errorState(cr.error, () => select(id)));
    const state = {
      work,
      canSend: Boolean(dr.ok && dr.data.canSend),
      comments: cr.data.comments.filter((c) => !c.isReply),
      cursor: cr.data.cursor,
      hasMore: cr.data.hasMore,
      total: cr.data.total,
      drafts: new Map((dr.ok ? dr.data.items : []).map((d) => [d.commentId, d])),
      picked: new Set(), // 勾选去起草的评论
      toSend: new Set(), // 勾选去发送的草稿
    };
    paint(state);
  }

  function paint(state) {
    const list = h('ul', { class: 'inbox' });
    const draftBtn = h('button', { class: 'btn primary' });
    const sendBtn = h('button', { class: 'btn primary' });
    const pickedCount = h('span', {});

    const refreshBars = () => {
      draftBtn.textContent = state.picked.size ? `AI 起草所选 ${state.picked.size} 条` : 'AI 起草（先勾选评论）';
      draftBtn.disabled = !state.picked.size;
      const sendable = [...state.toSend].filter((id) => canSendDraft(state, id));
      sendBtn.textContent = `发送所选 ${sendable.length} 条`;
      sendBtn.disabled = !sendable.length || !state.canSend;
      pickedCount.textContent = state.canSend ? '' : '这不是你的作品，只能练习起草，不能发送';
    };

    for (const c of state.comments) add(list, commentCard(state, c, refreshBars));

    draftBtn.addEventListener('click', async () => {
      const ids = [...state.picked].slice(0, 15);
      draftBtn.disabled = true;
      draftBtn.textContent = `AI 正在起草 ${ids.length} 条…（大约半分钟）`;
      const r = await api('/api/replies/draft', { method: 'POST', body: { videoId: state.work.id, commentIds: ids } });
      if (!r.ok) {
        toast(r.error?.message || '起草失败');
        return refreshBars();
      }
      for (const d of r.data.items) state.drafts.set(d.commentId, d);
      state.picked.clear();
      // 新起草的默认勾选发送，方便一次确认
      for (const id of ids) if (state.drafts.get(id)?.status === 'draft') state.toSend.add(id);
      toast(r.data.missing > 0 ? `起草好了，有 ${r.data.missing} 条 AI 没回，可以手写` : '起草好了，改一改再发');
      paint(state);
    });

    sendBtn.addEventListener('click', () => send(state));

    const selectAll = h('button', {
      class: 'btn small',
      onClick: () => {
        const undone = state.comments.filter((c) => !state.drafts.has(c.id));
        const all = undone.every((c) => state.picked.has(c.id));
        for (const c of undone) all ? state.picked.delete(c.id) : state.picked.add(c.id);
        paint(state);
      },
    }, '全选还没回的');

    fill(main, 
      h('header', { class: 'panel-head' }, h('h2', { class: 'clamp' }, state.work.title || '评论'), h('span', { class: 'muted' }, `共 ${state.total || state.comments.length} 条`)),
      !state.canSend && h('div', { class: 'notice' }, h('span', {}, h('strong', {}, '只能练习。'), ' 这条不是你的作品，可以试试 AI 起草的效果，但发送按钮是锁住的。')),
      h('div', { class: 'toolbar' }, selectAll, draftBtn, engineLine),
      state.comments.length ? list : emptyState('还没有评论', ''),
      state.hasMore && h('div', { class: 'more' }, h('button', { class: 'btn', onClick: () => loadMore(state) }, '加载更多评论')),
      h('div', { class: 'sendbar' }, pickedCount, sendBtn),
    );
    refreshBars();
  }

  async function loadMore(state) {
    const r = await api(`/api/works/${state.work.id}/comments?cursor=${state.cursor}`);
    if (!r.ok) return toast(r.error?.message || '加载失败');
    state.comments.push(...r.data.comments.filter((c) => !c.isReply && !state.comments.some((x) => x.id === c.id)));
    state.cursor = r.data.cursor;
    state.hasMore = r.data.hasMore;
    paint(state);
  }

  function canSendDraft(state, id) {
    const d = state.drafts.get(id);
    return Boolean(d && ['draft', 'failed'].includes(d.status) && d.draft && !(d.flags || []).some((f) => f.level === 'block'));
  }

  function commentCard(state, c, refreshBars) {
    const d = state.drafts.get(c.id);
    const li = h('li', { class: 'inbox-item' });
    const meta = [c.nickname, fmtDate(c.createdAt, true), c.likes ? `${fmtCompact(c.likes)} 赞` : null, c.replies ? `已有 ${c.replies} 条回复` : null].filter(Boolean).join(' · ');

    const head = h('div', { class: 'inbox-comment' });
    if (!d) {
      const box = h('input', { type: 'checkbox', class: 'check', 'aria-label': '勾选这条评论去起草', checked: state.picked.has(c.id) });
      box.addEventListener('change', () => {
        box.checked ? state.picked.add(c.id) : state.picked.delete(c.id);
        refreshBars();
      });
      add(head, box);
    } else add(head, h('span', { class: 'check-spacer' }));
    add(head, h('div', { class: 'grow' }, h('p', { class: 'comment-text' }, c.text || '（表情或图片评论）'), h('p', { class: 'row-meta' }, meta)));
    if (!d) add(head, h('button', { class: 'btn small', onClick: () => manual(state, c) }, '手写'));
    add(li, head);

    if (d) add(li, draftEditor(state, c, d, refreshBars));
    return li;
  }

  async function manual(state, c) {
    const r = await api(`/api/replies/${c.id}`, { method: 'PATCH', body: { create: true, videoId: state.work.id } });
    if (!r.ok) return toast(r.error?.message || '操作失败');
    state.drafts.set(c.id, r.data.item);
    paint(state);
    requestAnimationFrame(() => document.querySelector(`[data-draft="${c.id}"]`)?.focus());
  }

  function draftEditor(state, c, d, refreshBars) {
    const [label, tone] = STATUS[d.status] || [d.status, ''];
    const locked = ['sent', 'sending', 'unknown'].includes(d.status);
    const wrap = h('div', { class: `draft ${d.status}` });

    if (d.status === 'skipped') {
      add(wrap, 
        h('p', { class: 'muted' }, 'AI 建议跳过', d.skipReason ? `：${d.skipReason}` : ''),
        h('div', { class: 'actions' }, h('button', { class: 'btn small', onClick: () => patch(state, c.id, { status: 'draft' }) }, '还是要回')),
      );
      return wrap;
    }

    const area = h('textarea', { class: 'field draft-text', rows: 2, maxlength: '200', disabled: locked, 'aria-label': '回复内容', dataset: { draft: c.id } });
    area.value = d.draft || '';
    const counter = h('span', { class: 'muted small' }, `${[...area.value].length}/200`);
    area.addEventListener('input', () => {
      counter.textContent = `${[...area.value].length}/200`;
    });
    area.addEventListener('change', async () => {
      const r = await api(`/api/replies/${c.id}`, { method: 'PATCH', body: { draft: area.value } });
      if (!r.ok) return toast(r.error?.message || '保存失败');
      state.drafts.set(c.id, r.data.item);
      paint(state);
    });

    const sendBox = h('input', { type: 'checkbox', class: 'check', 'aria-label': '选中这条回复去发送', checked: state.toSend.has(c.id), disabled: locked || !state.canSend });
    sendBox.addEventListener('change', () => {
      sendBox.checked ? state.toSend.add(c.id) : state.toSend.delete(c.id);
      refreshBars();
    });

    add(wrap, 
      h('div', { class: 'draft-head' }, h('span', { class: 'draft-label' }, '回复'), h('span', { class: `tag ${tone}` }, label), d.engine && d.engine !== 'manual' ? h('span', { class: 'muted small' }, `${d.engine === 'codex' ? 'Codex' : 'Claude'} 起草`) : null, ...(d.flags || []).map((f) => h('span', { class: f.level === 'block' ? 'tag warn' : 'tag' }, f.level === 'block' ? `⛔ ${f.label}` : `⚠ ${f.label}`))),
      area,
      d.error && h('p', { class: 'alert small' }, d.error),
      h(
        'div',
        { class: 'draft-actions' },
        !locked && state.canSend ? h('label', { class: 'send-pick' }, sendBox, '发送这条') : null,
        counter,
        !locked && h('button', { class: 'btn small', onClick: () => patch(state, c.id, { status: 'skipped' }) }, '跳过'),
      ),
    );
    return wrap;
  }

  async function patch(state, id, body) {
    const r = await api(`/api/replies/${id}`, { method: 'PATCH', body });
    if (!r.ok) return toast(r.error?.message || '操作失败');
    state.drafts.set(id, r.data.item);
    if (body.status === 'skipped') state.toSend.delete(id);
    paint(state);
  }

  async function send(state) {
    const items = [...state.toSend].filter((id) => canSendDraft(state, id)).map((id) => ({ commentId: id, text: state.drafts.get(id).draft }));
    if (!items.length) return;
    const byId = new Map(state.comments.map((c) => [c.id, c]));
    const body = h(
      'div',
      {},
      h('p', {}, `会以你的抖音账号，在作品「${state.work.title || state.work.id}」下发出这 ${items.length} 条回复：`),
      h(
        'ol',
        { class: 'confirm-list' },
        items.map((it) => h('li', {}, h('p', { class: 'muted small' }, `回复 ${byId.get(it.commentId)?.nickname || '网友'}：${byId.get(it.commentId)?.text || ''}`), h('p', { class: 'confirm-reply' }, it.text))),
      ),
      h('p', { class: 'footnote' }, '发出后不能在这里撤回，要删除得去抖音 App 里操作。提交成功不代表马上公开，抖音会先审核。'),
    );
    const yes = await confirmDialog({ title: '确认发送回复', body, confirmLabel: `确认发送 ${items.length} 条` });
    if (!yes) return;
    toast('正在发送…');
    const r = await api('/api/replies/send', { method: 'POST', body: { confirm: true, items } });
    if (!r.ok) return toast(r.error?.message || '发送失败');
    const okN = r.data.results.filter((x) => x.ok).length;
    const bad = r.data.results.filter((x) => !x.ok);
    toast(bad.length ? `已提交 ${okN} 条，${bad.length} 条没发出：${bad[0].message}` : `已提交 ${okN} 条回复`);
    state.toSend.clear();
    select(state.work.id);
  }

  select(current);
}
