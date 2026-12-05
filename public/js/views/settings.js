import { h, fill, add, fmtDate, loading, toast } from '../ui.js';
import { api, sleep } from '../api.js';
import { NICHES } from '../niches.js';

function nichePanel(profile, onSaved) {
  const chosen = new Set(profile.niches || []);
  const custom = (profile.custom || []).map((c) => ({ name: c.name, keywords: [...c.keywords] }));
  const presetBox = h('div', { class: 'chips' });
  const customBox = h('div', { class: 'rows' });
  const nameIn = h('input', { class: 'field', placeholder: '赛道名，比如：考研、宠物', maxlength: '10', 'aria-label': '自定义赛道名' });
  const kwIn = h('input', { class: 'field', placeholder: '关键词，用逗号或空格隔开', 'aria-label': '自定义赛道关键词' });
  const saveBtn = h('button', { class: 'btn primary' }, '保存我的赛道');

  function paint() {
    fill(presetBox, 
      ...NICHES.map((n) => {
        const on = chosen.has(n.id);
        return h('button', { type: 'button', class: on ? 'chip toggle on' : 'chip toggle', 'aria-pressed': String(on), onClick: () => { on ? chosen.delete(n.id) : chosen.add(n.id); paint(); } }, on ? '✓ ' : '', n.name);
      }),
    );
    fill(customBox, 
      ...custom.map((c, i) =>
        h('div', { class: 'row static' }, h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, c.name), h('span', { class: 'row-meta' }, c.keywords.join('、') || '还没有关键词')), h('button', { class: 'btn small', onClick: () => { custom.splice(i, 1); paint(); } }, '删除')),
      ),
    );
  }
  paint();

  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    const r = await api('/api/profile', { method: 'PUT', body: { niches: [...chosen], custom } });
    saveBtn.disabled = false;
    if (!r.ok) return toast(r.error?.message || '保存失败');
    toast('已保存，选题雷达和看板会按你的赛道来');
    onSaved?.(r.data);
  });

  return h(
    'section',
    { class: 'panel', id: 'niche' },
    h('header', { class: 'panel-head' }, h('h2', {}, '我的赛道'), h('span', { class: 'muted' }, '可多选，最多 6 个')),
    h('p', { class: 'muted' }, '不同赛道想看的指标不一样。选好之后，看板会突出你赛道最该看的数据，收藏灵感库按你的赛道归类，AI 复盘也会按你的方向给建议。'),
    presetBox,
    h('h3', { class: 'sub' }, '没有你的赛道？自己加一个'),
    customBox,
    h(
      'form',
      {
        class: 'inline-form',
        onSubmit: (e) => {
          e.preventDefault();
          const name = nameIn.value.trim();
          if (!name) return nameIn.focus();
          if (custom.length >= 4) return toast('自定义赛道最多 4 个');
          custom.push({ name, keywords: kwIn.value.split(/[,，、\s]+/).map((s) => s.trim()).filter(Boolean).slice(0, 12) });
          nameIn.value = '';
          kwIn.value = '';
          paint();
        },
      },
      nameIn,
      kwIn,
      h('button', { class: 'btn', type: 'submit' }, '添加'),
    ),
    h('div', { class: 'actions' }, saveBtn),
  );
}


