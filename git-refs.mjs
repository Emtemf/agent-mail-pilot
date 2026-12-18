import { spawn } from 'node:child_process';

// One helper per sequential reader. Git owns the proxy, TLS and credentials.
// Only an exact, unchanged ls-refs answer can save a fetch. Never use an
// advertised object ID to select mail or as a base for a write.
const packet = text => (4 + text.length).toString(16).padStart(4, '0') + text;

async function response(stream, end) {
  let data = '';
  while (!data.endsWith(end)) {
    const { value, done } = await stream.next();
    if (done || data.length + value.length > 256 * 1024) throw Error('Incomplete Git ref response');
    data += value.toString('latin1'); // One character per wire byte.
    if (data.startsWith('fallback')) throw Error('Git protocol v2 unavailable');
  }
  return data.slice(0, -end.length);
}

function* lines(data) {
  for (let i = 0; i < data.length;) {
    const size = data.slice(i, i + 4);
    const n = Number.parseInt(size, 16);
    if (!/^[0-9a-f]{4}$/.test(size) || n < 5 || i + n > data.length || data[i + n - 1] !== '\n') {
      throw Error('Invalid Git ref packet');
    }
    yield data.slice(i + 4, i + n - 1);
    i += n;
  }
}

export function refCheck({ remote, branch, dir }) {
  if (!remote?.startsWith('https://') || !dir || !/^[\w][\w./-]{0,1023}$/.test(branch)) return;
  const ref = `refs/heads/${branch}`;
  const request = packet('command=ls-refs\n') + '0001' + packet(`ref-prefix ${ref}\n`) + '0000';
  let child, stream, retryAt = 0;
  function close() {
    if (!child) return;
    child.stdin.destroy();
    child.stdout.destroy();
    child.kill();
    child = stream = undefined;
  }
  async function check() {
    if (performance.now() < retryAt) return;
    const timeout = setTimeout(close, 4000);
    try {
      if (!child) {
        const helper = child = spawn('git', ['--git-dir', dir, '-c', 'protocol.version=2', '-c', 'http.lowSpeedLimit=1',
          '-c', 'http.lowSpeedTime=5', 'remote-https', 'origin'], {
          cwd: dir, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
          env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' },
        });
        const stop = () => { if (child === helper) close(); };
        helper.once('error', stop);
        helper.once('exit', stop);
        helper.stdin.on('error', stop);
        helper.stdout.on('error', stop);
        stream = helper.stdout[Symbol.asyncIterator]();
        helper.stdin.write('stateless-connect git-upload-pack\n');
        const hello = await response(stream, '0000');
        if (!hello.startsWith('\n000eversion 2\n') || ![...lines(hello.slice(1))].some(s => /^ls-refs(?:=|$)/.test(s))) {
          throw Error('Missing Git ls-refs');
        }
      }
      child.stdin.write(request);
      let tip;
      for (const line of lines(await response(stream, '00000002'))) {
        const [hash, name] = line.split(' ', 2);
        if (name !== ref) continue;
        if (tip || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash)) throw Error('Invalid Git ref');
        tip = hash;
      }
      return tip;
    } catch {
      close();
      retryAt = performance.now() + 60_000;
    } finally { clearTimeout(timeout); }
  }
  return { check, close };
}
