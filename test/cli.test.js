import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCli, parseCliJson } from '../src/cli.js';

function fakeRunner(responses) {
  const calls = [];
  const runner = async (file, args) => {
    calls.push(args.join(' '));
    const r = responses[args.join(' ')] ?? { stdout: '{"ok":true,"data":{}}' };
    if (r.delay) await new Promise((res) => setTimeout(res, r.delay));
    return { stdout: r.stdout ?? '', stderr: r.stderr ?? '', code: r.code ?? 0, timedOut: Boolean(r.timedOut) };
  };
  return { runner, calls };
}

test('parseCliJson 读 stdout 的 JSON，忽略前后杂讯', () => {
  assert.deepEqual(parseCliJson('notice\n{"ok":true}\n', ''), { ok: true });
  assert.deepEqual(parseCliJson('', '{"ok":false,"error":{"code":"X"}}'), { ok: false, error: { code: 'X' } });
  assert.equal(parseCliJson('not json', ''), null);
});

test('白名单外的命令不会执行', async () => {
  const { runner, calls } = fakeRunner({});
  const cli = createCli({ cliPath: '/fake/cli', runner });
  const r = await cli._exec('video publish');
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'NOT_ALLOWED');
  assert.equal(calls.length, 0);
});

test('禁止 --debug-unsafe 和 --yes', async () => {
  const { runner, calls } = fakeRunner({});
  const cli = createCli({ cliPath: '/fake/cli', runner });
  assert.equal((await cli._exec('user profile', ['--debug-unsafe'])).error.code, 'NOT_ALLOWED');
  assert.equal((await cli._exec('user profile', ['--yes'])).error.code, 'NOT_ALLOWED');
  assert.equal(calls.length, 0);
});

test('找不到 CLI 时给出明确错误', async () => {
  const cli = createCli({ cliPath: null, runner: async () => assert.fail('不该执行') });
  const r = await cli.authStatus();
  assert.equal(r.error.code, 'CLI_NOT_FOUND');
});

test('version 解析纯文本输出', async () => {
  const { runner } = fakeRunner({ '--version': { stdout: 'douyin-open-cli version 1.0.5\n' } });
  const cli = createCli({ cliPath: '/fake/cli', runner });
  assert.deepEqual(await cli.version(), { ok: true, data: { version: '1.0.5' } });
});

test('超时被识别出来', async () => {
  const { runner } = fakeRunner({ 'auth status': { timedOut: true } });
  const cli = createCli({ cliPath: '/fake/cli', runner, timeoutMs: 1000 });
  assert.equal((await cli.authStatus()).error.code, 'CLI_TIMEOUT');
});

function concurrencyProbe() {
  let running = 0;
  const log = { max: 0 };
  const runner = async (file, args) => {
    running++;
    log.max = Math.max(log.max, running);
    await new Promise((r) => setTimeout(r, 20));
    running--;
    const key = args.join(' ');
    const stdout = key === 'auth status'
      ? JSON.stringify({ ok: true, data: { logged_in: true, expires_at: new Date(Date.now() + 3600_000).toISOString() } })
      : '{"ok":true,"data":{}}';
    return { stdout, stderr: '', code: 0, timedOut: false };
  };
  return { runner, log };
}

test('令牌状态未知时，所有调用串行执行', async () => {
  const { runner, log } = concurrencyProbe();
  const cli = createCli({ cliPath: '/fake/cli', runner });
  await Promise.all([cli.userProfile(), cli.videoList(), cli.avatarBizList()]);
  assert.equal(log.max, 1);
});

test('令牌有效时，只读查询最多 3 个并行', async () => {
  const { runner, log } = concurrencyProbe();
  const cli = createCli({ cliPath: '/fake/cli', runner });
  await cli.authStatus();
  await Promise.all([cli.userProfile(), cli.videoList(), cli.avatarBizList(), cli.avatarVoiceQuery(), cli.highCodeAvatarGet()]);
  assert.equal(log.max, 3);
});

test('登录类命令独占执行，不和查询并行', async () => {
  const { createScheduler } = await import('../src/cli.js');
  const sched = createScheduler();
  sched.setTokenExpiry(new Date(Date.now() + 3600_000).toISOString());
  const events = [];
  const job = (name, ms) => async () => { events.push(`${name}+`); await new Promise((r) => setTimeout(r, ms)); events.push(`${name}-`); };
  await Promise.all([sched.run(job('a', 20)), sched.run(job('login', 10), { exclusive: true }), sched.run(job('b', 5))]);
  // login 必须等 a 结束才开始，b 必须等 login 结束才开始
  assert.ok(events.indexOf('login+') > events.indexOf('a-'));
  assert.ok(events.indexOf('b+') > events.indexOf('login-'));
});

test('令牌 2 分钟内过期时回到串行', async () => {
  const { createScheduler } = await import('../src/cli.js');
  const sched = createScheduler();
  sched.setTokenExpiry(new Date(Date.now() + 60_000).toISOString());
  assert.equal(sched.tokenFresh(), false);
});

test('非 JSON 输出返回 CLI_OUTPUT_INVALID', async () => {
  const { runner } = fakeRunner({ 'user profile': { stdout: 'panic', code: 2 } });
  const cli = createCli({ cliPath: '/fake/cli', runner });
  assert.equal((await cli.userProfile()).error.code, 'CLI_OUTPUT_INVALID');
});

