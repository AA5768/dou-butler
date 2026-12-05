// 本地数据：默认放在 ~/.dou-butler（不在 iCloud 桌面里，定时任务也读得到）。
// 都是普通 JSON / JSONL 文件，人和 AI 都能直接打开看。
//
// ~/.dou-butler/
//   snapshots/account.jsonl   账号每日快照
//   snapshots/works.jsonl     作品每日快照（每条作品每天一行）
//   tracked.json              追踪的作品
//   radar-history.json        最近搜过的关键词

import { mkdir, readFile, appendFile, writeFile, rename } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

export function dataHome(env = process.env) {
  return env.DOU_BUTLER_HOME || path.join(homedir(), '.dou-butler');
}

export function localDate(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function readJsonl(file) {
  try {
    const text = await readFile(file, 'utf8');
    return text
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT' || err instanceof SyntaxError) return fallback;
    throw err;
  }
}

// 先写临时文件再改名，避免写到一半断电留下坏文件
async function writeJsonAtomic(file, data) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  await rename(tmp, file);
}

// —— 账号快照：接口只给当前值，趋势要靠我们自己每天攒 ——
export async function recordDailyAccountSnapshot(account, { home = dataHome(), now = new Date() } = {}) {
  const file = path.join(home, 'snapshots', 'account.jsonl');
  await mkdir(path.dirname(file), { recursive: true });
  const date = localDate(now);
  const rows = await readJsonl(file);
  if (rows.some((r) => r.date === date)) return { written: false, date };
  const row = {
    date,
    at: now.toISOString(),
    followers: account.followers,
    totalFavorited: account.totalFavorited,
    following: account.following,
    works: account.works,
  };
  await appendFile(file, JSON.stringify(row) + '\n', 'utf8');
  return { written: true, date };
}

export async function readAccountSnapshots({ home = dataHome() } = {}) {
  return readJsonl(path.join(home, 'snapshots', 'account.jsonl'));
}

// —— 作品快照 ——
export async function recordDailyWorkSnapshots(works, { home = dataHome(), now = new Date() } = {}) {
  // 每条作品每天一行，同一天再刷新就用最新的数覆盖（看板上的"今天"才是最新的）
  const file = path.join(home, 'snapshots', 'works.jsonl');
  await mkdir(path.dirname(file), { recursive: true });
  const date = localDate(now);
  const fresh = works
    .filter((w) => w && typeof w.likes === 'number')
    .map((w) => ({ date, id: w.id, likes: w.likes, comments: w.comments, shares: w.shares, collects: w.collects }));
  if (!fresh.length) return { written: 0 };
  const ids = new Set(fresh.map((r) => r.id));
  const rows = (await readJsonl(file)).filter((r) => !(r.date === date && ids.has(r.id)));
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, [...rows, ...fresh].map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
  await rename(tmp, file);
  return { written: fresh.length };
}

export async function readWorkSnapshots({ home = dataHome() } = {}) {
  return readJsonl(path.join(home, 'snapshots', 'works.jsonl'));
}

// —— 追踪的作品 ——
const MAX_TRACKED = 30;

export async function readTracked({ home = dataHome() } = {}) {
  const data = await readJson(path.join(home, 'tracked.json'), { works: [] });
  return Array.isArray(data.works) ? data.works : [];
}

export async function addTracked(work, { home = dataHome(), now = new Date() } = {}) {
  const works = await readTracked({ home });
  if (works.some((w) => w.id === work.id)) return { added: false, reason: 'exists', works };
  if (works.length >= MAX_TRACKED) return { added: false, reason: 'full', works };
  const next = [{ id: work.id, title: work.title || '', author: work.author || '', niche: cleanNicheTag(work.niche), addedAt: now.toISOString() }, ...works];
  await writeJsonAtomic(path.join(home, 'tracked.json'), { works: next });
  return { added: true, works: next };
}

export async function removeTracked(id, { home = dataHome() } = {}) {
  const works = await readTracked({ home });
  const next = works.filter((w) => w.id !== id);
  await writeJsonAtomic(path.join(home, 'tracked.json'), { works: next });
  return { removed: next.length !== works.length, works: next };
}

// —— 我的赛道 ——
// 预设赛道 id 由前端定义；这里只做格式校验，不关心具体有哪些
const NICHE_ID = /^[a-z]{2,20}$/;
const SHORT_TEXT = (s, max) => typeof s === 'string' && s.trim().length > 0 && s.trim().length <= max && !/[\r\n\0<>]/.test(s);

export function sanitizeProfile(input) {
  const niches = Array.isArray(input?.niches) ? [...new Set(input.niches.filter((x) => NICHE_ID.test(x)))].slice(0, 6) : [];
  const custom = Array.isArray(input?.custom)
    ? input.custom
        .filter((c) => SHORT_TEXT(c?.name, 10))
        .slice(0, 4)
        .map((c) => ({
          name: c.name.trim(),
          keywords: Array.isArray(c.keywords) ? [...new Set(c.keywords.filter((k) => SHORT_TEXT(k, 20)).map((k) => k.trim()))].slice(0, 12) : [],
        }))
    : [];
  return { niches, custom };
}

export async function readProfile({ home = dataHome() } = {}) {
  return sanitizeProfile(await readJson(path.join(home, 'profile.json'), {}));
}

export async function writeProfile(input, { home = dataHome() } = {}) {
  const profile = sanitizeProfile(input);
  await writeJsonAtomic(path.join(home, 'profile.json'), profile);
  return profile;
}

