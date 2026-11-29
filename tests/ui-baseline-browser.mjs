import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const mime = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.ttf': 'font/ttf',
  '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
};

export async function until(read, reason) {
  for (let i = 0; i < 100; i++) {
    const result = await read();
    if (result) return result;
    await setTimeout(50);
  }
  throw new Error(reason);
}

export async function openBrowser(t, chromium, env = process.env, servedRoot = root) {
  const server = createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      const served = path === '/' ? '/site/index.html'
        : path.startsWith('/content/') ? path.replace('/content/', '/example/')
          : path.startsWith('/docs/') || path.startsWith('/site/') ? path : '/site' + path;
      if (served.split('/').some((part) => part.startsWith('.'))) {
        res.writeHead(404).end();
        return;
      }
      const file = new URL('.' + served.split('/').map(encodeURIComponent).join('/'), servedRoot);
      if (path.startsWith('/content/') && path.endsWith('/')) {
        const entries = await readdir(file, { withFileTypes: true });
        res.setHeader('Content-Type', 'application/json');
        const listing = await Promise.all(entries.map(async (entry) => ({
          name: entry.name, type: entry.isDirectory() ? 'directory' : 'file',
          mtime: '2020-01-01T00:00:00Z',
          size: entry.isFile() ? (await stat(new URL(encodeURIComponent(entry.name), file))).size : undefined,
        })));
        res.end(JSON.stringify(listing));
        return;
      }
      const target = served.endsWith('/') ? new URL('index.html', file) : file;
      const content = await readFile(target);
      res.setHeader('Content-Type', mime[extname(target.pathname)] || 'application/octet-stream');
      res.setHeader('Accept-Ranges', 'bytes');
      const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
      if (range) {
        const start = Number(range[1]);
        const end = Math.min(range[2] ? Number(range[2]) : content.length - 1, content.length - 1);
        if (start > end) {
          res.writeHead(416, { 'Content-Range': `bytes */${content.length}` }).end();
          return;
        }
        res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${content.length}`, 'Content-Length': end - start + 1 });
        res.end(content.subarray(start, end + 1));
        return;
      }
      res.setHeader('Content-Length', content.length);
      res.end(content);
    } catch {
      res.writeHead(404).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());

  const profile = await mkdtemp(fileURLToPath(new URL('.chromium-', root)));
  const process = spawn(chromium, [
    '--headless', '--disable-dev-shm-usage', '--remote-debugging-port=0',
    '--no-first-run', '--no-proxy-server', '--disable-extensions', '--autoplay-policy=no-user-gesture-required',
    `--user-data-dir=${profile}`, 'about:blank',
  ], { env, stdio: ['ignore', 'ignore', 'ignore'] });
  const exited = once(process, 'exit');
  t.after(async () => {
    process.kill();
    await exited;
    await rm(profile, { recursive: true, force: true, maxRetries: 5 });
  });

  const port = await until(async () => {
    try { return (await readFile(profile + '/DevToolsActivePort', 'utf8')).split('\n')[0]; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }, 'Chromium did not start its debugging endpoint');
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find(({ type }) => type === 'page');
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await once(socket, 'open');
  t.after(() => socket.close());
  let id = 0;
  const outstanding = new Map();
  socket.addEventListener('message', ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    const pending = outstanding.get(id);
    if (!pending) return;
    outstanding.delete(id);
    if (error) pending.reject(new Error(error.message));
    else pending.resolve(result);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    outstanding.set(++id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  await send('Page.enable');
  const evaluate = async (fn, ...args) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  const resize = (width, height, deviceScaleFactor, mobile) => send('Emulation.setDeviceMetricsOverride', {
    width, height, screenWidth: width, screenHeight: height, deviceScaleFactor, mobile,
  });
  const open = async (path, width, height, dpr, mobile = false) => {
    await send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
    await resize(width, height, dpr, mobile);
    const url = `http://127.0.0.1:${server.address().port}${path}`;
    const navigation = await send('Page.navigate', { url });
    if (navigation.errorText) throw new Error(navigation.errorText + ': ' + url);
    await until(async () => {
      const { frameTree } = await send('Page.getFrameTree');
      return frameTree.frame.loaderId === navigation.loaderId && await evaluate(() => document.readyState === 'complete');
    }, url + ' did not load');
  };
  return { send, evaluate, open, resize };
}
