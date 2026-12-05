// 分身工坊：创建分身 → （需要时）同意协议 → 写人设 → 开通场景 → 克隆音色
// 每一步会改动你的账号，所以都要在确认框里点头；协议还要单独勾选"已阅读并同意"。
import { h, fill, add, loading, errorState, toast, confirmDialog, removedNotice } from '../ui.js';
import { api } from '../api.js';
import { encodeWav, recordingSupported } from '../audio.js';

const SCENES = [
  ['comment', '作品评论区', '有人在你的作品下评论时，分身按你的人设自动回复。', '开通后，你作品下的新评论会由分身自动回复，回复会公开显示在评论区。'],
  ['format', 'AI 聊天', '粉丝在你主页进入和分身的 AI 聊天窗口，像和你本人聊天。', '开通后，粉丝可以在你的主页和分身聊天，分身按你的人设回答。'],
  ['im_doppe_single_chat', '私信', '粉丝私信你时，分身自动回复。', '开通后，粉丝给你发私信时会先由分身自动回复。'],
];

export async function render(root, { fresh = false, niches = [] } = {}) {
  const statusPanel = h('section', { class: 'panel' }, loading());
  const mainBox = h('div', { class: 'stack' });
  fill(
    root,
    h('header', { class: 'page-head' }, h('div', {}, h('h1', {}, '分身工坊'), h('p', { class: 'muted' }, '让抖音官方的 AI 分身替你回评论、回私信。官方托管在云端，电脑关机也照常工作。')), h('a', { class: 'btn', href: '#/avatar?fresh=1' }, '刷新状态')),
    statusPanel,
    mainBox,
    h(
      'section',
      { class: 'panel' },
      h('header', { class: 'panel-head' }, h('h2', {}, '两种运行方式')),
      h(
        'div',
        { class: 'compare' },
        h('div', {}, h('h3', {}, '官方托管（现在支持）'), h('p', { class: 'muted' }, '零代码。抖音官方提供大模型，按你的人设回复，也可以克隆你的声音。')),
        h('div', {}, h('h3', {}, '自己写代码定制（之后支持）'), h('p', { class: 'muted' }, '官方给一个 Node.js 模板，可以自定义开场白、推荐问题，在私信里发卡片和资料。')),
      ),
    ),
  );

  const [st, me] = await Promise.all([api(`/api/avatar/status${fresh ? '?fresh=1' : ''}`), api('/api/me')]);
  if (!st.ok && st.error?.code === 'CAPABILITY_REMOVED') {
    return fill(statusPanel, removedNotice('官方暂时关闭了分身接口', '抖音官方 2026-12-04 深夜开始，分身相关的接口也返回"已下线"。官方 CLI 里的分身命令还在，可能是还在调整。抖管家会自动检测，接口恢复后这里就能用。'));
  }
  if (!st.ok) return fill(statusPanel, errorState(st.error, () => render(root, { fresh: true, niches })));
  const d = st.data;
  const account = me.ok ? me.data.account : null;
  const rerender = () => render(root, { fresh: true, niches });

  const label = { yes: ['已创建', 'ok'], no: ['还没创建', ''], unknown: ['查不清', 'warn'] }[d.exists] || ['查不清', 'warn'];
  fill(
    statusPanel,
    h('header', { class: 'panel-head' }, h('h2', {}, '你的分身'), h('span', { class: `tag ${label[1]}` }, label[0])),
    h('p', { class: 'muted' }, account ? `当前授权的抖音账号：${account.nickname}` : '当前已登录（官方已不再提供账号资料，这里显示不了昵称）'),
    d.exists === 'yes' && h('p', { class: 'footnote' }, d.scenes.length ? `已开通：${d.scenes.map((s) => `${s.name}（${s.mode}）`).join('、')}` : '分身已建好，还没开通任何场景，所以现在不会自动回复任何人。'),
    d.exists === 'unknown' && h('p', { class: 'footnote alert' }, '暂时查不清这个账号是否已经有分身。为了避免重复创建，先不提供创建按钮，稍后点「刷新状态」再看。'),
  );

  if (d.exists === 'no') add(mainBox, createPanel({ account, niches, pendingAgreement: d.pendingAgreement, onDone: rerender }));
  if (d.exists === 'yes') add(mainBox, profilePanel(d.profile, rerender), scenesPanel(d.scenes, rerender), voicePanel(d.voice, rerender));
  if (d.exists === 'no') add(mainBox, scenesPanel([], rerender, true));
}

