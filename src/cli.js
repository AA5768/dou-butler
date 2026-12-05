// 对官方 douyin-open-cli 的薄封装。
// 原则：
// 1. 不碰登录和签名，全部交给官方 CLI；我们只调用它、解析它输出的 JSON。
// 2. 只开放白名单里的命令，每个参数都单独校验。目前全是只读命令；
//    写操作（回评、发布、分身）以后单独加，并且必须经过页面确认。
// 3. 所有调用排队串行执行：官方要求登录轮询不能并发，令牌续期也不该并发。
// 4. 永远不传 --debug / --debug-unsafe / --yes。
// 5. 参数一律用 --flag=value 形式传，用户输入的关键词即使以 "-" 开头也不会被当成参数。

import { execFile } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const IS_WIN = process.platform === 'win32';
const BIN_NAME = IS_WIN ? 'douyin-open-cli.exe' : 'douyin-open-cli';

function isExecutableFile(p) {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

// 找到官方 CLI：环境变量 > PATH > 官方安装器的默认位置。
export function findCliPath(env = process.env) {
  if (env.DOU_BUTLER_CLI) {
    return isExecutableFile(env.DOU_BUTLER_CLI) ? env.DOU_BUTLER_CLI : null;
  }
  const dirs = (env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, BIN_NAME);
    if (isExecutableFile(candidate)) return candidate;
  }
  const defaults = IS_WIN
    ? [path.join(env.LOCALAPPDATA || '', 'douyin-open-cli', 'bin', BIN_NAME)]
    : [path.join(homedir(), '.local', 'bin', BIN_NAME)];
  return defaults.find((p) => existsSync(p) && isExecutableFile(p)) || null;
}

function defaultRunner(file, args, { timeoutMs }) {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout: timeoutMs, maxBuffer: 20 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        resolve({
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
          code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
          timedOut: Boolean(error && error.killed),
        });
      },
    );
  });
}

// —— 参数校验器 ——
const v = {
  id: (x) => /^\d{6,25}$/.test(String(x)),
  intRange: (min, max) => (x) => Number.isInteger(Number(x)) && Number(x) >= min && Number(x) <= max,
  oneOf: (...vals) => (x) => vals.map(String).includes(String(x)),
  digits: (x) => /^\d{1,25}$/.test(String(x)),
  token: (x) => /^[A-Za-z0-9_-]{1,128}$/.test(String(x)),
  keyword: (x) => typeof x === 'string' && x.trim().length > 0 && x.length <= 50 && !/[\r\n\0]/.test(x),
  replyText: (x) => typeof x === 'string' && x.trim().length > 0 && [...x].length <= 200 && !/[\r\n\0]/.test(x),
  flag: (x) => x === true,
  // 分身人设：可以多行，最多 1000 字
  profile: (x) => typeof x === 'string' && x.trim().length > 0 && [...x].length <= 1000 && !/\0/.test(x),
  falseStr: (x) => x === 'false',
  // 只允许这三个场景；群聊 im_group_chat 官方明确禁止通过 CLI 开通
  bizId: (x) => ['comment', 'format', 'im_doppe_single_chat'].includes(x),
  previewInput: (x) => typeof x === 'string' && x.trim().length > 0 && [...x].length <= 500 && !/\0/.test(x),
  audioFile: (x) => typeof x === 'string' && /^@\/.+\.(m4a|mp3|wav)$/.test(x) && !x.includes('..'),
  audioFormat: (x) => ['m4a', 'mp3', 'wav'].includes(x),
  audioText: (x) => typeof x === 'string' && [...x].length <= 1000 && !/\0/.test(x),
};

