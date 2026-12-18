import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { createServer } from 'node:http';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { discover, load } from './pilot-spaces.mjs';
import { service } from './pilot-service.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const key = randomBytes(24).toString('base64url');
const page = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Agent Mail Pilot</title><style>
:root{color-scheme:dark;font:16px system-ui;background:#111827;color:#e5e7eb}body{max-width:900px;margin:32px auto;padding:0 16px}h1{font-size:1.6rem}#spaces{display:grid;gap:12px}.card{border:1px solid #374151;border-radius:12px;padding:16px;background:#1f2937}.head{display:flex;justify-content:space-between;gap:12px}.ok{color:#34d399}.bad{color:#fbbf24}.muted{color:#9ca3af}.event{font:14px ui-monospace,monospace;border-top:1px solid #374151;padding:9px 0;overflow-wrap:anywhere}
</style><body><h1>Agent Mail Pilot</h1><p class="muted">本机只读状态 · 约每 3 秒刷新 · 不显示消息正文或项目路径</p><main id="spaces">加载中…</main><h2>最近通信与耗时</h2><section id="events" class="card">等待运行事件…</section><script>
const k=${JSON.stringify(key)};
async function refresh(){try{const r=await fetch('/api?key='+encodeURIComponent(k));if(!r.ok)throw Error('本机状态读取失败');const d=await r.json();document.querySelector('#spaces').innerHTML=d.spaces.map(s=>'<article class="card"><div class="head"><b>'+esc(s.name)+' · '+esc(s.mailbox)+'</b><span class="'+(s.health==='healthy'?'ok':'bad')+'">'+esc(s.health||'unknown')+'</span></div><p>授权：'+esc((s.peers||[]).join(', ')||'无')+'　聊天：'+(s.chat?'已开启':'关闭')+'</p><p>阶段：'+esc(s.phase||'—')+'　轮询失败：'+(s.pollFailures||0)+'　下次轮询：'+(s.nextPollInMs==null?'—':(s.nextPollInMs/1000).toFixed(1)+' 秒')</p><p class="muted">运行 '+((s.uptimeMs||0)/60000).toFixed(1)+' 分钟 · 最近活动 UTC '+esc(s.latestActivityAt||'—')+' · 恢复：'+esc(s.recovery||'无记录')+'</p></article>').join('')||'未配置空间';document.querySelector('#events').innerHTML=d.events.map(e=>'<div class="event">'+esc(e)+'</div>').join('')||'暂无事件'}catch(e){document.querySelector('#spaces').textContent=e.message}}
refresh();setInterval(refresh,3000);
</script></body></html>`;

async function readTail(path, size) {
  return new Promise((resolve, reject) => {
    const chunks = []; const stream = createReadStream(path, { start: Math.max(0, size - 65536) });
    stream.on('data', chunk => chunks.push(chunk)); stream.on('error', reject); stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

export async function dashboardSnapshot(profile) {
  const spaces = [], events = [];
  const profiles = Array.isArray(profile?.routes)
    ? profile.routes.map(route => ({ name: route.mailbox, home: profile.home, config: { agent: route.mailbox, peers: route.peers.split(',').filter(Boolean), chatSince: route.chatSince, backend: route.backend } }))
    : profile ? [profile] : discover().map(item => ({ ...item, config: load(item) }));
  const buses = new Set(profiles.map(item => item.config?.backend).filter(Boolean));
  if (buses.size > 1) throw new Error('Start one dashboard per communication space; multiple trust boundaries cannot be combined.');
  for (const item of profiles) {
    const config = item.config;
    if (!config) continue;
    const legacy = Array.isArray(profile?.routes);
    const status = legacy
      ? { health: 'legacy', phase: 'external scheduler', pollFailures: 0, nextPollInMs: null, uptimeMs: 0 }
      : await service({ root, home: item.home, config, env: process.env, action: 'status' }).catch(() => ({}));
    spaces.push({ name: item.name ?? 'custom', mailbox: config.agent, peers: config.peers, chat: Boolean(config.chatSince), ...status });
    try {
      const text = await readTail(join(item.home, legacy ? 'listener-listen.log' : 'service.log'), status.logSize ?? 65536);
      for (const line of text.split(/\r?\n/).slice(-80)) {
        const stamp = line.match(/^\[([^\]]+)\] /)?.[1];
        if (!stamp) continue;
        if (legacy && item.name === profiles[0].name && (/\bstatus \{/.test(line) || /Mail listener:/.test(line) || /OMP thread sessions enabled/.test(line))) {
          status.latestActivity = line.includes('status ') ? line.slice(line.indexOf('status ') + 7).slice(0, 180) : line.slice(line.indexOf('] ') + 2, line.indexOf('] ') + 100);
          status.latestActivityAt = stamp;
        }
        const statusEvent = line.match(/\bstatus (\{.*\})$/);
        if (statusEvent) {
          try {
            const s = JSON.parse(statusEvent[1]);
            if (s.phase === 'runner') events.push(`${stamp} · model · ${s.state ?? 'working'} · ${Math.round((s.elapsedMs ?? 0) / 1000)}s · ${s.thread ?? ''}`);
            else if (s.phase === 'peek') events.push(`${stamp} · network · inbox check`);
            else if (s.phase === 'retrying') events.push(`${stamp} · network · retry ${s.pollFailures ?? 0}`);
          } catch {}
        }
        const received = line.match(/\breceived (?:CHAT|TASK|GOAL|RESULT|DONE|BLOCKED) ([\w-]+) in ([\w-]+)/);
        if (received) events.push(`${stamp} · received · thread ${received[2]} · ${received[1]}`);
        const sent = line.match(/\bsent (?:RESPONSE|TASK|RESULT|DONE|BLOCKED) to ([\w-]+) in ([\w-]+)/);
        if (sent) events.push(`${stamp} · sent · ${sent[1]} · thread ${sent[2]}`);
        const event = line.match(/\b(received|sent) (RESPONSE|RESULT|TASK|DONE|BLOCKED) to ([\w-]+) in ([\w-]+) \(([\w-]+)\)/);
        if (event) events.push(`${stamp} · ${event[1]} ${event[2]} · ${event[3]} · ${event[4]} · ${event[5]}`);
      }
    } catch {}
    const previous = spaces.at(-1);
    if (legacy && previous && item.name === profiles[0].name) Object.assign(previous, {
      latestActivity: status.latestActivity, latestActivityAt: status.latestActivityAt,
    });
  }
  return { spaces, events: events.slice(-40).reverse() };
}

export async function startDashboard({ port = 0, open = false, profile } = {}) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(page); return;
    }
    if (url.pathname === '/api' && req.method === 'GET' && url.searchParams.get('key') === key) {
      try { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(await dashboardSnapshot(profile))); }
      catch { res.writeHead(503); res.end('{"error":"status unavailable"}'); }
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const address = server.address();
  const url = `http://127.0.0.1:${address.port}/`;
  console.log(`Dashboard: ${url}\nLocal access only. Press Ctrl+C to stop.`);
  if (open && process.platform === 'win32') {
    const { spawn } = await import('node:child_process');
    spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  }
  return { server, url };
}

if (process.argv[1] && basename(process.argv[1]) === 'dashboard.mjs') await startDashboard({ open: process.argv.includes('--open') });