test('19 位作品 ID 不丢精度；字符串里的数字和普通数字不受影响', async () => {
  const { quoteBigInts } = await import('../src/cli.js');
  const raw = '{"item_id":7692734356582865123,"ids":[7683680826248866019, 12],"text":"编号 1234567890123456789 原样","n":1.5,"neg":-3,"esc":"a\\"7692734356582865123\\"b"}';
  const parsed = JSON.parse(quoteBigInts(raw));
  assert.equal(parsed.item_id, '7692734356582865123');
  assert.deepEqual(parsed.ids, ['7683680826248866019', 12]);
  assert.equal(parsed.text, '编号 1234567890123456789 原样');
  assert.equal(parsed.n, 1.5);
  assert.equal(parsed.neg, -3);
  assert.equal(parsed.esc, 'a"7692734356582865123"b');
  assert.equal(parseCliJson(raw, '').item_id, '7692734356582865123');
});

test('回复评论：预览用 --dry-run，发送用 --yes，没确认不发，参数逐个校验', async () => {
  const calls = [];
  const runner = async (file, args) => {
    calls.push(args);
    return { stdout: '{"ok":true,"data":{}}', stderr: '', code: 0, timedOut: false };
  };
  const cli = createCli({ cliPath: '/fake/cli', runner });
  await cli.replyComment({ videoId: '7683680826248866019', commentId: '7683696419173188388', text: '-以减号开头也安全', dryRun: true });
  assert.deepEqual(calls.at(-1), ['comment', 'reply', '--video-id=7683680826248866019', '--comment-id=7683696419173188388', '--text=-以减号开头也安全', '--dry-run']);
  await cli.replyComment({ videoId: '7683680826248866019', commentId: '7683696419173188388', text: '好', confirmed: true });
  assert.equal(calls.at(-1).at(-1), '--yes');
  const n = calls.length;
  assert.equal((await cli.replyComment({ videoId: '7683680826248866019', commentId: '1', text: '好' })).error.code, 'NOT_CONFIRMED');
  assert.equal((await cli.replyComment({ videoId: '7683680826248866019', commentId: '7683696419173188388', text: '两行\n文字', confirmed: true })).error.code, 'NOT_ALLOWED');
  assert.equal((await cli.replyComment({ videoId: 'abc', commentId: '7683696419173188388', text: '好', confirmed: true })).error.code, 'NOT_ALLOWED');
  assert.equal(calls.length, n, '不合法的参数不会调用 CLI');
});

test('分身写命令：没确认不执行；群聊不允许；协议必须明确同意；自填人设会关掉自动生成', async () => {
  const calls = [];
  const runner = async (file, args) => {
    calls.push(args);
    return { stdout: '{"ok":true,"data":{}}', stderr: '', code: 0, timedOut: false };
  };
  const cli = createCli({ cliPath: '/fake/cli', runner });
  assert.equal((await cli.avatarCreate({})).error.code, 'NOT_CONFIRMED');
  assert.equal((await cli.avatarBizActivate({ bizId: 'im_group_chat', confirmed: true })).error.code, 'NOT_ALLOWED');
  assert.equal((await cli.avatarAgreementConfirm({ agreed: 'yes', confirmed: true })).error.code, 'NOT_AGREED');
  assert.equal((await cli._exec('avatar create', { yes: true })).error.code, 'NOT_ALLOWED', '通用入口不能执行写命令');
  assert.equal(calls.length, 0);
  await cli.avatarCreate({ profile: '我的人设', confirmed: true });
  assert.deepEqual(calls.at(-1), ['avatar', 'create', '--async-generate-profile=false', '--profile=我的人设', '--yes']);
  await cli.avatarCreate({ confirmed: true });
  assert.deepEqual(calls.at(-1), ['avatar', 'create', '--yes']);
  await cli.avatarAgreementConfirm({ agreed: true, confirmed: true });
  assert.deepEqual(calls.at(-1), ['avatar', 'agreement', 'confirm', '--agreed', '--yes']);
  await cli.avatarVoiceCreate({ filePath: '/tmp/x/recording.wav', format: 'wav', confirmed: true });
  assert.deepEqual(calls.at(-1), ['avatar', 'voice', 'create', '--audio-data=@/tmp/x/recording.wav', '--audio-format=wav', '--yes']);
  assert.equal((await cli.avatarVoiceCreate({ filePath: '/tmp/../etc/passwd.wav', format: 'wav', confirmed: true })).error.code, 'NOT_ALLOWED');
});

test('能力检测：子命令不存在时官方会显示上一级帮助，要识别出来', async () => {
  const runner = async (file, args) => {
    if (args[0] === '--version') return { stdout: 'douyin-open-cli version 1.0.11\n', stderr: '', code: 0, timedOut: false };
    const key = args.slice(0, -1).join(' ');
    const exists = ['avatar biz list', 'video list'].includes(key);
    const shown = exists ? key : args[0];
    return { stdout: `说明\n\nUsage:\n  douyin-open-cli ${shown} [flags]\n`, stderr: '', code: 0, timedOut: false };
  };
  const cli = createCli({ cliPath: '/fake/cli', runner });
  const c = await cli.capabilities();
  assert.equal(c.version, '1.0.11');
  assert.equal(c.commands['avatar biz list'], true);
  assert.equal(c.commands['video list'], true);
  assert.equal(c.commands['user profile'], false);
  assert.equal(c.commands['comment reply'], false);
});