// —— 创建 ——
function suggestProfile(account, niches) {
  const parts = [];
  if (account?.nickname) parts.push(`我是${account.nickname}。`);
  if (account?.signature) parts.push(account.signature.split('\n')[0]);
  if (niches.length) parts.push(`主要聊${niches.map((n) => n.name).join('、')}相关的内容。`);
  parts.push('说话像朋友聊天一样自然，不说空话；不留联系方式、不给具体投资建议。');
  return parts.join('\n');
}

function createPanel({ account, niches, pendingAgreement, onDone }) {
  let mode = 'auto';
  const area = h('textarea', { class: 'field', rows: 5, maxlength: '1000', 'aria-label': '分身人设' });
  area.value = suggestProfile(account, niches);
  const customBox = h('div', { hidden: true }, h('label', { class: 'field-label' }, '分身人设（可以改）'), area, h('p', { class: 'footnote' }, '人设决定分身怎么介绍自己、用什么语气说话。以后随时能改。'));
  const seg = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': '人设来源' });
  const opts = [['auto', '按我的视频自动生成'], ['custom', '我自己写']];
  const paint = () => {
    fill(seg, opts.map(([id, text]) => {
      const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(id === mode), class: id === mode ? 'on' : '' }, text);
      b.addEventListener('click', () => { mode = id; customBox.hidden = mode !== 'custom'; paint(); });
      return b;
    }));
  };
  paint();
  const btn = h('button', { class: 'btn primary' }, '创建分身');
  const msg = h('p', { class: 'footnote' });

  btn.addEventListener('click', async () => {
    const profile = mode === 'custom' ? area.value.trim() : '';
    if (mode === 'custom' && !profile) return area.focus();
    const ok = await confirmDialog({
      title: '确认创建 AI 分身',
      confirmLabel: '确认创建',
      body: h(
        'div',
        {},
        h('p', {}, `会在抖音账号「${account?.nickname || '当前授权账号'}」上创建一个 AI 分身。`),
        h('p', { class: 'muted' }, mode === 'custom' ? '人设：' : '人设：根据你已发布的视频自动生成（需要几分钟）'),
        mode === 'custom' && h('p', { class: 'confirm-reply pre' }, profile),
        h('p', { class: 'footnote' }, '创建后还没开通任何场景，不会自动回复任何人。开通哪个场景，下一步再由你决定。'),
      ),
    });
    if (!ok) return;
    btn.disabled = true;
    btn.textContent = mode === 'custom' ? '正在创建…' : '正在创建，需要几分钟，请稍等…';
    const r = await api('/api/avatar/create', { method: 'POST', body: { confirm: true, profile } });
    btn.disabled = false;
    btn.textContent = '创建分身';
    handleCreateResult(r, msg, onDone);
  });

  const panel = h(
    'section',
    { class: 'panel' },
    h('header', { class: 'panel-head' }, h('h2', {}, '第一步：创建分身')),
    h('p', { class: 'muted' }, '先选分身的人设从哪来。'),
    h('div', { class: 'scroll-x' }, seg),
    customBox,
    h('div', { class: 'actions' }, btn),
    msg,
  );
  if (pendingAgreement) add(panel, h('div', { class: 'notice' }, h('span', {}, h('strong', {}, '还差一步：'), ' 上次创建时需要同意服务协议。再点一次「创建分身」会重新显示协议。')));
  return panel;
}

function handleCreateResult(r, msg, onDone) {
  if (r.ok) {
    toast(r.data.message);
    return onDone();
  }
  if (r.error?.code === 'AGREEMENT_REQUIRED') return agreementDialog(r.data?.links || [], msg, onDone);
  msg.textContent = r.error?.message || '创建失败';
  msg.classList.add('alert');
}

// 协议：原样展示链接；必须勾选"已阅读并同意"才能继续
async function agreementDialog(links, msg, onDone) {
  const check = h('input', { type: 'checkbox', class: 'check', id: 'agree-check' });
  const body = h(
    'div',
    {},
    h('p', {}, '创建分身前，抖音要求你先阅读并同意分身服务协议：'),
    links.length
      ? h('ul', { class: 'link-list' }, links.map((u) => h('li', {}, h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, u))))
      : h('p', { class: 'alert' }, '这次没有拿到协议链接。为了不在你没看过协议的情况下同意，建议先不要继续，稍后重试。'),
    h('label', { class: 'agree', for: 'agree-check' }, check, '我已阅读并同意以上协议'),
    h('p', { class: 'footnote' }, '这个同意由你本人决定，抖管家不会替你勾选。不同意的话点「再看看」就行，不会创建分身。'),
  );
  const pending = confirmDialog({ title: '需要同意服务协议', body, confirmLabel: '同意并继续创建' });
  const okBtn = document.querySelector('.modal .btn.primary');
  okBtn.disabled = true;
  check.addEventListener('change', () => (okBtn.disabled = !check.checked || !links.length));
  const yes = await pending;
  if (!yes || !check.checked) {
    msg.textContent = '你还没有同意协议，所以没有创建分身。';
    return;
  }
  msg.textContent = '正在保存你的同意并继续创建…';
  const r = await api('/api/avatar/agreement', { method: 'POST', body: { confirm: true, agreed: true } });
  handleCreateResult(r, msg, onDone);
}

