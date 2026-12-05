// AI 抖管家前端入口：左侧导航 + 按地址切换页面（#/dashboard 这种），刷新页面也停在原处

import { h, svg, closeDrawer } from './ui.js';
import { api } from './api.js';
import { resolveNiches } from './niches.js';
import * as home from './views/home.js';
import * as dashboard from './views/dashboard.js';
import * as radar from './views/radar.js';
import * as comments from './views/comments.js';
import * as avatar from './views/avatar.js';
import * as settings from './views/settings.js';
import * as review from './views/review.js';
import * as favorites from './views/favorites.js';

const ICONS = {
  home: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z"/></svg>',
  dashboard: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19V11M12 19V5M19 19v-6"/></svg>',
  radar: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></svg>',
  comments: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6.5h14v9H10l-4 3.5v-3.5H5z"/></svg>',
  avatar: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="9" r="3.5"/><path d="M5.5 19c1.2-3.2 3.6-4.8 6.5-4.8s5.3 1.6 6.5 4.8"/><path d="M18.5 4.5v3M17 6h3"/></svg>',
  review: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4.5h9l3 3V19.5H6z"/><path d="M9 11h6M9 14.5h6M9 7.5h3"/></svg>',
  favorites: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5h10v15l-5-3.5-5 3.5z"/></svg>',
  settings: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M5 12h14M5 17h14"/><circle cx="9" cy="7" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="8" cy="17" r="1.6"/></svg>',
};

// needs：这个页面依赖的官方能力。官方下线了就从导航里隐藏（代码保留，官方恢复后自动出现）
const PAGES = [
  { path: '/', key: 'home', label: '概览', view: home },
  { path: '/dashboard', key: 'dashboard', label: '作品看板', view: dashboard, needs: 'myWorks' },
  { path: '/review', key: 'review', label: '作品复盘', view: review, needs: 'review' },
  { path: '/favorites', key: 'favorites', label: '收藏灵感库', view: favorites, needs: 'favorites' },
  { path: '/radar', key: 'radar', label: '选题雷达', view: radar, needs: 'radar' },
  { path: '/comments', key: 'comments', label: '评论收件箱', view: comments, needs: 'comments' },
  { path: '/avatar', key: 'avatar', label: '分身工坊', view: avatar, needs: 'avatar' },
  { path: '/settings', key: 'settings', label: '连接与设置', view: settings },
];

const state = { profile: { niches: [], custom: [] }, niches: [], features: null };
const view = document.getElementById('view');
const nav = document.getElementById('nav');
const conn = document.getElementById('conn');

const available = (p) => !p.needs || !state.features || state.features[p.needs] !== false;

function buildNav() {
  nav.replaceChildren(
    ...PAGES.filter(available).map((p) => h('a', { class: 'nav-item', href: `#${p.path}`, dataset: { key: p.key } }, svg(ICONS[p.key]), h('span', {}, p.label))),
  );
}

async function loadCapabilities() {
  const r = await api('/api/capabilities');
  if (r.ok) state.features = r.data.features;
}

function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs = ''] = raw.split('?');
  return { path, params: new URLSearchParams(qs) };
}

async function route() {
  closeDrawer();
  const { path, params } = parseHash();
  const page = PAGES.find((p) => p.path === path) || PAGES[0];
  nav.querySelectorAll('.nav-item').forEach((a) => {
    const on = a.dataset.key === page.key;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  document.title = page.key === 'home' ? 'AI 抖管家' : `${page.label} · AI 抖管家`;
  const fresh = params.get('fresh') === '1';
  if (fresh) history.replaceState(null, '', `#${path}${[...params].filter(([k]) => k !== 'fresh').length ? `?${[...params].filter(([k]) => k !== 'fresh').map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}` : ''}`);
  view.scrollTo?.(0, 0);
  window.scrollTo(0, 0);
  await page.view.render(view, {
    params,
    fresh,
    niches: state.niches,
    profile: state.profile,
    features: state.features || {},
    onAuthChange: refreshConnection,
    onProfileChange: (p) => {
      state.profile = p;
      state.niches = resolveNiches(p);
    },
  });
  view.focus({ preventScroll: true });
}

async function refreshConnection() {
  const s = await api('/api/auth/status');
  const authed = s.ok && s.data.loggedIn && !s.data.reauthorizationRequired;
  conn.replaceChildren(
    h('span', { class: authed ? 'dot ok' : 'dot alert', 'aria-hidden': 'true' }),
    h('span', {}, !s.ok ? (s.error?.code === 'CLI_NOT_FOUND' ? '未安装官方 CLI' : '连接异常') : authed ? '已连接抖音' : '需要扫码登录'),
  );
  conn.setAttribute('href', '#/settings');
  conn.classList.toggle('alert', !authed);
}

async function loadProfile() {
  const r = await api('/api/profile');
  if (r.ok) {
    state.profile = r.data;
    state.niches = resolveNiches(r.data);
  }
}

window.addEventListener('hashchange', route);
await Promise.all([loadProfile(), refreshConnection(), loadCapabilities()]);
buildNav();
route();