const NICHE_TAG = /^(?:[a-z]{2,20}|custom:[^\r\n\0<>]{1,10})$/;

export async function setTrackedNiche(id, niche, { home = dataHome() } = {}) {
  if (niche && !NICHE_TAG.test(niche)) return { updated: false };
  const works = await readTracked({ home });
  const next = works.map((w) => (w.id === id ? { ...w, niche: niche || null } : w));
  await writeJsonAtomic(path.join(home, 'tracked.json'), { works: next });
  return { updated: true, works: next };
}

export function cleanNicheTag(niche) {
  return typeof niche === 'string' && NICHE_TAG.test(niche) ? niche : null;
}

// —— 回复口吻（和 AI 引擎选择） ——
const ENGINE_CHOICES = new Set(['auto', 'codex', 'claude', 'none']);

export function sanitizeVoice(input, defaults) {
  const text = (s, max) => (typeof s === 'string' ? s.replace(/\0/g, '').trim().slice(0, max) : '');
  const list = (arr, max, n) => (Array.isArray(arr) ? arr.map((x) => text(x, max)).filter(Boolean).slice(0, n) : null);
  return {
    tone: text(input?.tone, 300) || defaults.tone,
    examples: list(input?.examples, 100, 8) ?? defaults.examples,
    avoid: list(input?.avoid, 60, 12) ?? defaults.avoid,
    engine: ENGINE_CHOICES.has(input?.engine) ? input.engine : defaults.engine,
  };
}

export async function readVoice(defaults, { home = dataHome() } = {}) {
  return sanitizeVoice(await readJson(path.join(home, 'voice.json'), {}), defaults);
}

export async function writeVoice(input, defaults, { home = dataHome() } = {}) {
  const voice = sanitizeVoice(input, defaults);
  await writeJsonAtomic(path.join(home, 'voice.json'), voice);
  return voice;
}

// —— 回复草稿队列 ——
// 每条评论一个条目，状态：draft 草稿 / skipped 跳过 / sending 发送中 / sent 已提交 / unknown 结果不确定 / failed 失败
export async function readDrafts({ home = dataHome() } = {}) {
  const data = await readJson(path.join(home, 'drafts.json'), { items: [] });
  return Array.isArray(data.items) ? data.items : [];
}

async function writeDrafts(items, home) {
  // 只保留最近 500 条，免得文件无限变大
  await writeJsonAtomic(path.join(home, 'drafts.json'), { items: items.slice(-500) });
}

export async function upsertDrafts(newItems, { home = dataHome(), now = new Date() } = {}) {
  const items = await readDrafts({ home });
  for (const n of newItems) {
    const i = items.findIndex((x) => x.commentId === n.commentId);
    const prev = i >= 0 ? items[i] : null;
    // 已经发出去（或结果不确定）的不覆盖，防止重复发送
    if (prev && ['sent', 'sending', 'unknown'].includes(prev.status)) continue;
    const row = { ...prev, ...n, updatedAt: now.toISOString(), createdAt: prev?.createdAt || now.toISOString() };
    if (i >= 0) items[i] = row;
    else items.push(row);
  }
  await writeDrafts(items, home);
  return items;
}

export async function updateDraft(commentId, patch, { home = dataHome(), now = new Date() } = {}) {
  const items = await readDrafts({ home });
  const i = items.findIndex((x) => x.commentId === commentId);
  if (i < 0) return null;
  items[i] = { ...items[i], ...patch, updatedAt: now.toISOString() };
  await writeDrafts(items, home);
  return items[i];
}

// —— 分身状态：记住本次提交的音色标记，用来区分"新音色好了"和"还是旧音色" ——
export async function readAvatarState({ home = dataHome() } = {}) {
  const data = await readJson(path.join(home, 'avatar-state.json'), {});
  return data && typeof data === 'object' ? data : {};
}

export async function writeAvatarState(patch, { home = dataHome() } = {}) {
  const next = { ...(await readAvatarState({ home })), ...patch };
  await writeJsonAtomic(path.join(home, 'avatar-state.json'), next);
  return next;
}

export function voiceDir(home = dataHome()) {
  return path.join(home, 'voice');
}

// —— 选题雷达最近关键词 ——
export async function readRadarHistory({ home = dataHome() } = {}) {
  const data = await readJson(path.join(home, 'radar-history.json'), { keywords: [] });
  return Array.isArray(data.keywords) ? data.keywords : [];
}

export async function pushRadarKeyword(keyword, { home = dataHome() } = {}) {
  const k = keyword.trim();
  const list = (await readRadarHistory({ home })).filter((x) => x !== k);
  const next = [k, ...list].slice(0, 12);
  await writeJsonAtomic(path.join(home, 'radar-history.json'), { keywords: next });
  return next;
}

// —— AI 复盘结果：每条作品一个 Markdown 文件，人和 AI 都能直接打开 ——
export function reviewsDir(home = dataHome()) {
  return path.join(home, 'reviews');
}

export async function readReview(id, { home = dataHome() } = {}) {
  if (!/^\d{6,25}$/.test(id)) return null;
  try {
    return await readFile(path.join(reviewsDir(home), `${id}.md`), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

export async function writeReview(id, text, { home = dataHome() } = {}) {
  if (!/^\d{6,25}$/.test(id)) throw new Error('bad id');
  await mkdir(reviewsDir(home), { recursive: true });
  await writeFile(path.join(reviewsDir(home), `${id}.md`), text, 'utf8');
}
