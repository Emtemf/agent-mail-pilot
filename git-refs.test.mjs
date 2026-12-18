import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { revisionReader } from './git-network.mjs';

const exec = promisify(execFile);
const packet = line => (line.length + 4).toString(16).padStart(4, '0') + line;

test('Git reuses ref discovery, isolates selections and fetches on changes, missing refs or disconnect', { timeout: 15000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pilot refs '));
  const a = 'a'.repeat(40), b = 'b'.repeat(40);
  let advertised = a, actual = a, fetches = 0, opens = 0;
  const server = createServer(async (req, res) => {
    if (req.method === 'GET') {
      opens++;
      res.setHeader('Content-Type', 'application/x-git-upload-pack-advertisement');
      res.end(packet('version 2\n') + packet('ls-refs\n') + '0000');
      return;
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    if (advertised === 'offline' || !body.includes('ref-prefix refs/heads/team/a\n')) return req.socket.destroy();
    res.setHeader('Content-Type', 'application/x-git-upload-pack-result');
    res.write(packet(`${a} refs/heads/team/ab\n`));
    if (advertised) res.write(packet(`${advertised} refs/heads/team/a\n`));
    res.end('0000');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const store = { dir, branch: 'team/a', remote: 'https://example.invalid/mail', async tip() {
    fetches++;
    if (!actual) throw Error('offline');
    return actual;
  } };
  const read = revisionReader(store, async (view, name) => name + '-' + await view.tip());
  t.after(async () => {
    read.close();
    server.close(); server.closeAllConnections();
    await rm(dir, { force: true, recursive: true, maxRetries: 8 });
  });
  // Exercise the installed Git helper against a loopback smart HTTP fixture.
  await exec('git', ['init', '--bare', dir]);
  await exec('git', ['remote', 'add', 'origin', `http://127.0.0.1:${server.address().port}/mail`], { cwd: dir });
  await exec('git', ['config', 'remote.origin.proxy', ''], { cwd: dir });
  assert.equal(await read('one'), 'one-' + a);
  assert.equal(await read('one'), 'one-' + a);
  assert.equal(fetches, 1);
  assert.equal(await read('two'), 'two-' + a);
  assert.equal(fetches, 2);
  advertised = b;
  actual = 'c'.repeat(40);
  assert.equal(await read('two'), 'two-' + actual);
  assert.equal(opens, 1);
  advertised = '';
  actual = a;
  assert.equal(await read('two'), 'two-' + a);
  advertised = 'offline';
  actual = undefined;
  await assert.rejects(read('two'), /offline/);
  actual = b;
  assert.equal(await read('two'), 'two-' + b);
  assert.equal(read.fast, false);
});