function voicePanel(features = {}) {
  const replyMode = features.replies !== false;
  const panel = h('section', { class: 'panel', id: 'voice' }, h('header', { class: 'panel-head' }, h('h2', {}, '回复口吻')), loading());
  Promise.all([api('/api/voice'), api('/api/ai/engines')]).then(([vr, er]) => {
    if (!vr.ok) return fill(panel, h('p', { class: 'alert' }, vr.error?.message || '读不到设置'));
    const v = vr.data;
    const tone = h('textarea', { class: 'field', rows: 3, maxlength: '300', 'aria-label': '回复口吻' });
    tone.value = v.tone;
    const examples = h('textarea', { class: 'field', rows: 4, placeholder: '一行一条，贴几条你以前真实回复过的评论，AI 会模仿这个感觉', 'aria-label': '回复示例' });
    examples.value = v.examples.join('\n');
    const avoid = h('textarea', { class: 'field', rows: 5, 'aria-label': '禁忌' });
    avoid.value = v.avoid.join('\n');
    let engine = v.engine;
    const engines = er.ok ? er.data.engines : [];
    const engineBox = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': '起草用的 AI' });
    const opts = [['auto', '自动'], ...engines.map((e) => [e.id, e.available ? e.name : `${e.name}（没找到）`]), ['none', '不用 AI，手写']];
    const paintEngines = () =>
      fill(engineBox, 
        ...opts.map(([id, label]) => {
          const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(id === engine), class: id === engine ? 'on' : '' }, label);
          b.addEventListener('click', () => { engine = id; paintEngines(); });
          return b;
        }),
      );
    paintEngines();
    const engineNote = h('p', { class: 'footnote' }, engines.map((e) => `${e.name}：${e.note}`).join('；'));
    const save = h('button', { class: 'btn primary' }, replyMode ? '保存口吻' : '保存');
    save.addEventListener('click', async () => {
      save.disabled = true;
      const lines = (t) => t.value.split('\n').map((x) => x.trim()).filter(Boolean);
      const r = await api('/api/voice', { method: 'PUT', body: { tone: tone.value, examples: lines(examples), avoid: lines(avoid), engine } });
      save.disabled = false;
      toast(r.ok ? '已保存，之后起草都按这个来' : r.error?.message || '保存失败');
    });
    fill(
      panel,
      h('header', { class: 'panel-head' }, h('h2', {}, replyMode ? '回复口吻' : 'AI 设置'), h('span', { class: 'muted' }, replyMode ? 'AI 起草评论回复时照这个来' : '作品复盘和收藏总结用哪个 AI')),
      replyMode && h('label', { class: 'field-label' }, '你说话的感觉'),
      replyMode && tone,
      replyMode && h('label', { class: 'field-label' }, '你以前的回复示例（可选）'),
      replyMode && examples,
      replyMode && h('label', { class: 'field-label' }, '绝对不能做的事（一行一条）'),
      replyMode && avoid,
      h('label', { class: 'field-label' }, '用哪个 AI'),
      h('div', { class: 'scroll-x' }, engineBox),
      engineNote,
      h('p', { class: 'footnote' }, replyMode ? '评论是陌生人写的，AI 只负责写草稿，不能操作你的电脑；每条回复都要你看过、确认才会发出。' : 'AI 在你自己的电脑上运行，用你自己的 Codex / Claude Code 账号；它只能输出文字，不能操作你的电脑。'),
      h('div', { class: 'actions' }, save),
    );
  });
  return panel;
}

export async function render(root, { onAuthChange, profile = { niches: [], custom: [] }, onProfileChange, params, features = {} }) {
  const rows = h('div', { class: 'rows kv' }, loading());
  const loginBox = h('div', {});
  const loginBtn = h('button', { class: 'btn primary', hidden: true }, '扫码登录');

  fill(root, 
    h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, '连接与设置'), h('p', { class: 'muted' }, '抖管家通过抖音官方 CLI 连接你的账号，不经过任何第三方服务器。'))),
    nichePanel(profile, onProfileChange),
    voicePanel(features),
    h('section', { class: 'panel' }, h('header', { class: 'panel-head' }, h('h2', {}, '连接状态')), rows, h('div', { class: 'actions' }, loginBtn, h('button', { class: 'btn', onClick: () => render(root, { onAuthChange, profile, onProfileChange, params, features }) }, '重新检查')), loginBox),
    h(
      'section',
      { class: 'panel' },
      h('header', { class: 'panel-head' }, h('h2', {}, '你的数据在哪')),
      h('p', { class: 'muted' }, '作品每天的数据快照、AI 复盘结果、你的设置，都是普通的 JSON / Markdown 文件，存在下面这个文件夹里。可以随时打开看、备份，或者让 Claude、Codex 直接读它们帮你分析。'),
      h('p', { class: 'mono', id: 'data-home' }, '—'),
    ),
  );

  const section = params?.get('section');
  if (section) requestAnimationFrame(() => document.getElementById(section)?.scrollIntoView({ block: 'start' }));
  const health = await api('/api/health');
  if (!health.ok) {
    fill(rows, kv('本地服务', health.error?.message || '异常', true));
    return;
  }
  root.querySelector('#data-home').textContent = health.data.dataHome;
  if (!health.data.cliFound) {
    fill(rows, kv('官方 CLI', '没有安装。先把官方安装指南发给你的 AI，让它帮你装好。', true));
    return;
  }
  const status = await api('/api/auth/status');
  const s = status.ok ? status.data : null;
  const authed = s && s.loggedIn && !s.reauthorizationRequired;
  fill(rows, 
    kv('官方 CLI', `已安装 v${health.data.cliVersion || '?'}`),
    kv('抖音授权', !status.ok ? status.error?.message || '查不到' : authed ? '已授权' : '未登录', !authed),
    authed && s.expiresAt ? kv('令牌到期', `${fmtDate(s.expiresAt, true)}，到期后会自动续期`) : null,
  );
  loginBtn.hidden = authed;
  loginBtn.onclick = () => beginLogin(loginBox, loginBtn, () => {
    onAuthChange?.();
    render(root, { onAuthChange, profile, onProfileChange, params, features });
  });
}

