// AI 抖管家本地服务：只监听本机 127.0.0.1，零第三方依赖。
// 启动：npm start  →  浏览器打开 http://127.0.0.1:5178

import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCli } from './cli.js';
import {
  dataHome,
  recordDailyAccountSnapshot,
  readAccountSnapshots,
  recordDailyWorkSnapshots,
  readWorkSnapshots,
  readTracked,
  addTracked,
  removeTracked,
  readRadarHistory,
  pushRadarKeyword,
  readProfile,
  writeProfile,
  setTrackedNiche,
  readVoice,
  writeVoice,
  readDrafts,
  upsertDrafts,
  updateDraft,
  readAvatarState,
  writeAvatarState,
  voiceDir,
  readReview,
  writeReview,
} from './store.js';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import { detectEngines, pickEngine, buildPrompt, parseDrafts, checkDraft, isBlocked, generateText, DEFAULT_VOICE, buildReviewPrompt, buildInsightPrompt } from './ai.js';

// 服务端也要知道预设赛道的中文名（给 AI 写提示词用）；和 public/js/niches.js 保持一致
const NICHE_NAMES = { finance: '财经', knowledge: '知识博主', ai: 'AI 科技', baby: '母婴', commerce: '带货', beauty: '美妆', fashion: '穿搭', food: '美食', life: '生活 Vlog' };
const REPLY_TEXT_OK = (x) => typeof x === 'string' && x.trim().length > 0 && [...x].length <= 200 && !/[\r\n\0]/.test(x);
const UNKNOWN_CODES = new Set(['REQUEST_TIMEOUT', 'REQUEST_CANCELED', 'WRITE_OUTCOME_UNKNOWN', 'CLI_TIMEOUT', 'NETWORK_ERROR']);
import {
  openApiData,
  commentData,
  mapAccount,
  mapWork,
  mapComment,
  worksFromVideoGet,
  extractWorkId,
  resolveShortLink,
} from './douyin.js';

export { mapAccount };

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUBLIC_DIR = path.join(ROOT, 'public');
const DEFAULT_PORT = 5178;
const CACHE_MS = 3 * 60 * 1000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  // 头像、封面来自抖音 CDN（https），其余资源只允许本机
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data: https:; style-src 'self'; script-src 'self'; connect-src 'self'; media-src 'self' blob: https:; frame-ancestors 'none'",
};

function send(res, status, body, headers = {}) {
  const isBuffer = Buffer.isBuffer(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Content-Type': isBuffer ? 'application/octet-stream' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(isBuffer ? body : JSON.stringify(body));
}

const ok = (data) => ({ status: 200, body: { ok: true, data } });
const fail = (status, code, message) => ({ status, body: { ok: false, error: { code, message } } });

// 把 CLI 的失败统一成页面能看懂的错误，并区分"需要登录"
// 官方下线或删掉的能力：给一句人话，而不是一串报错
const REMOVED_HINT = '抖音官方已经下线了这个能力（2026-12-04 起），暂时用不了。';
export function isRemovedCapability(result) {
  const e = result?.error || {};
  const msg = `${e.message || ''} ${result?.data?.err_msg || ''}`;
  return Number(result?.data?.err_no) === 28001056 || /已下线|不再支持调用/.test(msg) || (e.code === 'INVALID_ARGUMENT' && /unknown (command|flag)/i.test(msg));
}

function cliFailure(result, fallback = '调用抖音 CLI 失败') {
  if (isRemovedCapability(result)) return fail(410, 'CAPABILITY_REMOVED', REMOVED_HINT);
  const error = result?.error || {};
  const code = error.code || 'CLI_ERROR';
  const status = code === 'AUTH_REQUIRED' ? 401 : code === 'CLI_NOT_FOUND' ? 503 : 502;
  return fail(status, code, error.message || fallback);
}

async function readBody(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(new Error('bad json'));
      }
    });
    req.on('error', reject);
  });
}

function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// 按文件头判断音频格式，防止把别的文件当录音传上去
export function audioLooksLike(buf, format) {
  if (format === 'wav') return buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE';
  if (format === 'mp3') return buf.length > 3 && (buf.toString('ascii', 0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0));
  if (format === 'm4a') return buf.length > 12 && buf.toString('ascii', 4, 8) === 'ftyp';
  return false;
}

