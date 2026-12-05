// 赛道预设：每个赛道推荐的搜索关键词、重点看的指标。
// 指标说明：抖音开放接口能拿到 赞 / 评论 / 分享 / 收藏，比率都以点赞为分母，便于不同体量的作品横向比较。

export const METRICS = {
  collectRate: { label: '收藏率', calc: (w) => ratio(w.collects, w.likes), hint: '收藏 ÷ 点赞，越高说明内容越"有用"、值得反复看' },
  shareRate: { label: '分享率', calc: (w) => ratio(w.shares, w.likes), hint: '分享 ÷ 点赞，越高说明越愿意转给别人' },
  commentRate: { label: '评论率', calc: (w) => ratio(w.comments, w.likes), hint: '评论 ÷ 点赞，越高说明越能引发讨论、提问' },
};

function ratio(a, b) {
  if (a === null || a === undefined || !b) return null;
  return a / b;
}

export const NICHES = [
  { id: 'finance', name: '财经', match: ['理财','基金','股票','美股','a股','经济','赚钱','收入','副业','存钱','投资','财经','一人公司','创业','搞钱','消费','房价','利率'], keywords: ['理财', '基金定投', '美股', '经济形势', '存钱', '副业收入'], metrics: ['collectRate', 'shareRate'], tip: '财经内容观众爱收藏、爱转发给家人，收藏率和分享率最能看出干货程度。' },
  { id: 'knowledge', name: '知识博主', match: ['如何','怎么','为什么','方法','学习','科普','认知','原理','讲清楚','干货','书','思维','历史'], keywords: ['冷知识', '科普', '学习方法', '书单', '认知提升', '历史'], metrics: ['collectRate', 'commentRate'], tip: '知识类看收藏率判断"有用"，看评论率判断有没有引发思考和提问。' },
  { id: 'ai', name: 'AI 科技', match: ['ai','人工智能','大模型','chatgpt','claude','codex','gpt','agent','智能体','deepseek','豆包','编程','vibecoding','效率'], keywords: ['AI 工具', 'Claude Code', 'ChatGPT', 'AI 副业', '效率工具', '数码测评'], metrics: ['collectRate', 'shareRate'], tip: '工具教程类收藏率高说明观众想照着做，分享率高说明值得推荐给同事。' },
  { id: 'baby', name: '母婴', match: ['宝宝','育儿','母婴','孕','辅食','带娃','早教','奶粉','新生儿'], keywords: ['育儿经验', '辅食', '宝宝睡觉', '孕期', '早教', '母婴好物'], metrics: ['commentRate', 'collectRate'], tip: '母婴观众爱在评论区提问交流，评论率高说明戳中了真实困扰。' },
  { id: 'commerce', name: '带货', match: ['好物','开箱','推荐','测评','平替','必买','种草','链接','直播间','下单'], keywords: ['好物推荐', '开箱', '平价替代', '测评', '必买清单', '直播间'], metrics: ['commentRate', 'shareRate'], tip: '带货看评论（问价格、问链接）和分享（推荐给朋友），比单看点赞更接近购买意向。' },
  { id: 'beauty', name: '美妆', match: ['化妆','妆容','护肤','口红','粉底','彩妆','美妆','皮肤','敏感肌'], keywords: ['妆容教程', '护肤', '口红试色', '新手化妆', '平价彩妆', '敏感肌'], metrics: ['collectRate', 'commentRate'], tip: '美妆教程收藏率高说明想照着化，评论多常是在问色号和产品。' },
  { id: 'fashion', name: '穿搭', match: ['穿搭','衣服','搭配','通勤','显瘦','小个子','微胖','ootd','风格'], keywords: ['穿搭', '通勤穿搭', '小个子穿搭', '微胖穿搭', '秋冬穿搭', '配色'], metrics: ['collectRate', 'shareRate'], tip: '穿搭灵感型内容靠收藏，分享多说明大家想发给闺蜜看。' },
  { id: 'food', name: '美食', match: ['美食','做饭','菜谱','家常菜','减脂餐','探店','烘焙','好吃','吃'], keywords: ['家常菜', '减脂餐', '探店', '烘焙', '快手菜', '一人食'], metrics: ['collectRate', 'commentRate'], tip: '菜谱类看收藏率，探店类看评论里有没有人问地址。' },
  { id: 'life', name: '生活 Vlog', match: ['vlog','日常','独居','生活','留学','旅行','租房','自律','周末'], keywords: ['日常vlog', '独居', '留学生活', '自律', '租房改造', '旅行'], metrics: ['commentRate', 'shareRate'], tip: '生活类靠共鸣，评论率和分享率能看出观众有没有代入感。' },
];

export const nicheById = (id) => NICHES.find((n) => n.id === id) || null;

// 用户的赛道：预设 id 或自定义 { id: 'custom:xxx', name, keywords }
export function resolveNiches(profile) {
  const out = [];
  for (const id of profile?.niches || []) {
    const preset = nicheById(id);
    if (preset) out.push(preset);
  }
  for (const c of profile?.custom || []) {
    out.push({ id: `custom:${c.name}`, name: c.name, keywords: c.keywords || [], metrics: ['collectRate', 'commentRate'], tip: '自定义赛道默认看收藏率和评论率，之后可以按你的经验调整。' });
  }
  return out;
}

export function fmtRate(x) {
  if (x === null || x === undefined) return '—';
  return `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;
}
