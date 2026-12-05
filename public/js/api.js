// 只和本机服务通信，不直接碰抖音接口

export async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (method !== 'GET') headers['x-dou-butler'] = '1';
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  try {
    const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return await res.json().catch(() => ({ ok: false, error: { message: '服务返回的不是 JSON' } }));
  } catch {
    return { ok: false, error: { code: 'OFFLINE', message: '连不上本地服务，确认 npm start 还在运行' } };
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
