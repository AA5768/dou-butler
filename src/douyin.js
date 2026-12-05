// 把官方 CLI 的原始输出整理成网页要用的干净数据。
// 抖音返回的字段命名不统一（有的驼峰、有的下划线），都在这里收口。

const https = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u : '');
const num = (x) => (x === undefined || x === null || x === '' ? null : Number(x));

// OpenAPI 命令的业务数据在 data.data，err_no 为 0 才算成功
export function openApiData(result) {
  if (!result?.ok) return null;
  const outer = result.data || {};
  if (typeof outer.err_no === 'number' && outer.err_no !== 0) return null;
  return outer.data ?? null;
}

// 评论接口的数据包在 http_responses 里
export function commentData(result) {
  if (!result?.ok) return null;
  const resp = result.data?.http_responses?.[0]?.body;
  if (resp && (resp.err_no === 0 || resp.err_no === undefined)) return resp.data ?? null;
  return openApiData(result);
}

export function mapAccount(userInfo) {
  const u = userInfo || {};
  return {
    nickname: u.Nickname || '',
    signature: u.Signature || '',
    avatar: https(u.AvatarMedium?.url_list?.[0] || u.AvatarThumb?.url_list?.[0]),
    followers: Number(u.FollowerCount ?? 0),
    totalFavorited: Number(u.TotalFavorited ?? 0),
    following: Number(u.FollowingCount ?? 0),
    works: Number(u.AwemeCount ?? 0),
  };
}

// 作品：兼容 video get（ItemInfo.BaseInfo…）和搜索结果（item_id/title/statistics）两种形状
export function mapWork(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw.ItemInfo || raw;
  const base = item.BaseInfo || {};
  const stats = item.StatisticsInfo || raw.statistics || raw.Statistics || {};
  const id = String(base.Id || raw.item_id || raw.aweme_id || raw.AwemeId || raw.ItemId || '');
  if (!/^\d+$/.test(id)) return null;
  const created = num(base.CreateTime ?? raw.create_time ?? raw.CreateTime);
  return {
    id,
    title: base.ItemTitle || base.Desc || raw.title || raw.desc || raw.Desc || '',
    caption: base.Caption || base.Desc || raw.desc || '',
    createdAt: created ? new Date(created * 1000).toISOString() : null,
    durationSec: raw.duration ? Math.round(Number(raw.duration) / 1000) : null,
    cover: https(raw.cover || raw.Cover),
    author: raw.nickname || raw.Nickname || '',
    authorAvatar: https(raw.avatar),
    link: https(item.ShareInfo?.Url || raw.link || raw.share_url),
    likes: num(stats.DiggCountI64 ?? stats.digg_count ?? stats.DiggCount),
    comments: num(stats.CommentCountI64 ?? stats.comment_count ?? stats.CommentCount),
    shares: num(stats.ShareCountI64 ?? stats.share_count ?? stats.ShareCount),
    collects: num(stats.CollectCount ?? stats.collect_count),
    aiText: typeof raw.high_quality_text === 'string' ? raw.high_quality_text : null,
  };
}

export function worksFromVideoGet(result) {
  const data = openApiData(result);
  const info = data?.VideoInfo || {};
  return Object.values(info).map(mapWork).filter(Boolean);
}

export function mapComment(c) {
  return {
    id: String(c.cid || ''),
    text: typeof c.text === 'string' ? c.text : '',
    likes: Number(c.digg_count ?? 0),
    createdAt: c.create_time ? new Date(Number(c.create_time) * 1000).toISOString() : null,
    nickname: c.user?.nickname || c.user?.nick_name || '',
    replies: Array.isArray(c.reply_comment) ? c.reply_comment.length : 0,
    isReply: c.reply_id && c.reply_id !== '0',
  };
}

// 从用户粘贴的内容里找作品 ID：纯数字、douyin.com/video/xxx、modal_id=xxx、分享文案里的链接
export function extractWorkId(input) {
  const text = String(input || '').trim();
  if (/^\d{15,25}$/.test(text)) return { id: text };
  const patterns = [/\/video\/(\d{15,25})/, /\/note\/(\d{15,25})/, /modal_id=(\d{15,25})/, /\/share\/video\/(\d{15,25})/];
  for (const re of patterns) {
    const m = re.exec(text);
    if (m) return { id: m[1] };
  }
  const short = /https:\/\/v\.douyin\.com\/[A-Za-z0-9_-]+\/?/.exec(text);
  if (short) return { shortLink: short[0] };
  return {};
}

// 解析 v.douyin.com 短链：只请求这一个域名，不跟随跳转，只读 Location 头
export async function resolveShortLink(url, fetchImpl = fetch) {
  if (!/^https:\/\/v\.douyin\.com\/[A-Za-z0-9_-]+\/?$/.test(url)) return null;
  try {
    const res = await fetchImpl(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(8000) });
    const loc = res.headers.get('location') || '';
    return extractWorkId(loc).id || null;
  } catch {
    return null;
  }
}