// 白名单：命令 → 允许的参数及校验规则。全部是只读命令。
const COMMANDS = {
  '--version': {},
  'auth status': {},
  'auth login --begin': {},
  'auth login --complete': {},
  'user profile': {},
  'user follower-count': {},
  'video list': { count: v.intRange(1, 30) },
  'user favorites': { count: v.intRange(1, 30), 'max-time': v.digits },
  'video get': { 'video-id': v.id },
  'video text': { 'video-id': v.id },
  'comment list': { 'video-id': v.id, 'page-size': v.intRange(1, 50), 'page-token': v.digits },
  'search video': {
    keyword: v.keyword,
    count: v.intRange(1, 20),
    cursor: v.intRange(0, 100000),
    'search-id': v.token,
    'publish-time': v.oneOf(0, 1, 7, 180),
    'sort-type': v.oneOf(0, 1, 2),
  },
  'avatar biz list': {},
  'avatar voice query': {},
  'high-code-avatar get': {},
  'avatar profile get': {},
  'avatar voice config': {},
  'avatar voice preview': { input: v.previewInput },
  // —— 写命令：只能通过下面专门的方法调用，dry-run 和 yes 二选一 ——
  'comment reply': { 'video-id': v.id, 'comment-id': v.id, text: v.replyText, 'dry-run': v.flag, yes: v.flag },
  'avatar create': { profile: v.profile, 'async-generate-profile': v.falseStr, 'dry-run': v.flag, yes: v.flag },
  'avatar agreement confirm': { agreed: v.flag, 'dry-run': v.flag, yes: v.flag },
  'avatar profile update': { profile: v.profile, 'dry-run': v.flag, yes: v.flag },
  'avatar biz activate': { 'biz-id': v.bizId, 'dry-run': v.flag, yes: v.flag },
  'avatar biz close': { 'biz-id': v.bizId, 'dry-run': v.flag, yes: v.flag },
  'avatar voice create': { 'audio-data': v.audioFile, 'audio-format': v.audioFormat, 'audio-text': v.audioText, 'dry-run': v.flag, yes: v.flag },
};

const WRITE_COMMANDS = new Set(['comment reply', 'avatar create', 'avatar agreement confirm', 'avatar profile update', 'avatar biz activate', 'avatar biz close', 'avatar voice create']);

// 抖音的作品 ID、评论 ID 是 19 位整数，超过 JavaScript 能精确表示的范围（约 16 位），
// 直接 JSON.parse 会把末尾几位变成 0。解析前先把字符串以外的长整数（16 位以上）加上引号。
export function quoteBigInts(text) {
  let out = '';
  let i = 0;
  let inString = false;
  while (i < text.length) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (ch === '\\') {
        out += text[i + 1] ?? '';
        i += 2;
        continue;
      }
      if (ch === '"') inString = false;
      i++;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i++;
      continue;
    }
    if (ch === '-' || (ch >= '0' && ch <= '9')) {
      let j = i + 1;
      while (j < text.length && /[0-9.eE+-]/.test(text[j])) j++;
      const token = text.slice(i, j);
      out += /^-?\d{16,}$/.test(token) ? `"${token}"` : token;
      i = j;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

export function parseCliJson(stdout, stderr) {
  for (const text of [stdout, stderr]) {
    const trimmed = (text || '').trim();
    if (!trimmed) continue;
    // CLI 正常输出就是一个 JSON 对象；升级提示走 stderr，不会混进 stdout。
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start === -1 || end <= start) continue;
    try {
      return JSON.parse(quoteBigInts(trimmed.slice(start, end + 1)));
    } catch {
      // 继续试下一个来源
    }
  }
  return null;
}

export function buildArgs(commandKey, params = {}) {
  const spec = COMMANDS[commandKey];
  if (!spec) return { error: `命令不在白名单里：${commandKey}` };
  const args = commandKey.split(' ');
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    const check = spec[name];
    if (!check) return { error: `不允许的参数：${name}` };
    if (!check(value)) return { error: `参数不合法：${name}` };
    args.push(value === true ? `--${name}` : `--${name}=${String(value)}`);
  }
  return { args };
}

// 调度规则：
// - 登录、授权类命令必须独占（官方要求登录轮询串行，也避免和续期撞车）
// - 令牌还有 2 分钟以上才过期时，只读查询最多 3 个并行（每次调用要 2～4 秒，全串行太慢）
// - 令牌状态未知或快过期时，全部串行：这时任何一次调用都可能触发续期，不能并发续期
export function createScheduler({ concurrency = 3, now = () => Date.now() } = {}) {
  let running = 0;
  let exclusiveRunning = false;
  let tokenExpiresAt = null;
  const waiting = [];

  function canRun(job) {
    if (exclusiveRunning) return false;
    if (job.exclusive) return running === 0;
    return running < concurrency;
  }

  function pump() {
    // 按到达顺序放行；排在前面的独占任务会挡住后面的，防止它一直等不到
    while (waiting.length && canRun(waiting[0])) {
      const job = waiting.shift();
      running++;
      if (job.exclusive) exclusiveRunning = true;
      Promise.resolve()
        .then(job.task)
        .then(job.resolve, job.reject)
        .finally(() => {
          running--;
          if (job.exclusive) exclusiveRunning = false;
          pump();
        });
    }
  }

  return {
    setTokenExpiry(iso) {
      const t = iso ? Date.parse(iso) : NaN;
      tokenExpiresAt = Number.isFinite(t) ? t : null;
    },
    tokenFresh() {
      return tokenExpiresAt !== null && tokenExpiresAt - now() > 120_000;
    },
    run(task, { exclusive = false } = {}) {
      return new Promise((resolve, reject) => {
        waiting.push({ task, exclusive: exclusive || !this.tokenFresh(), resolve, reject });
        pump();
      });
    },
  };
}

