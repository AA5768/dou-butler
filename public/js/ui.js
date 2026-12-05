// 小工具：安全地建 DOM（不拼 innerHTML，抖音返回的标题评论都按纯文本处理）、格式化、抽屉面板

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'src' || k === 'href') {
      // 只放行 https 外链和本站相对地址
      const s = String(v);
      if (/^https:\/\//.test(s) || s.startsWith('/') || s.startsWith('#')) el.setAttribute(k, s);
    } else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, children);
  return el;
}

// 浏览器原生的 append / replaceChildren 会把 false、null 当成文字显示出来，
// 页面里一律用这两个：自动跳过空值、展开数组
export function fill(el, ...children) {
  el.replaceChildren();
  append(el, children);
  return el;
}

export function add(el, ...children) {
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function svg(markup) {
  // 仅用于本文件内置的静态图标，不接受外部数据
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  return t.content.firstChild;
}

export const fmtNum = (n) => (n === null || n === undefined || Number.isNaN(Number(n)) ? '—' : Number(n).toLocaleString('zh-CN'));

export function fmtCompact(n) {
  if (n === null || n === undefined) return '—';
  const x = Number(n);
  if (x >= 1e8) return `${(x / 1e8).toFixed(1).replace(/\.0$/, '')} 亿`;
  if (x >= 1e4) return `${(x / 1e4).toFixed(1).replace(/\.0$/, '')} 万`;
  return x.toLocaleString('zh-CN');
}

export function fmtDate(iso, withTime = false) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const opts = withTime
    ? { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }
    : { year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric', month: 'numeric', day: 'numeric' };
  return d.toLocaleString('zh-CN', opts);
}

export function fmtDuration(sec) {
  if (!sec && sec !== 0) return '';
  const m = Math.floor(sec / 60);
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function toast(message) {
  let box = document.getElementById('toast');
  if (!box) {
    box = h('div', { id: 'toast', role: 'status', 'aria-live': 'polite' });
    document.body.append(box);
  }
  box.textContent = message;
  box.classList.add('show');
  clearTimeout(box._t);
  box._t = setTimeout(() => box.classList.remove('show'), 2600);
}

export function emptyState(title, text, action) {
  return h('div', { class: 'empty' }, h('p', { class: 'empty-title' }, title), text && h('p', { class: 'muted' }, text), action);
}

export function errorState(error, retry) {
  const needLogin = error?.code === 'AUTH_REQUIRED';
  return h(
    'div',
    { class: 'empty error' },
    h('p', { class: 'empty-title' }, needLogin ? '需要重新扫码登录' : '没读到数据'),
    h('p', { class: 'muted' }, error?.message || '请稍后再试'),
    needLogin
      ? h('a', { class: 'btn primary', href: '#/settings' }, '去扫码')
      : retry && h('button', { class: 'btn', onClick: retry }, '重试'),
  );
}

export function removedNotice(title, text) {
  return h(
    'div',
    { class: 'empty removed' },
    h('p', { class: 'empty-title' }, title),
    h('p', { class: 'muted' }, text || '抖音官方在 2026-12-04 的更新里下线了这个能力，官方 CLI 已经不再提供。之后如果官方重新开放，这里会自动恢复。'),
  );
}

export function loading(text = '正在读取…') {
  return h('div', { class: 'loading' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), text);
}

// —— 确认对话框：返回 Promise<boolean> ——
export function confirmDialog({ title, body, confirmLabel = '确认', danger = false }) {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;
    const done = (v) => {
      scrim.remove();
      box.remove();
      document.removeEventListener('keydown', onKey, true);
      if (prevFocus && document.contains(prevFocus)) prevFocus.focus();
      resolve(v);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        done(false);
      }
    };
    const ok = h('button', { class: danger ? 'btn primary danger' : 'btn primary', onClick: () => done(true) }, confirmLabel);
    const box = h(
      'div',
      { class: 'modal', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title },
      h('h2', {}, title),
      h('div', { class: 'modal-body' }, body),
      h('div', { class: 'actions end' }, h('button', { class: 'btn', onClick: () => done(false) }, '再看看'), ok),
    );
    const scrim = h('div', { class: 'scrim show modal-scrim', onClick: () => done(false) });
    document.body.append(scrim, box);
    document.addEventListener('keydown', onKey, true);
    requestAnimationFrame(() => box.classList.add('show'));
    ok.focus();
  });
}

// —— 右侧抽屉 ——
let lastFocus = null;

export function openDrawer(title, body) {
  closeDrawer();
  lastFocus = document.activeElement;
  const panel = h(
    'aside',
    { class: 'drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h(
      'header',
      { class: 'drawer-head' },
      h('h2', {}, title),
      h('button', { class: 'icon-btn', 'aria-label': '关闭', onClick: closeDrawer }, '✕'),
    ),
    h('div', { class: 'drawer-body' }, body),
  );
  const scrim = h('div', { class: 'scrim', onClick: closeDrawer });
  document.body.append(scrim, panel);
  requestAnimationFrame(() => {
    scrim.classList.add('show');
    panel.classList.add('show');
    panel.querySelector('.icon-btn').focus();
  });
  return panel.querySelector('.drawer-body');
}

export function closeDrawer() {
  document.querySelectorAll('.drawer, .scrim').forEach((el) => el.remove());
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
  lastFocus = null;
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeDrawer();
});

// 极简 Markdown 渲染：标题、列表、引用、加粗。全部用 textContent 建节点，不拼 HTML
export function markdown(text) {
  const root = h('div', { class: 'md' });
  let list = null;
  const inline = (line) => {
    const out = [];
    const parts = String(line).split(/(\*\*[^*]+\*\*)/g);
    for (const p of parts) {
      if (/^\*\*[^*]+\*\*$/.test(p)) out.push(h('strong', {}, p.slice(2, -2)));
      else if (p) out.push(p);
    }
    return out;
  };
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trimEnd();
    const m = /^(\s*)([-*]|\d+[.、])\s+(.*)$/.exec(line);
    if (m) {
      if (!list) {
        list = h(/\d/.test(m[2]) ? 'ol' : 'ul', {});
        root.append(list);
      }
      list.append(h('li', {}, inline(m[3])));
      continue;
    }
    list = null;
    if (!line.trim()) continue;
    if (line.startsWith('### ')) root.append(h('h4', {}, inline(line.slice(4))));
    else if (line.startsWith('## ')) root.append(h('h3', {}, inline(line.slice(3))));
    else if (line.startsWith('# ')) root.append(h('h2', {}, inline(line.slice(2))));
    else if (line.startsWith('> ')) root.append(h('blockquote', {}, inline(line.slice(2))));
    else root.append(h('p', {}, inline(line)));
  }
  return root;
}