function kv(k, v, alert = false) {
  return h('div', { class: 'row static' }, h('span', { class: 'row-title' }, k), h('span', { class: alert ? 'row-side alert' : 'row-side' }, v));
}

async function beginLogin(box, btn, done) {
  btn.disabled = true;
  const r = await api('/api/auth/login/begin', { method: 'POST' });
  btn.disabled = false;
  if (!r.ok) return fill(box, h('p', { class: 'alert' }, r.error?.message || '获取二维码失败'));
  if (r.data.status !== 'pending') return done();

  const expires = r.data.expiresAt ? new Date(r.data.expiresAt) : null;
  const msg = h('p', { class: 'muted' });
  const scanned = h('button', { class: 'btn primary' }, '我扫好了');
  let cancelled = false;
  fill(box, 
    h(
      'div',
      { class: 'login' },
      h('img', { src: r.data.qrUrl, alt: '抖音登录二维码', width: 200, height: 200 }),
      h(
        'div',
        {},
        h('p', {}, '请用抖音「扫一扫」扫描二维码，完成登录。使用前请阅读', h('a', { href: 'https://lf3-cdn-tos.draftstatic.com/obj/ies-hotsoon-draft/microapp/86028a46-aa98-44d8-96eb-7b6add11cbe9.html', target: '_blank', rel: 'noopener noreferrer' }, ' CLI 使用说明 '), '，了解可能的风险。'),
        expires && h('p', { class: 'muted' }, `二维码 ${fmtDate(r.data.expiresAt, true)} 前有效`),
        h('div', { class: 'actions' }, scanned, h('button', { class: 'btn', onClick: () => { cancelled = true; fill(box); } }, '取消')),
        msg,
      ),
    ),
  );

  scanned.addEventListener('click', async () => {
    scanned.disabled = true;
    cancelled = false;
    msg.textContent = '正在核对…';
    // 官方要求：串行检查，按 retry_after_seconds 等待，不重复请码
    for (let i = 0; i < 60 && !cancelled; i++) {
      if (expires && Date.now() > expires.getTime()) {
        msg.textContent = '二维码过期了，请重新获取。';
        break;
      }
      const c = await api('/api/auth/login/complete', { method: 'POST' });
      if (!c.ok) {
        msg.textContent = c.error?.message || '核对失败';
        break;
      }
      if (c.data.status === 'success') return done();
      if (c.data.status !== 'pending') {
        msg.textContent = `登录没有完成（${c.data.status}），可以重新获取二维码。`;
        break;
      }
      msg.textContent = '还没收到确认，请在手机上点「确认登录」…';
      await sleep(Math.max(2, c.data.retryAfterSeconds || 0) * 1000);
    }
    scanned.disabled = false;
  });
}
