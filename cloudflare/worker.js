/**
 * 汉字骑士（Hanzi Knight）— 独立同步 + 只读统计 Worker
 *
 * 路由：
 *   GET  /api/state/:code      家庭码读取（KV: HK_KV）
 *   POST /api/state/:code      家庭码写入（KV: HK_KV）
 *   POST /api/log              结算批量上报（D1: hk_stats，kind: day_complete | answer | draw）
 *   GET  /admin?key=…          只读统计看板（HTML，需要 ADMIN_KEY）
 *   GET  /api/admin/data?key=… 只读统计数据（JSON，需要 ADMIN_KEY）
 *
 * 隐私边界：不存 IP、不存孩子原始错答文本、不存任何身份信息。
 */

const CODE_RE = /^\/api\/state\/([A-Za-z0-9]{4,12})$/;
const MAX_BODY = 128 * 1024;
const MAX_PAYLOAD = 120 * 1024;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', ...CORS };

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: JSON_HEADERS });
}

function bad(msg, status = 400) {
  return json({ error: msg }, status);
}

function clean(v, max = 40) {
  return String(v == null ? '' : v).slice(0, max);
}

function safeEqual(a, b) {
  const x = String(a || '');
  const y = String(b || '');
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

async function readBody(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) throw new Error('body too large');
  return JSON.parse(text || '{}');
}

/* ───────────────────────── 上报（D1） ───────────────────────── */