// 从错误信息里找出所有 https 链接（官方没写协议链接放在哪个字段，全部找出来展示）
export function extractLinks(obj, out = new Set()) {
  if (typeof obj === 'string') {
    for (const m of obj.matchAll(/https:\/\/[^\s"'<>，。）)]+/g)) out.add(m[0]);
  } else if (obj && typeof obj === 'object') {
    for (const v of Object.values(obj)) extractLinks(v, out);
  }
  return [...out].slice(0, 5);
}

export function createApp({
  cli = createCli(),
  home = dataHome(),
  port = DEFAULT_PORT,
  fetchImpl = fetch,
  ai = { detect: () => detectEngines(), generate: (engine, prompt) => generateText(engine, prompt) },
} = {}) {
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const login = { qrPath: null, expiresAt: null };
  const cache = new Map();

  // 命令还在、但服务端已经下线的功能（官方会先关接口、后删命令），运行时发现就记下来
  const removedAtRuntime = new Set();
  function noteRemoved(feature, result) {
    if (isRemovedCapability(result)) removedAtRuntime.add(feature);
    else if (result?.ok) removedAtRuntime.delete(feature);
  }

  // 草稿文件的读改写串行进行，避免两个请求同时改互相覆盖
  let lockChain = Promise.resolve();
  function withLock(fn) {
    const run = lockChain.then(fn, fn);
    lockChain = run.catch(() => {});
    return run;
  }

  async function myWorkIds(force = false) {
    const r = await cached('mine', () => cli.videoList(20), { force });
    if (!r.ok) return null;
    const data = openApiData(r) || {};
    const ids = new Set((data.ItemIds || []).map(String));
    for (const w of (data.AwemeList || []).map(mapWork).filter(Boolean)) ids.add(w.id);
    return ids;
  }

  // 从评论列表里找到指定的评论（最多翻 5 页、100 条），以服务端读到的原文为准，不信任前端传来的文字
  async function findComments(videoId, wanted) {
    const want = new Set(wanted);
    const found = new Map();
    // 先查缓存；有找不到的（比如刚来的新评论），再强制刷新查一遍
    for (const force of [false, true]) {
      let token = '0';
      for (let page = 0; page < 5 && found.size < want.size; page++) {
        const r = await cached(`comments:${videoId}:${token}`, () => cli.commentList(videoId, { pageSize: 20, pageToken: token }), { force });
        if (!r.ok) return { error: r };
        const data = commentData(r) || {};
        for (const c of (data.comments || []).map(mapComment)) if (want.has(c.id)) found.set(c.id, c);
        if (!data.has_more || data.cursor == null) break;
        token = String(data.cursor);
      }
      if (found.size === want.size) break;
    }
    return { comments: [...found.values()] };
  }

  // —— 分身相关 ——
  const SCENE_NAMES = { comment: '评论', format: 'AI 聊天', im_doppe_single_chat: '私聊' };
  // 遇到"需要同意协议"时，记住这次创建的参数，用户同意后原样继续（只存在内存里）
  const avatarPending = { create: null };

  function clearAvatarCache() {
    for (const k of [...cache.keys()]) if (k.startsWith('avatar:')) cache.delete(k);
  }

  // 判重：场景列表 + 在线人设。两项都确认为空才算"没有分身"；查不清就是 unknown
  async function avatarSnapshot(force = false) {
    const biz = await cached('avatar:biz', () => cli.avatarBizList(), { force });
    noteRemoved('avatar', biz);
    if (!biz.ok) return { error: biz };
    const b = openApiData(biz) || {};
    const external = new Set(b.ExternalBizIdList || []);
    const scenes = (b.BizIdList || []).map((id) => ({ id, name: SCENE_NAMES[id] || id, mode: external.has(id) ? '自己写代码定制' : '官方托管' }));
    const pr = await cached('avatar:profile', () => cli.avatarProfileGet(), { force });
    let profile = { known: false, text: '', hasConfig: false };
    if (pr.ok) {
      const d = openApiData(pr) || {};
      profile = { known: true, text: d.OnlineProfile || '', hasConfig: Boolean(d.OnlineConfigKey) };
    } else if (/record not found/i.test(`${pr.error?.message || ''} ${pr.data?.err_msg || ''}`)) {
      // 官方返回"找不到记录"就是还没有在线人设
      profile = { known: true, text: '', hasConfig: false };
    }
    let exists = 'unknown';
    if (scenes.length || profile.text || profile.hasConfig) exists = 'yes';
    else if (profile.known) exists = 'no';
    return { exists, scenes, profile: { text: profile.text, known: profile.known } };
  }

  async function runCreate(profile) {
    const r = await cli.avatarCreate({ profile: profile || undefined, confirmed: true });
    clearAvatarCache();
    if (r.error?.code === 'AGREEMENT_REQUIRED') {
      avatarPending.create = { profile: profile || '' };
      return {
        status: 409,
        body: {
          ok: false,
          error: { code: 'AGREEMENT_REQUIRED', message: '创建分身前，需要你先阅读并同意抖音的分身服务协议' },
          data: { links: extractLinks([r.error, r.data]) },
        },
      };
    }
    if (!r.ok) {
      if (UNKNOWN_CODES.has(r.error?.code)) {
        const snap = await avatarSnapshot(true);
        if (snap.exists === 'yes') return ok({ status: 'created', scenes: snap.scenes, message: '分身已经建好了' });
        return ok({ status: 'unknown', message: '创建请求发出去了，但暂时没确认是否成功。先别重复创建，稍后刷新状态看看' });
      }
      return cliFailure(r, '创建分身失败');
    }
    const snap = await avatarSnapshot(true);
    return ok({
      status: snap.exists === 'yes' ? 'created' : 'accepted',
      scenes: snap.scenes || [],
      message: profile ? '分身已建好' : '创建请求已受理，分身人设正在根据你的视频生成，过几分钟刷新看看',
    });
  }

  // 音色状态：只有 生成完成 + 有音色 + 资源和本次提交的一致，才算"新音色好了"
  async function voiceStatus(force = false) {
    const r = await cached('avatar:voice', () => cli.avatarVoiceQuery(), { force });
    const state = await readAvatarState({ home });
    if (!r.ok) return { state: 'unknown', message: '暂时查不到音色状态' };
    const d = openApiData(r) || r.data || {};
    const status = Number(d.generate_status ?? 0);
    const has = Boolean(d.has_avatar_voice);
    const matches = !state.voiceKey || d.resource_path === state.voiceKey;
    let s = 'none';
    if (status === 2 && has && matches) s = 'ready';
    else if (status === 3) s = 'failed';
    else if (status === 1 || status === 4 || (state.voiceKey && !matches)) s = 'generating';
    else if (has) s = 'ready';
    return { state: s, submittedAt: state.voiceSubmittedAt || null, hasUpload: Boolean(state.upload) };
  }

  async function cached(key, fn, { force = false } = {}) {
    const hit = cache.get(key);
    if (!force && hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    const value = await fn();
    if (value?.ok) cache.set(key, { at: Date.now(), value });
    return value;
  }

  // 防 DNS rebinding：只认本机地址的 Host 头。
  // 防跨站请求：写操作必须带自定义头（浏览器跨站发不了，除非我们回应 CORS，而我们从不回应）。
  function guard(req) {
    if (!allowedHosts.has(req.headers.host || '')) return '只接受本机访问';
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      if (req.headers['x-dou-butler'] !== '1') return '缺少请求标记';
      const origin = req.headers.origin;
      if (origin && !allowedHosts.has(origin.replace(/^https?:\/\//, ''))) return '跨站请求被拒绝';
    }
    return null;
  }

  async function getWorkDetail(id, force) {
    const r = await cached(`video:${id}`, () => cli.videoGet(id), { force });
    if (!r.ok) return { error: r };
    return { work: worksFromVideoGet(r)[0] || null };
  }

  const routes = [
    // 当前官方 CLI 还支持哪些功能：页面据此显示或隐藏功能
    ['GET', '/api/capabilities', async () => {
      const cap = await cli.capabilities();
      const c = cap.commands || {};
      const features = {
          accountStats: Boolean(c['user profile']),
          myWorks: Boolean(c['video list']),
          workStats: Boolean(c['video get']),
          workText: Boolean(c['video text']),
          radar: Boolean(c['search video']),
          comments: Boolean(c['comment list']),
          replies: Boolean(c['comment reply']),
          avatar: Boolean(c['avatar biz list']),
          avatarCreate: Boolean(c['avatar create']),
          voice: Boolean(c['avatar voice create']),
          favorites: Boolean(c['user favorites']),
          review: Boolean(c['video text']),
      };
      for (const f of removedAtRuntime) features[f] = false;
      return ok({ cliVersion: cap.version, features });
    }],

    ['GET', '/api/health', async () => {
      const v = await cli.version();
      return ok({ cliFound: Boolean(cli.cliPath), cliVersion: v.ok ? v.data.version : null, dataHome: home });
    }],

    ['GET', '/api/auth/status', async () => {
      const r = await cli.authStatus();
      if (!r.ok) return cliFailure(r);
      const d = r.data || {};
      return ok({
        loggedIn: Boolean(d.logged_in),
        expiresAt: d.expires_at || null,
        tokenExpired: Boolean(d.token_expired),
        reauthorizationRequired: Boolean(d.reauthorization_required),
        missingScopes: Array.isArray(d.missing_scopes) ? d.missing_scopes.length : 0,
      });
    }],

    ['POST', '/api/auth/login/begin', async () => {
      const r = await cli.loginBegin();
      if (!r.ok) return cliFailure(r);
      const d = r.data || {};
      if (d.status === 'pending' && d.qr_image_path) {
        login.qrPath = d.qr_image_path;
        login.expiresAt = d.expires_at || null;
        return ok({
          status: 'pending',
          expiresAt: login.expiresAt,
          retryAfterSeconds: Number(d.retry_after_seconds ?? 2),
          qrUrl: `/api/auth/qr?t=${Date.now()}`,
        });
      }
      login.qrPath = null;
      return ok({ status: d.status || 'unknown' });
    }],

    ['GET', '/api/auth/qr', async () => {
      // 只发 CLI 刚生成的那张二维码，不接受任意路径
      const p = login.qrPath;
      if (!p || !/^douyin-login-[\w-]+\.png$/.test(path.basename(p))) return fail(404, 'NO_QR', '没有待扫的二维码');
      try {
        return { status: 200, raw: await readFile(p), headers: { 'Content-Type': 'image/png' } };
      } catch {
        return fail(404, 'NO_QR', '二维码已失效，请重新获取');
      }
    }],

    ['POST', '/api/auth/login/complete', async () => {
      const r = await cli.loginComplete();
      if (!r.ok) return cliFailure(r);
      const d = r.data || {};
      if (d.status === 'success') {
        login.qrPath = null;
        cache.clear();
      }
      return ok({ status: d.status || 'unknown', retryAfterSeconds: Number(d.retry_after_seconds ?? 2), expiresAt: d.expires_at || null });
    }],

    ['GET', '/api/me', async ({ query }) => {
      const r = await cached('me', () => cli.userProfile(), { force: query.get('fresh') === '1' });
      noteRemoved('accountStats', r);
      if (!r.ok) return cliFailure(r);
      const data = openApiData(r);
      if (!data?.UserInfo) return fail(502, 'BAD_RESPONSE', '没读到账号资料');
      const account = mapAccount(data.UserInfo);
      let snapshot = null;
      try {
        snapshot = await recordDailyAccountSnapshot(account, { home });
      } catch {
        snapshot = { written: false, error: '快照写入失败' };
      }
      return ok({ account, snapshot });
    }],

    ['GET', '/api/snapshots/account', async () => ok({ rows: await readAccountSnapshots({ home }) })],

    // 我的作品：官方接口目前只列公开作品
    ['GET', '/api/works/mine', async ({ query }) => {
      const force = query.get('fresh') === '1';
      const r = await cached('mine', () => cli.videoList(20), { force });
      if (!r.ok) return cliFailure(r);
      const data = openApiData(r) || {};
      let works = (data.AwemeList || []).map(mapWork).filter(Boolean);
      const ids = (data.ItemIds || []).map(String);
      // 列表只给了 ID 时，逐条查详情（最多 20 条）
      if (!works.length && ids.length) {
        for (const id of ids.slice(0, 20)) {
          const d = await getWorkDetail(id, force);
          // 作品详情被官方下线时，至少把作品 ID 列出来
          works.push(d.work || { id, title: '', likes: null, comments: null, shares: null, collects: null });
        }
      }
      // 列表本身不带互动数据时，用详情补齐
      if (works.length && works.every((w) => w.likes === null)) {
        works = await Promise.all(works.map(async (w) => ({ ...w, ...((await getWorkDetail(w.id, force)).work || {}) })));
      }
      await recordDailyWorkSnapshots(works, { home }).catch(() => {});
      const sum = (k) => (works.some((w) => typeof w[k] === 'number') ? works.reduce((a, w) => a + (w[k] || 0), 0) : null);
      return ok({ works, total: works.length, totals: { likes: sum('likes'), comments: sum('comments'), shares: sum('shares'), collects: sum('collects') } });
    }],

    ['GET', '/api/works/tracked', async ({ query }) => {
      const force = query.get('fresh') === '1';
      const tracked = await readTracked({ home });
      const works = [];
      for (const t of tracked) {
        const d = await getWorkDetail(t.id, force);
        if (d.error?.error?.code === 'AUTH_REQUIRED') return cliFailure(d.error);
        const meta = { addedAt: t.addedAt, niche: t.niche || null };
        works.push(d.work ? { ...d.work, author: d.work.author || t.author || '', ...meta } : { id: t.id, title: t.title, author: t.author, ...meta, missing: true });
      }
      await recordDailyWorkSnapshots(works.filter((w) => !w.missing), { home }).catch(() => {});
      return ok({ works });
    }],

    ['POST', '/api/works/tracked', async ({ req }) => {
      let body;
      try {
        body = await readBody(req);
      } catch {
        return fail(400, 'BAD_REQUEST', '请求格式不对');
      }
      const parsed = extractWorkId(body.input);
      let id = parsed.id;
      if (!id && parsed.shortLink) id = await resolveShortLink(parsed.shortLink, fetchImpl);
      if (!id) return fail(400, 'BAD_INPUT', '没认出作品链接或 ID。可以粘贴抖音分享链接、网页地址，或纯数字 ID。');
      const d = await getWorkDetail(id, true);
      if (d.error) return cliFailure(d.error);
      if (!d.work) return fail(404, 'NOT_FOUND', '这条作品查不到（可能未公开或已删除）');
      // 详情接口不带作者名；从搜索结果加入时，前端会顺带传过来（只当显示文字用）
      const author = d.work.author || (typeof body.author === 'string' ? body.author.slice(0, 30) : '');
      const res = await addTracked({ ...d.work, author, niche: body.niche }, { home });
      if (!res.added && res.reason === 'full') return fail(400, 'FULL', '最多追踪 30 条作品，先移除几条吧');
      return ok({ added: res.added, work: d.work });
    }],

    ['PATCH', /^\/api\/works\/tracked\/(\d{6,25})$/, async ({ req, params }) => {
      let body;
      try {
        body = await readBody(req);
      } catch {
        return fail(400, 'BAD_REQUEST', '请求格式不对');
      }
      const res = await setTrackedNiche(params[0], body.niche || null, { home });
      return res.updated ? ok(res) : fail(400, 'BAD_INPUT', '赛道标签不合法');
    }],

    ['GET', '/api/profile', async () => ok(await readProfile({ home }))],

    ['PUT', '/api/profile', async ({ req }) => {
      let body;
      try {
        body = await readBody(req);
      } catch {
        return fail(400, 'BAD_REQUEST', '请求格式不对');
      }
      return ok(await writeProfile(body, { home }));
    }],

    ['DELETE', /^\/api\/works\/tracked\/(\d{6,25})$/, async ({ params }) => {
      const res = await removeTracked(params[0], { home });
      return ok(res);
    }],

    ['GET', /^\/api\/works\/(\d{6,25})$/, async ({ params }) => {
      const d = await getWorkDetail(params[0]);
      if (d.error) return cliFailure(d.error);
      if (!d.work) return fail(404, 'NOT_FOUND', '这条作品查不到（可能未公开或已删除）');
      return ok({ work: d.work });
    }],

    ['GET', /^\/api\/works\/(\d{6,25})\/comments$/, async ({ params, query }) => {
      const pageToken = /^\d{1,25}$/.test(query.get('cursor') || '') ? query.get('cursor') : '0';
      const r = await cached(`comments:${params[0]}:${pageToken}`, () => cli.commentList(params[0], { pageSize: 20, pageToken }));
      if (!r.ok) return cliFailure(r);
      const data = commentData(r) || {};
      return ok({
        comments: (data.comments || []).map(mapComment),
        total: Number(data.total ?? 0),
        cursor: data.cursor != null ? String(data.cursor) : null,
        hasMore: Boolean(data.has_more),
      });
    }],

    ['GET', /^\/api\/works\/(\d{6,25})\/text$/, async ({ params }) => {
      const r = await cached(`text:${params[0]}`, () => cli.videoText(params[0]));
      if (!r.ok) return cliFailure(r);
      const data = openApiData(r) || {};
      return ok({ text: typeof data.high_quality_text === 'string' ? data.high_quality_text : '' });
    }],

    ['GET', '/api/radar/search', async ({ query }) => {
      const keyword = (query.get('keyword') || '').trim();
      if (!keyword || keyword.length > 50) return fail(400, 'BAD_INPUT', '关键词要在 1 到 50 个字之间');
      const pick = (name, allowed) => (allowed.includes(query.get(name)) ? Number(query.get(name)) : undefined);
      const params = {
        keyword,
        count: 10,
        publishTime: pick('time', ['0', '1', '7', '180']),
        sortType: pick('sort', ['0', '1', '2']),
        cursor: /^\d{1,6}$/.test(query.get('cursor') || '') ? Number(query.get('cursor')) : undefined,
        searchId: /^[A-Za-z0-9_-]{1,128}$/.test(query.get('searchId') || '') ? query.get('searchId') : undefined,
      };
      const key = `search:${JSON.stringify(params)}`;
      const r = await cached(key, () => cli.searchVideo(params));
      if (!r.ok) return cliFailure(r);
      const data = openApiData(r) || {};
      if (!params.cursor) await pushRadarKeyword(keyword, { home }).catch(() => {});
      return ok({
        works: (data.video_list || []).map(mapWork).filter(Boolean),
        cursor: data.cursor ?? null,
        hasMore: Boolean(data.has_more),
        searchId: data.search_id || null,
      });
    }],

    ['GET', '/api/radar/history', async () => ok({ keywords: await readRadarHistory({ home }) })],

    // —— 回复口吻 & AI 引擎 ——
    ['GET', '/api/voice', async () => ok(await readVoice(DEFAULT_VOICE, { home }))],

    ['PUT', '/api/voice', async ({ req }) => {
      let body;
      try {
        body = await readBody(req);
      } catch {
        return fail(400, 'BAD_REQUEST', '请求格式不对');
      }
      return ok(await writeVoice(body, DEFAULT_VOICE, { home }));
    }],

    ['GET', '/api/ai/engines', async () => {
      const voice = await readVoice(DEFAULT_VOICE, { home });
      const engines = ai.detect();
      const picked = pickEngine(voice.engine, engines);
      return ok({
        choice: voice.engine,
        active: picked ? picked.id : null,
        engines: engines.map(({ id, name, available, note }) => ({ id, name, available, note })),
      });
    }],

    // —— 回复草稿 ——
    ['GET', '/api/replies', async ({ query }) => {
      const videoId = query.get('videoId');
      const items = await readDrafts({ home });
      const list = videoId ? items.filter((x) => x.videoId === videoId) : items.slice(-100);
      const mine = await myWorkIds();
      return ok({ items: list, canSend: videoId ? Boolean(mine?.has(videoId)) : null });
    }],

    ['POST', '/api/replies/draft', async ({ req }) => {
      let body;
      try {
        body = await readBody(req);
      } catch {
        return fail(400, 'BAD_REQUEST', '请求格式不对');
      }
      const videoId = String(body.videoId || '');
      const ids = Array.isArray(body.commentIds) ? [...new Set(body.commentIds.map(String).filter((x) => /^\d{6,25}$/.test(x)))] : [];
      if (!/^\d{6,25}$/.test(videoId) || !ids.length) return fail(400, 'BAD_INPUT', '先勾选要回复的评论');
      if (ids.length > 15) return fail(400, 'TOO_MANY', '一次最多起草 15 条');

      const voice = await readVoice(DEFAULT_VOICE, { home });
      const engine = pickEngine(voice.engine, ai.detect());
      if (!engine) return fail(400, 'NO_ENGINE', '没有可用的 AI。可以在「设置 → 回复口吻」里选 Codex 或 Claude Code，或者直接手写回复。');

      const found = await findComments(videoId, ids);
      if (found.error) return cliFailure(found.error);
      if (!found.comments.length) return fail(404, 'NOT_FOUND', '没找到这些评论，刷新一下再试');

      const detail = await getWorkDetail(videoId);
      const meR = await cached('me', () => cli.userProfile());
      const account = meR.ok && openApiData(meR)?.UserInfo ? mapAccount(openApiData(meR).UserInfo) : null;
      const profile = await readProfile({ home });
      const niches = [...profile.niches.map((id) => NICHE_NAMES[id]).filter(Boolean), ...profile.custom.map((c) => c.name)];

      const prompt = buildPrompt({ voice, account, niches, work: detail.work, comments: found.comments });
      const gen = await ai.generate(engine, prompt);
      if (gen.error) return fail(502, 'AI_ERROR', gen.error);
      const parsed = parseDrafts(gen.text, found.comments.map((c) => c.id));
      if (parsed.error) return fail(502, 'AI_FORMAT', parsed.error);

      const byId = new Map(found.comments.map((c) => [c.id, c]));
      const rows = parsed.drafts.map((d) => {
        const c = byId.get(d.id);
        return {
          commentId: d.id,
          videoId,
          videoTitle: detail.work?.title || '',
          commentText: c.text,
          commentNickname: c.nickname,
          draft: d.skip ? '' : d.reply,
          status: d.skip ? 'skipped' : 'draft',
          skipReason: d.skip ? d.reason : undefined,
          flags: d.skip ? [] : d.flags,
          engine: engine.id,
          error: null,
        };
      });
      const items = await withLock(() => upsertDrafts(rows, { home }));
      const missing = found.comments.length - parsed.drafts.length;
      return ok({ items: items.filter((x) => x.videoId === videoId), engine: engine.id, missing });
    }],

    ['PATCH', /^\/api\/replies\/(\d{6,25})$/, async ({ req, params }) => {
      let body;
      try {
        body = await readBody(req);
      } catch {
        return fail(400, 'BAD_REQUEST', '请求格式不对');
      }
      return withLock(async () => {
        const items = await readDrafts({ home });
        const cur = items.find((x) => x.commentId === params[0]);
        if (body.create && !cur) {
          // 不用 AI，直接手写：需要评论原文，从服务端读
          const videoId = String(body.videoId || '');
          if (!/^\d{6,25}$/.test(videoId)) return fail(400, 'BAD_INPUT', '缺少作品');
          const found = await findComments(videoId, [params[0]]);
          if (found.error) return cliFailure(found.error);
          const c = found.comments[0];
          if (!c) return fail(404, 'NOT_FOUND', '没找到这条评论');
          const detail = await getWorkDetail(videoId);
          await upsertDrafts([{ commentId: c.id, videoId, videoTitle: detail.work?.title || '', commentText: c.text, commentNickname: c.nickname, draft: '', status: 'draft', flags: [], engine: 'manual', error: null }], { home });
        } else if (!cur) return fail(404, 'NOT_FOUND', '没有这条草稿');
        const now = (await readDrafts({ home })).find((x) => x.commentId === params[0]);
        if (['sent', 'sending', 'unknown'].includes(now.status)) return fail(409, 'LOCKED', '这条已经发出去了，不能再改');
        const patch = {};
        if (typeof body.draft === 'string') {
          const t = body.draft.replace(/[\r\n]+/g, ' ').trim();
          if (t && !REPLY_TEXT_OK(t)) return fail(400, 'BAD_INPUT', '回复要在 200 字以内');
          patch.draft = t;
          patch.flags = t ? checkDraft(t) : [];
          patch.status = 'draft';
          patch.error = null;
        }
        if (body.status === 'skipped' || body.status === 'draft') patch.status = body.status;
        return ok({ item: await updateDraft(params[0], patch, { home }) });
      });
    }],

    // 发送：前端必须带上用户在确认框里看到的每条原文；服务端逐条核对后才发
    ['POST', '/api/replies/send', async ({ req }) => {
      let body;
      try {
        body = await readBody(req, 64 * 1024);
      } catch {
        return fail(400, 'BAD_REQUEST', '请求格式不对');
      }
      if (body.confirm !== true) return fail(400, 'NOT_CONFIRMED', '没有确认，不发送');
      const wanted = Array.isArray(body.items) ? body.items.slice(0, 10) : [];
      if (!wanted.length) return fail(400, 'BAD_INPUT', '没有要发送的回复');
      const mine = await myWorkIds(true);
      if (!mine) return fail(502, 'CLI_ERROR', '确认不了作品归属，暂不发送');

      const results = [];
      for (const w of wanted) {
        const commentId = String(w.commentId || '');
        const text = typeof w.text === 'string' ? w.text : '';
        const check = await withLock(async () => {
          const d = (await readDrafts({ home })).find((x) => x.commentId === commentId);
          if (!d) return '没有这条草稿';
          if (!['draft', 'failed'].includes(d.status)) return d.status === 'sent' ? '已经发过了' : '这条现在不能发送';
          if (d.draft !== text) return '回复内容和确认时看到的不一致，请重新确认';
          if (!REPLY_TEXT_OK(text)) return '回复内容不合规';
          if (isBlocked(checkDraft(text))) return '回复里有不允许发送的内容';
          if (!mine.has(d.videoId)) return '只能回复你自己作品下的评论';
          await updateDraft(commentId, { status: 'sending' }, { home });
          return { draft: d };
        });
        if (typeof check === 'string') {
          results.push({ commentId, ok: false, message: check });
          continue;
        }
        const r = await cli.replyComment({ videoId: check.draft.videoId, commentId, text, confirmed: true });
        const code = r.error?.code;
        let status;
        let message;
        if (r.ok && (r.data?.err_no === undefined || r.data?.err_no === 0)) {
          status = 'sent';
          message = '已提交（审核通过后才会公开显示）';
        } else if (UNKNOWN_CODES.has(code)) {
          status = 'unknown';
          message = '结果不确定，请去抖音看一下这条回复有没有发出去，不会自动重发';
        } else {
          status = 'failed';
          message = r.error?.message || r.data?.err_msg || '发送失败';
        }
        await withLock(() => updateDraft(commentId, { status, error: status === 'sent' ? null : message, sentAt: status === 'sent' ? new Date().toISOString() : undefined }, { home }));
        results.push({ commentId, ok: status === 'sent', status, message });
      }
      // 评论列表变了，清掉缓存
      for (const k of [...cache.keys()]) if (k.startsWith('comments:')) cache.delete(k);
      return ok({ results });
    }],

    // —— 作品快照（每条作品每天一行），用来画趋势 ——
    ['GET', '/api/snapshots/works', async ({ query }) => {
      const id = query.get('id');
      const rows = await readWorkSnapshots({ home });
      return ok({ rows: id ? rows.filter((r) => r.id === id) : rows });
    }],

    // —— 我的收藏：别人的作品，带互动数据，当作选题灵感库 ——
    ['GET', '/api/favorites', async ({ query }) => {
      const r = await cached('favorites', () => cli.userFavorites({ count: 30 }), { force: query.get('fresh') === '1' });
      if (!r.ok) return cliFailure(r);
      const data = openApiData(r) || {};
      const works = (data.Items || data.AwemeList || []).map(mapWork).filter(Boolean);
      return ok({ works, hasMore: Boolean(data.HasMore) });
    }],

    // —— AI 复盘自己的作品：口播全文 + 数据 → 你电脑上的 AI ——
    ['GET', /^\/api\/reviews\/(\d{6,25})$/, async ({ params }) => ok({ text: await readReview(params[0], { home }) })],

    ['POST', /^\/api\/reviews\/(\d{6,25})$/, async ({ params }) => {
      const id = params[0];
      const mineR = await cached('mine', () => cli.videoList(30));
      if (!mineR.ok) return cliFailure(mineR);
      const work = ((openApiData(mineR) || {}).AwemeList || []).map(mapWork).find((w) => w?.id === id);
      if (!work) return fail(404, 'NOT_FOUND', '只能复盘你自己的公开作品');
      const tr = await cached(`text:${id}`, () => cli.videoText(id));
      if (!tr.ok) return cliFailure(tr);
      const transcript = (openApiData(tr) || {}).high_quality_text || '';
      if (!transcript) return fail(400, 'NO_TEXT', '这条作品还拿不到口播文本，过一会儿再试');
      const voice = await readVoice(DEFAULT_VOICE, { home });
      const engine = pickEngine(voice.engine, ai.detect());
      if (!engine) return fail(400, 'NO_ENGINE', '没有可用的 AI。在「设置」里选 Codex 或 Claude Code。');
      const profile = await readProfile({ home });
      const niches = [...profile.niches.map((n) => NICHE_NAMES[n]).filter(Boolean), ...profile.custom.map((c) => c.name)];
      const history = (await readWorkSnapshots({ home })).filter((x) => x.id === id).slice(-14);
      const gen = await ai.generate(engine, buildReviewPrompt({ work, transcript, niches, history }));
      if (gen.error) return fail(502, 'AI_ERROR', gen.error);
      const text = `# 复盘：${(work.title || work.caption || id).replace(/\s+/g, " ").slice(0, 40)}\n\n> ${new Date().toLocaleString('zh-CN')} · ${engine.name} 生成 · 赞 ${work.likes ?? '—'} / 评论 ${work.comments ?? '—'} / 分享 ${work.shares ?? '—'} / 收藏 ${work.collects ?? '—'}\n\n${gen.text.trim()}\n`;
      await writeReview(id, text, { home });
      return ok({ text });
    }],

    // —— 收藏洞察：你收藏的作品有什么共同点 ——
    ['POST', '/api/favorites/insight', async () => {
      const r = await cached('favorites', () => cli.userFavorites({ count: 30 }));
      if (!r.ok) return cliFailure(r);
      const works = ((openApiData(r) || {}).Items || []).map(mapWork).filter(Boolean);
      if (works.length < 3) return fail(400, 'TOO_FEW', '收藏少于 3 条，先多收藏几条你觉得好的视频');
      const voice = await readVoice(DEFAULT_VOICE, { home });
      const engine = pickEngine(voice.engine, ai.detect());
      if (!engine) return fail(400, 'NO_ENGINE', '没有可用的 AI。在「设置」里选 Codex 或 Claude Code。');
      const profile = await readProfile({ home });
      const niches = [...profile.niches.map((n) => NICHE_NAMES[n]).filter(Boolean), ...profile.custom.map((c) => c.name)];
      const gen = await ai.generate(engine, buildInsightPrompt({ works, niches }));
      if (gen.error) return fail(502, 'AI_ERROR', gen.error);
      return ok({ text: gen.text.trim(), engine: engine.name });
    }],

    // —— 分身工坊 ——
    // 所有写操作：页面上逐步确认（confirm:true）→ 服务端再核对一次现状 → 独占执行 → 用只读命令复查结果。
    // 结果不确定时一律先查、不自动重试。

    ['GET', '/api/avatar/status', async ({ query }) => {
      const snap = await avatarSnapshot(query.get('fresh') === '1');
      if (snap.error) return cliFailure(snap.error);
      const voice = await voiceStatus(query.get('fresh') === '1');
      const code = await cached('avatar:code', () => cli.highCodeAvatarGet());
      return ok({
        exists: snap.exists,
        profile: snap.profile,
        scenes: snap.scenes,
        voice,
        customCode: { exists: Boolean(openApiData(code)?.Exists) },
        pendingAgreement: Boolean(avatarPending.create),
      });
    }],

    ['POST', '/api/avatar/create', async ({ req }) => {
      const body = await readBody(req).catch(() => null);
      if (!body || body.confirm !== true) return fail(400, 'NOT_CONFIRMED', '没有确认，不创建');
      const profile = typeof body.profile === 'string' ? body.profile.trim() : '';
      if (profile && [...profile].length > 1000) return fail(400, 'BAD_INPUT', '人设最多 1000 字');
      // 服务端重新判重，不信任页面上的旧状态
      const snap = await avatarSnapshot(true);
      if (snap.error) return cliFailure(snap.error);
      if (snap.exists === 'yes') return fail(409, 'EXISTS', '这个账号已经有分身了，直接用就行，不重复创建');
      if (snap.exists !== 'no') return fail(409, 'UNKNOWN_STATE', '暂时查不清这个账号是否已经有分身，为了避免重复创建先不建，稍后再试');
      return runCreate(profile);
    }],

    // 用户在页面上单独勾选"已阅读并同意协议"后才会调用；同意后沿用原来的创建参数继续
    ['POST', '/api/avatar/agreement', async ({ req }) => {
      const body = await readBody(req).catch(() => null);
      if (!body || body.confirm !== true || body.agreed !== true) return fail(400, 'NOT_AGREED', '需要你明确同意协议才能继续');
      if (!avatarPending.create) return fail(409, 'NO_PENDING', '现在没有等待同意协议的创建，请重新点创建');
      const r = await cli.avatarAgreementConfirm({ agreed: true, confirmed: true });
      const agreed = r.ok && (r.data?.agreed === true || r.data?.data?.agreed === true);
      if (!agreed) {
        avatarPending.create = null;
        return r.ok ? fail(502, 'AGREEMENT_UNCONFIRMED', '没能确认协议已保存，先不创建') : cliFailure(r);
      }
      const { profile } = avatarPending.create;
      avatarPending.create = null;
      return runCreate(profile);
    }],

    ['PUT', '/api/avatar/profile', async ({ req }) => {
      const body = await readBody(req, 32 * 1024).catch(() => null);
      if (!body || body.confirm !== true) return fail(400, 'NOT_CONFIRMED', '没有确认，不修改');
      const profile = typeof body.profile === 'string' ? body.profile.trim() : '';
      if (!profile || [...profile].length > 1000) return fail(400, 'BAD_INPUT', '人设要在 1 到 1000 字之间');
      const r = await cli.avatarProfileUpdate({ profile, confirmed: true });
      clearAvatarCache();
      const base = r.data?.BaseResp || r.data?.data?.BaseResp;
      if (base && Number(base.StatusCode) !== 0) return fail(400, 'REJECTED', `人设没有通过审核：${base.StatusMessage || '原因未说明'}`);
      if (!r.ok) {
        if (UNKNOWN_CODES.has(r.error?.code)) return ok({ status: 'unknown', message: '暂时没确认人设是否更新成功，请稍后刷新状态看看，不会自动重新提交' });
        return cliFailure(r);
      }
      return ok({ status: 'updated', message: '人设已更新' });
    }],

    ['POST', /^\/api\/avatar\/scenes\/(comment|format|im_doppe_single_chat)\/(activate|close)$/, async ({ req, params }) => {
      const body = await readBody(req).catch(() => null);
      if (!body || body.confirm !== true) return fail(400, 'NOT_CONFIRMED', '没有确认，不操作');
      const [bizId, action] = params;
      const snap = await avatarSnapshot(true);
      if (snap.error) return cliFailure(snap.error);
      if (snap.exists !== 'yes' && action === 'activate') return fail(409, 'NO_AVATAR', '要先创建分身，才能开通场景');
      const isOn = snap.scenes.some((s) => s.id === bizId);
      if ((action === 'activate') === isOn) return ok({ changed: false, scenes: snap.scenes, message: isOn ? '这个场景本来就开着' : '这个场景本来就是关的' });
      const r = action === 'activate' ? await cli.avatarBizActivate({ bizId, confirmed: true }) : await cli.avatarBizClose({ bizId, confirmed: true });
      clearAvatarCache();
      // 不管返回什么，都用场景列表复查一次
      const after = await avatarSnapshot(true);
      const nowOn = after.scenes?.some((s) => s.id === bizId);
      if (!after.error && nowOn === (action === 'activate')) return ok({ changed: true, scenes: after.scenes, message: action === 'activate' ? '已开通，已核对生效' : '已关闭，已核对生效' });
      if (!r.ok && !UNKNOWN_CODES.has(r.error?.code)) return cliFailure(r);
      return ok({ changed: null, scenes: after.scenes || snap.scenes, status: 'unknown', message: '暂时没确认是否生效，请稍后刷新状态看看，不会自动重试' });
    }],

    // —— 音色 ——
    ['GET', '/api/avatar/voice/config', async () => {
      const r = await cached('avatar:voiceConfig', () => cli.avatarVoiceConfig());
      if (!r.ok) return cliFailure(r);
      const d = openApiData(r) || r.data || {};
      return ok({ recordText: d.record_text || '', previewText: d.preview_text || '' });
    }],

    // 上传录音：原始音频放在请求体里，格式写在 x-audio-format 头
    ['POST', '/api/avatar/voice/upload', async ({ req }) => {
      const format = String(req.headers['x-audio-format'] || '').toLowerCase();
      if (!['m4a', 'mp3', 'wav'].includes(format)) return fail(400, 'BAD_FORMAT', '只支持 m4a、mp3、wav');
      let buf;
      try {
        buf = await readRaw(req, 8 * 1024 * 1024);
      } catch {
        return fail(400, 'TOO_LARGE', '录音不能超过 8 MB');
      }
      if (!buf.length) return fail(400, 'EMPTY', '录音是空的');
      if (!audioLooksLike(buf, format)) return fail(400, 'BAD_FORMAT', `文件内容不像 ${format} 格式`);
      const dir = voiceDir(home);
      await mkdir(dir, { recursive: true });
      for (const f of ['m4a', 'mp3', 'wav']) await unlink(path.join(dir, `recording.${f}`)).catch(() => {});
      await writeFile(path.join(dir, `recording.${format}`), buf);
      await writeAvatarState({ upload: { format, size: buf.length, at: new Date().toISOString() } }, { home });
      return ok({ format, size: buf.length });
    }],

    ['POST', '/api/avatar/voice/create', async ({ req }) => {
      const body = await readBody(req, 8 * 1024).catch(() => null);
      if (!body || body.confirm !== true) return fail(400, 'NOT_CONFIRMED', '没有确认，不提交');
      const state = await readAvatarState({ home });
      const format = state.upload?.format;
      const file = format && path.join(voiceDir(home), `recording.${format}`);
      if (!file || !existsSync(file)) return fail(400, 'NO_UPLOAD', '先录音或上传一段录音');
      const text = typeof body.text === 'string' ? body.text.slice(0, 1000) : '';
      const r = await cli.avatarVoiceCreate({ filePath: file, format, text, confirmed: true });
      clearAvatarCache();
      const d = openApiData(r) || r.data || {};
      if (r.ok && d.accepted === true && d.tos_object_key) {
        await writeAvatarState({ voiceKey: d.tos_object_key, voiceSubmittedAt: new Date().toISOString() }, { home });
        return ok({ status: 'accepted', message: '音色已提交，正在生成，过几分钟刷新看看' });
      }
      if (r.ok && d.accepted === false) return fail(400, 'REJECTED', d.message || '音色没有被受理，换一段更清晰的录音再试');
      if (!r.ok && !UNKNOWN_CODES.has(r.error?.code)) return cliFailure(r);
      return ok({ status: 'unknown', message: '暂时没确认音色是否提交成功。先别重复提交，稍后刷新状态看看' });
    }],

    ['GET', '/api/avatar/voice/status', async ({ query }) => ok(await voiceStatus(query.get('fresh') === '1'))],

    ['POST', '/api/avatar/voice/preview', async ({ req }) => {
      const body = await readBody(req, 8 * 1024).catch(() => ({}));
      const input = typeof body.input === 'string' && body.input.trim() ? body.input.trim().slice(0, 500) : undefined;
      const r = await cli.avatarVoicePreview(input);
      if (!r.ok) return cliFailure(r);
      const d = openApiData(r) || r.data || {};
      const url = /^https:\/\//.test(d.audio_url || '') ? d.audio_url : null;
      return url ? ok({ audioUrl: url }) : fail(502, 'NO_AUDIO', '没拿到试听音频');
    }],
  ];

  function matchRoute(method, pathname) {
    for (const [m, pattern, fn] of routes) {
      if (m !== method) continue;
      if (typeof pattern === 'string' && pattern === pathname) return { fn, params: [] };
      if (pattern instanceof RegExp) {
        const match = pattern.exec(pathname);
        if (match) return { fn, params: match.slice(1) };
      }
    }
    return null;
  }

  async function serveStatic(req, res, pathname) {
    const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
    const file = path.resolve(PUBLIC_DIR, rel);
    if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 403, { ok: false, error: { code: 'FORBIDDEN' } });
    try {
      const info = await stat(file);
      if (!info.isFile()) throw new Error('not a file');
      const buf = await readFile(file);
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      });
      res.end(req.method === 'HEAD' ? undefined : buf);
    } catch {
      send(res, 404, { ok: false, error: { code: 'NOT_FOUND' } });
    }
  }

  return async function handler(req, res) {
    const blocked = guard(req);
    if (blocked) return send(res, 403, { ok: false, error: { code: 'FORBIDDEN', message: blocked } });

    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      return send(res, 400, { ok: false, error: { code: 'BAD_URL' } });
    }
    const route = matchRoute(req.method, url.pathname);
    if (route) {
      try {
        const out = await route.fn({ req, params: route.params, query: url.searchParams });
        if (out.raw) return send(res, out.status, out.raw, out.headers);
        return send(res, out.status, out.body);
      } catch {
        return send(res, 500, { ok: false, error: { code: 'INTERNAL', message: '服务内部出错' } });
      }
    }
    if (url.pathname.startsWith('/api/')) return send(res, 404, { ok: false, error: { code: 'NOT_FOUND' } });
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { ok: false, error: { code: 'METHOD' } });
    return serveStatic(req, res, url.pathname);
  };
}

export function startServer({ port = Number(process.env.PORT) || DEFAULT_PORT, ...opts } = {}) {
  const server = http.createServer(createApp({ port, ...opts }));
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') console.error(`端口 ${port} 被占用了。可以换一个：PORT=5179 npm start`);
    else console.error('服务启动失败：', err.message);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`AI 抖管家已启动：http://127.0.0.1:${port}`);
    console.log(`本地数据目录：${opts.home || dataHome()}`);
  });
  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) startServer();