export function createCli({ cliPath = findCliPath(), runner = defaultRunner, timeoutMs = 60_000, scheduler = createScheduler() } = {}) {
  function enqueue(task, commandKey) {
    // 写操作也独占执行：一次只发一条，结果不确定时不会和别的请求搅在一起
    const exclusive = commandKey.startsWith('auth') || commandKey === '--version' || WRITE_COMMANDS.has(commandKey);
    return scheduler.run(async () => {
      const result = await task();
      // 从登录状态里记下令牌到期时间，决定之后能否并行
      if (commandKey === 'auth status' && result?.ok) scheduler.setTokenExpiry(result.data?.logged_in ? result.data?.expires_at : null);
      if (commandKey === 'auth login --complete' && result?.ok && result.data?.status === 'success') scheduler.setTokenExpiry(result.data?.expires_at);
      if (result?.error?.code === 'AUTH_REQUIRED') scheduler.setTokenExpiry(null);
      return result;
    }, { exclusive });
  }

  async function exec(commandKey, params = {}, { allowWrite = false } = {}) {
    if (WRITE_COMMANDS.has(commandKey) && !allowWrite) {
      return { ok: false, error: { code: 'NOT_ALLOWED', message: '写操作只能通过专门的确认流程调用' } };
    }
    if (params.yes && params['dry-run']) return { ok: false, error: { code: 'NOT_ALLOWED', message: '不能同时预览和发送' } };
    const built = buildArgs(commandKey, params);
    if (built.error) return { ok: false, error: { code: 'NOT_ALLOWED', message: built.error } };
    if (!cliPath) {
      return { ok: false, error: { code: 'CLI_NOT_FOUND', message: '没有找到 douyin-open-cli，请先安装官方 CLI' } };
    }
    return enqueue(async () => {
      const { stdout, stderr, code, timedOut } = await runner(cliPath, built.args, { timeoutMs });
      if (timedOut) {
        return { ok: false, error: { code: 'CLI_TIMEOUT', message: `CLI 超过 ${timeoutMs / 1000} 秒没有返回` } };
      }
      if (commandKey === '--version') {
        const match = /(\d+\.\d+\.\d+[^\s]*)/.exec(stdout);
        return match
          ? { ok: true, data: { version: match[1] } }
          : { ok: false, error: { code: 'CLI_OUTPUT_INVALID', message: '读不出 CLI 版本' } };
      }
      const parsed = parseCliJson(stdout, stderr);
      if (!parsed) {
        return { ok: false, error: { code: 'CLI_OUTPUT_INVALID', message: `CLI 输出不是 JSON（退出码 ${code}）` } };
      }
      return parsed;
    }, commandKey);
  }

  // 检查当前安装的官方 CLI 还提供哪些命令（官方会增删命令，比如 1.0.11 删掉了评论、搜索、账号资料）。
  // 用每个命令的 -h 判断：帮助不联网，很快。结果按 CLI 版本缓存。
  let capCache = null;
  async function capabilities() {
    if (!cliPath) return { version: null, commands: {} };
    const v = await exec('--version');
    const version = v.ok ? v.data.version : null;
    if (capCache && capCache.version === version) return capCache;
    const commands = {};
    const keys = Object.keys(COMMANDS).filter((k) => !k.startsWith('--') && !k.includes(' --'));
    await Promise.all(
      keys.map(async (key) => {
        const r = await runner(cliPath, [...key.split(' '), '-h'], { timeoutMs: 15_000 });
        const text = `${r.stdout}\n${r.stderr}`;
        // 子命令不存在时，官方 CLI 会退回显示上一级的帮助（不报错），所以要核对 Usage 里有完整命令
        const usage = /Usage:\s*\n\s*(\S+)\s+([^\n[]+)/.exec(text);
        const shown = usage ? usage[2].trim().replace(/\s+/g, ' ') : '';
        commands[key] = r.code === 0 && !/unknown command|unknown flag/i.test(text) && (shown === key || shown.startsWith(`${key} `));
      }),
    );
    capCache = { version, commands };
    return capCache;
  }

  // 所有写操作的唯一入口：dryRun 只在本地预览；confirmed 才真的执行
  function write(commandKey, params, { dryRun = false, confirmed = false }) {
    if (!dryRun && !confirmed) return Promise.resolve({ ok: false, error: { code: 'NOT_CONFIRMED', message: '没有确认，不执行' } });
    return exec(commandKey, { ...params, ...(dryRun ? { 'dry-run': true } : { yes: true }) }, { allowWrite: true });
  }

  return {
    get cliPath() {
      return cliPath;
    },
    version: () => exec('--version'),
    capabilities,
    authStatus: () => exec('auth status'),
    loginBegin: () => exec('auth login --begin'),
    loginComplete: () => exec('auth login --complete'),
    userProfile: () => exec('user profile'),
    followerCount: () => exec('user follower-count'),
    videoList: (count = 20) => exec('video list', { count }),
    userFavorites: ({ count = 30, maxTime } = {}) => exec('user favorites', { count, 'max-time': maxTime }),
    videoGet: (id) => exec('video get', { 'video-id': id }),
    videoText: (id) => exec('video text', { 'video-id': id }),
    commentList: (id, { pageSize = 20, pageToken = '0' } = {}) =>
      exec('comment list', { 'video-id': id, 'page-size': pageSize, 'page-token': pageToken }),
    searchVideo: ({ keyword, count = 10, cursor, searchId, publishTime, sortType } = {}) =>
      exec('search video', {
        keyword,
        count,
        cursor,
        'search-id': searchId,
        'publish-time': publishTime,
        'sort-type': sortType,
      }),
    avatarBizList: () => exec('avatar biz list'),
    avatarVoiceQuery: () => exec('avatar voice query'),
    highCodeAvatarGet: () => exec('high-code-avatar get'),
    // 回复评论。dryRun=true 只在本地预览参数，不会发出；confirmed=true 才真的发送。
    // 调用方（server.js）负责确保用户已经在页面上确认过这条具体内容。
    replyComment: ({ videoId, commentId, text, dryRun = false, confirmed = false }) =>
      write('comment reply', { 'video-id': videoId, 'comment-id': commentId, text }, { dryRun, confirmed }),
    avatarProfileGet: () => exec('avatar profile get'),
    avatarVoiceConfig: () => exec('avatar voice config'),
    avatarVoicePreview: (input) => exec('avatar voice preview', input ? { input } : {}),
    // 创建分身：给了人设就用自填人设（必须同时关掉异步生成）；不给就按已发布视频生成
    avatarCreate: ({ profile, dryRun = false, confirmed = false } = {}) =>
      write('avatar create', profile ? { 'async-generate-profile': 'false', profile } : {}, { dryRun, confirmed }),
    // 法律协议：必须是用户本人明确同意，调用方负责确认这一点；--yes 不能代替同意
    avatarAgreementConfirm: ({ agreed, dryRun = false, confirmed = false } = {}) =>
      agreed === true ? write('avatar agreement confirm', { agreed: true }, { dryRun, confirmed }) : Promise.resolve({ ok: false, error: { code: 'NOT_AGREED', message: '没有同意协议' } }),
    avatarProfileUpdate: ({ profile, dryRun = false, confirmed = false }) => write('avatar profile update', { profile }, { dryRun, confirmed }),
    avatarBizActivate: ({ bizId, dryRun = false, confirmed = false }) => write('avatar biz activate', { 'biz-id': bizId }, { dryRun, confirmed }),
    avatarBizClose: ({ bizId, dryRun = false, confirmed = false }) => write('avatar biz close', { 'biz-id': bizId }, { dryRun, confirmed }),
    avatarVoiceCreate: ({ filePath, format, text, dryRun = false, confirmed = false }) =>
      write('avatar voice create', { 'audio-data': `@${filePath}`, 'audio-format': format, ...(text ? { 'audio-text': text } : {}) }, { dryRun, confirmed }),
    _exec: exec,
  };
}