async function handleLog(request, env) {
  if (request.method !== 'POST') return bad('method not allowed', 405);

  let b;
  try { b = await readBody(request); } catch (e) { return bad('bad json'); }

  const code = clean(b.code, 12).toUpperCase();
  const kind = clean(b.kind, 20);

  if (kind === 'day_complete') {
    const r = b.round || {};
    const res = await env.hk_stats.prepare(`
      INSERT INTO rounds (code, day, stars, completed_days, correct, total)
      VALUES (?, ?, ?, ?, ?, ?)
    `).bind(
      code,
      Number(r.day) || 0,
      Number(r.stars) || 0,
      Number(r.completed_days) || 0,
      Number(r.correct) || 0,
      Number(r.total) || 0
    ).run();
    return json({ ok: true, id: res.meta && res.meta.last_row_id });
  }

  if (kind === 'answer') {
    const a = b.answer || {};
    await env.hk_stats.prepare(`
      INSERT INTO answers (round_id, code, day, item_id, mode, char, correct, ms)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      Number(a.round_id) || 0,
      code,
      Number(a.day) || 0,
      clean(a.item_id, 16),
      clean(a.mode, 16),
      clean(a.char, 8),
      a.correct ? 1 : 0,
      Number(a.ms) || 0
    ).run();
    return json({ ok: true });
  }

  if (kind === 'draw') {
    const d = b.draw || {};
    await env.hk_stats.prepare(`
      INSERT INTO draws (code, milestone, prize_id)
      VALUES (?, ?, ?)
    `).bind(
      code,
      Number(d.milestone) || 0,
      clean(d.prize_id, 24)
    ).run();
    return json({ ok: true });
  }

  return bad('unknown kind');
}

/* ───────────────────────── 看板数据（UTC+8） ───────────────────────── */

async function adminData(env, days) {
  const since = `-${Number(days) || 14} days`;

  const [totals, recent, weakChars, byMode, recentDraws] = await env.hk_stats.batch([
    env.hk_stats.prepare(`
      SELECT COUNT(*)                    AS rounds,
             COALESCE(MAX(completed_days), 0) AS max_days,
             COALESCE(SUM(correct), 0)   AS correct,
             COALESCE(SUM(total), 0)     AS total,
             COUNT(DISTINCT code)        AS families
      FROM rounds WHERE created_at >= datetime('now', ?)
    `).bind(since),

    env.hk_stats.prepare(`
      SELECT id, code, day, stars, completed_days, correct, total,
             datetime(created_at, '+8 hours') AS created_at
      FROM rounds WHERE created_at >= datetime('now', ?)
      ORDER BY id DESC LIMIT 20
    `).bind(since),

    env.hk_stats.prepare(`
      SELECT char, COUNT(*) AS tries, SUM(correct) AS ok
      FROM answers WHERE created_at >= datetime('now', ?)
      GROUP BY char HAVING tries >= 1
      ORDER BY (1.0 * ok / tries) ASC, tries DESC LIMIT 12
    `).bind(since),

    env.hk_stats.prepare(`
      SELECT mode, COUNT(*) AS n, SUM(correct) AS ok
      FROM answers WHERE created_at >= datetime('now', ?)
      GROUP BY mode ORDER BY n DESC
    `).bind(since),

    env.hk_stats.prepare(`
      SELECT code, milestone, prize_id,
             datetime(created_at, '+8 hours') AS created_at
      FROM draws WHERE created_at >= datetime('now', ?)
      ORDER BY id DESC LIMIT 20
    `).bind(since),
  ]);

  return {
    window_days: Number(days) || 14,
    totals: (totals.results && totals.results[0]) || {},
    recent: recent.results || [],
    weak_chars: weakChars.results || [],
    by_mode: byMode.results || [],
    recent_draws: recentDraws.results || [],
  };
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function pct(a, b) {
  return b ? Math.round((a / b) * 100) : 0;
}

const PRIZE_NAMES = { pen: '签字笔', ruler: '尺子', agate: '玛瑙石' };
const MODE_NAMES = { trap: '微笔画找茬', phonetic: '偏旁拼字', morph: '象形猜字' };

function adminPage(d) {
  const t = d.totals || {};
  const acc = pct(t.correct || 0, t.total || 0);

  const rows = (d.recent || []).map(r => `
    <tr>
      <td class="dim">${esc(r.created_at)}</td>
      <td>第 ${esc(r.day)} 天</td>
      <td class="num">${esc(r.completed_days)}/10</td>
      <td class="num">${esc(r.stars)}</td>
      <td class="num">${pct(r.correct, r.total)}%</td>
      <td class="num dim">${esc(r.correct)}/${esc(r.total)}</td>
    </tr>`).join('') || '<tr><td colspan="6" class="dim" style="text-align:center;padding:18px">还没有打卡记录</td></tr>';

  const weak = (d.weak_chars || []).map(w => `
    <li><b>${esc(w.char)}</b><span class="dim">${esc(w.ok)}/${esc(w.tries)}</span></li>`).join('')
    || '<li class="dim">暂无数据</li>';

  const modes = (d.by_mode || []).map(x => `
    <li><span>${esc(MODE_NAMES[x.mode] || x.mode)}</span><span class="dim">${pct(x.ok, x.n)}% · ${esc(x.n)} 题</span></li>`).join('')
    || '<li class="dim">—</li>';

  const draws = (d.recent_draws || []).map(x => `
    <li><span>第 ${esc(x.milestone)} 天 · ${esc(PRIZE_NAMES[x.prize_id] || x.prize_id)}</span><span class="dim">${esc(x.created_at)}</span></li>`).join('')
    || '<li class="dim">还没有抽奖记录</li>';

  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>汉字骑士 · 学情看板</title>
<style>
  :root{--bg:#f0f9ff;--panel:#ffffff;--line:#bae6fd;--fg:#0f172a;--dim:#64748b;--accent:#0284c7}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 -apple-system,"PingFang SC",system-ui,sans-serif}
  .wrap{max-width:920px;margin:0 auto;padding:24px 16px 60px}
  h1{font-size:19px;margin:0 0 4px}
  .sub{color:var(--dim);font-size:12.5px;margin-bottom:20px}
  .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px;margin-bottom:18px}
  .card{background:var(--panel);border:2px solid var(--line);border-radius:14px;padding:14px}
  .card .k{color:var(--dim);font-size:12px;margin-bottom:6px}
  .card .v{font-size:26px;font-weight:800;color:var(--accent)}
  .card .v small{font-size:13px;font-weight:600;color:var(--dim)}
  .panel{background:var(--panel);border:2px solid var(--line);border-radius:14px;padding:14px;margin-bottom:14px}
  .panel h2{font-size:13px;color:var(--dim);margin:0 0 10px;font-weight:700}
  table{width:100%;border-collapse:collapse;font-size:13px}
  th{text-align:left;color:var(--dim);font-weight:600;font-size:12px;padding:0 6px 6px;border-bottom:1px solid var(--line)}
  td{padding:7px 6px;border-bottom:1px solid #e2e8f0}
  tr:last-child td{border-bottom:none}
  .num{text-align:right;font-variant-numeric:tabular-nums}
  .dim{color:var(--dim)}
  ul{list-style:none;margin:0;padding:0}
  li{display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #e2e8f0;font-size:13px}
  li:last-child{border-bottom:none}
  .two{display:grid;grid-template-columns:1fr 1fr;gap:14px}
  @media(max-width:640px){.two{grid-template-columns:1fr}}
  .foot{color:var(--dim);font-size:11.5px;margin-top:18px;text-align:center}
</style></head>
<body><div class="wrap">
  <h1>🛡️ 汉字骑士 · 学情看板</h1>
  <div class="sub">最近 ${esc(d.window_days)} 天（UTC+8）· 不含 IP、不含原始错答输入</div>

  <div class="cards">
    <div class="card"><div class="k">完成打卡次数</div><div class="v">${esc(t.rounds || 0)}</div></div>
    <div class="card"><div class="k">最高完成天数</div><div class="v">${esc(t.max_days || 0)}<small>/10</small></div></div>
    <div class="card"><div class="k">平均正确率</div><div class="v">${acc}<small>%</small></div></div>
    <div class="card"><div class="k">活跃家庭码</div><div class="v">${esc(t.families || 0)}</div></div>
  </div>

  <div class="panel">
    <h2>最近打卡</h2>
    <table>
      <thead><tr><th>时间（UTC+8）</th><th>关卡</th><th class="num">完成进度</th><th class="num">星星</th><th class="num">正确率</th><th class="num">题数</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>

  <div class="two">
    <div class="panel"><h2>最需要巩固的汉字（TOP12）</h2><ul>${weak}</ul></div>
    <div class="panel"><h2>各题型正确率</h2><ul>${modes}</ul></div>
  </div>

  <div class="panel">
    <h2>抽奖记录</h2>
    <ul>${draws}</ul>
  </div>

  <div class="foot">刷新即最新 · 数据来自 Cloudflare D1（hk-stats）</div>
</div></body></html>`;
}

/* ───────────────────────── 主入口 ───────────────────────── */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });

    /* 家庭码同步（KV: HK_KV） */
    const m = path.match(CODE_RE);
    if (m) {
      const code = m[1].toUpperCase();
      const key = 'state:' + code;

      if (request.method === 'GET') {
        const raw = await env.HK_KV.get(key);
        if (!raw) return json({ code, payload: null, updated_at: null });
        let rec;
        try { rec = JSON.parse(raw); } catch (e) { rec = {}; }
        return json({ code, payload: rec.payload || null, updated_at: rec.updated_at || null });
      }

      if (request.method === 'POST') {
        let body;
        try { body = await readBody(request); } catch (e) { return bad('bad json'); }
        const payload = body && typeof body.payload === 'object' && body.payload ? body.payload : null;
        if (!payload) return bad('payload required');
        if (JSON.stringify(payload).length > MAX_PAYLOAD) return json({ error: 'payload too large' }, 413);
        const updated_at = new Date().toISOString();
        await env.HK_KV.put(key, JSON.stringify({ payload, updated_at }));
        return json({ ok: true, code, updated_at });
      }

      return bad('method not allowed', 405);
    }

    /* 结算统计上报（D1: hk_stats） */
    if (path === '/api/log') return handleLog(request, env);

    /* 只读看板：口令校验 */
    if (path === '/admin' || path === '/api/admin/data') {
      const expected = env.ADMIN_KEY;
      if (!expected) return bad('ADMIN_KEY 未配置：wrangler secret put ADMIN_KEY', 503);

      const given = url.searchParams.get('key') || '';
      if (!safeEqual(given, expected)) {
        return new Response('401 Unauthorized', {
          status: 401,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }

      const days = Math.min(Math.max(Number(url.searchParams.get('days')) || 14, 1), 90);
      const data = await adminData(env, days);

      if (path === '/api/admin/data') return json(data);
      return new Response(adminPage(data), {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }

    return json({ error: 'not found' }, 404);
  },
};