// —— 人设 ——
function profilePanel(profile, onDone) {
  const area = h('textarea', { class: 'field', rows: 5, maxlength: '1000', 'aria-label': '分身人设' });
  area.value = profile?.text || '';
  const save = h('button', { class: 'btn primary' }, '更新人设');
  save.addEventListener('click', async () => {
    const text = area.value.trim();
    if (!text) return area.focus();
    if (text === (profile?.text || '').trim()) return toast('人设没有变化');
    const ok = await confirmDialog({ title: '确认更新分身人设', confirmLabel: '确认更新', body: h('div', {}, h('p', {}, '分身之后会按这个人设回复：'), h('p', { class: 'confirm-reply pre' }, text), h('p', { class: 'footnote' }, '只影响"官方托管"的场景。提交后抖音会审核，不通过会告诉你原因。')) });
    if (!ok) return;
    save.disabled = true;
    const r = await api('/api/avatar/profile', { method: 'PUT', body: { confirm: true, profile: text } });
    save.disabled = false;
    toast(r.ok ? r.data.message : r.error?.message || '更新失败');
    if (r.ok) onDone();
  });
  return h(
    'section',
    { class: 'panel' },
    h('header', { class: 'panel-head' }, h('h2', {}, '分身人设'), h('span', { class: 'muted' }, profile?.text ? '分身现在的自我介绍' : '人设还在生成，或者还没有')),
    area,
    h('div', { class: 'actions' }, save),
  );
}

// —— 场景 ——
function scenesPanel(scenes, onDone, locked = false) {
  const on = new Map(scenes.map((s) => [s.id, s]));
  return h(
    'section',
    { class: 'panel' },
    h('header', { class: 'panel-head' }, h('h2', {}, locked ? '第二步：开通场景（建好分身后）' : '开通场景'), h('span', { class: 'muted' }, '开哪个由你决定，可以随时关')),
    h(
      'div',
      { class: 'rows' },
      SCENES.map(([id, name, desc, effect]) => {
        const isOn = on.has(id);
        const btn = h('button', { class: isOn ? 'btn small' : 'btn small primary', disabled: locked }, isOn ? '关闭' : '开通');
        btn.addEventListener('click', async () => {
          const ok = await confirmDialog({
            title: isOn ? `确认关闭「${name}」` : `确认开通「${name}」`,
            confirmLabel: isOn ? '确认关闭' : '确认开通',
            body: h('div', {}, h('p', {}, isOn ? `关闭后，分身不再在「${name}」自动回复。` : effect), !isOn && h('p', { class: 'footnote' }, '运行方式：官方托管（零代码）。开通后建议先用小号去试一下效果。')),
          });
          if (!ok) return;
          btn.disabled = true;
          btn.textContent = '处理中…';
          const r = await api(`/api/avatar/scenes/${id}/${isOn ? 'close' : 'activate'}`, { method: 'POST', body: { confirm: true } });
          toast(r.ok ? r.data.message : r.error?.message || '操作失败');
          onDone();
        });
        return h(
          'div',
          { class: 'row static' },
          h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, name, isOn && h('span', { class: 'tag ok' }, `已开通 · ${on.get(id).mode}`)), h('span', { class: 'row-meta' }, desc)),
          h('span', { class: 'row-side' }, btn),
        );
      }),
    ),
    h('p', { class: 'footnote' }, '群聊场景目前不支持通过这里开通，要在抖音 App 里操作。'),
  );
}

// —— 音色 ——
function voicePanel(voice, onDone) {
  const stateText = { ready: ['已就绪', 'ok'], generating: ['生成中', 'warn'], failed: ['生成失败', 'warn'], none: ['还没创建', ''], unknown: ['查不到', 'warn'] }[voice?.state] || ['查不到', 'warn'];
  const scriptBox = h('div', {});
  const preview = h('div', { class: 'voice-preview' });
  const uploadInfo = h('p', { class: 'footnote' }, voice?.hasUpload ? '已有一段录音，可以直接提交，或者重新录。' : '');
  const recBtn = h('button', { class: 'btn' }, '开始录音');
  const fileIn = h('input', { type: 'file', accept: '.m4a,.mp3,.wav,audio/mp4,audio/mpeg,audio/wav', class: 'visually-hidden', id: 'voice-file' });
  const submit = h('button', { class: 'btn primary', disabled: !voice?.hasUpload }, '提交，生成我的音色');
  let recordText = '';
  let recorder = null;

  api('/api/avatar/voice/config').then((r) => {
    if (!r.ok) return fill(scriptBox, h('p', { class: 'alert small' }, r.error?.message || '读不到朗读文案'));
    recordText = r.data.recordText;
    fill(scriptBox, h('label', { class: 'field-label' }, '照着读这段话（尽量在安静的地方，正常语速）'), h('p', { class: 'script' }, recordText));
  });

  async function uploadBlob(blob, format) {
    if (blob.size > 8 * 1024 * 1024) return toast('录音超过 8 MB，短一点再试');
    uploadInfo.textContent = '正在保存录音…';
    try {
      const res = await fetch('/api/avatar/voice/upload', { method: 'POST', headers: { 'x-dou-butler': '1', 'x-audio-format': format }, body: blob });
      const r = await res.json();
      if (!r.ok) throw new Error(r.error?.message || '保存失败');
      uploadInfo.textContent = `录音已保存（${format}，${(r.data.size / 1024).toFixed(0)} KB）。先听一下，满意再提交。`;
      fill(preview, h('audio', { controls: true, src: URL.createObjectURL(blob) }));
      submit.disabled = false;
    } catch (err) {
      uploadInfo.textContent = err.message;
    }
  }

  recBtn.addEventListener('click', async () => {
    if (recorder) return recorder.stop();
    if (!recordingSupported()) return toast('这个浏览器不支持录音，可以上传录好的文件');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const chunks = [];
      recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        recorder = null;
        recBtn.textContent = '重新录音';
        recBtn.classList.remove('recording');
        // 浏览器录的是 webm 等格式，抖音只收 m4a/mp3/wav，这里转成 wav
        const wav = await encodeWav(new Blob(chunks));
        uploadBlob(wav, 'wav');
      };
      recorder.start();
      recBtn.textContent = '■ 停止录音';
      recBtn.classList.add('recording');
    } catch {
      toast('没拿到麦克风权限');
    }
  });

  fileIn.addEventListener('change', () => {
    const f = fileIn.files[0];
    if (!f) return;
    const ext = f.name.split('.').pop().toLowerCase();
    if (!['m4a', 'mp3', 'wav'].includes(ext)) return toast('只支持 m4a、mp3、wav');
    uploadBlob(f, ext);
  });

  submit.addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: '确认生成分身音色',
      confirmLabel: '确认提交',
      body: h('div', {}, h('p', {}, '会把刚才的录音上传给抖音，克隆成你的分身音色，用在 AI 聊天里。'), voice?.state === 'ready' && h('p', { class: 'alert' }, '你已经有一个音色了，提交新的会替换掉旧的。'), h('p', { class: 'footnote' }, '生成需要几分钟。')),
    });
    if (!ok) return;
    submit.disabled = true;
    const r = await api('/api/avatar/voice/create', { method: 'POST', body: { confirm: true, text: recordText } });
    toast(r.ok ? r.data.message : r.error?.message || '提交失败');
    onDone();
  });

  const listen = h('button', { class: 'btn' }, '试听我的分身声音');
  listen.addEventListener('click', async () => {
    listen.disabled = true;
    const r = await api('/api/avatar/voice/preview', { method: 'POST', body: {} });
    listen.disabled = false;
    if (!r.ok) return toast(r.error?.message || '试听失败');
    fill(preview, h('audio', { controls: true, autoplay: true, src: r.data.audioUrl }));
  });

  return h(
    'section',
    { class: 'panel' },
    h('header', { class: 'panel-head' }, h('h2', {}, '分身音色'), h('span', { class: `tag ${stateText[1]}` }, stateText[0])),
    h('p', { class: 'muted' }, '录一段话，克隆成你的声音，粉丝在 AI 聊天里听到的就是"你"在说话。'),
    voice?.state === 'ready' && h('div', { class: 'actions' }, listen),
    voice?.state === 'generating' && h('p', { class: 'footnote' }, '新音色正在生成，过几分钟点「刷新状态」。生成好之前不会显示"已就绪"。'),
    scriptBox,
    h('div', { class: 'actions' }, recBtn, h('label', { class: 'btn', for: 'voice-file' }, '上传录音文件'), fileIn, submit),
    uploadInfo,
    preview,
  );
}
