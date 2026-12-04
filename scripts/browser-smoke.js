import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../server/index.js';

const browserPath = process.env.CHROMIUM_PATH;
if (!browserPath) throw new Error('Set CHROMIUM_PATH to a Chromium or Edge executable');
const profile = mkdtempSync(join(tmpdir(), 'endpoint-browser-'));
const token = 'browser-testing-token-only';
const app = createApp({token});
app.listen(0, '127.0.0.1');
await once(app, 'listening');
const origin = 'http://127.0.0.1:' + app.address().port;
const browser = spawn(browserPath, ['--headless', '--no-first-run', '--disable-gpu',
  '--remote-debugging-port=0', '--user-data-dir=' + profile, origin], {stdio:'ignore'});
let socket;
let spawnError;
browser.on('error', (error) => { spawnError = error; });

async function eventually(read) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (spawnError) throw spawnError;
    const value = await read();
    if (value) return value;
    await delay(100);
  }
  throw new Error('Browser condition timed out');
}

try {
  const port = await eventually(() => {
    try { return readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split(/\r?\n/)[0]; }
    catch { return null; }
  });
  const page = await eventually(async () => {
    const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    return pages.find((candidate) => candidate.type === 'page' && candidate.url === origin + '/');
  });
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await once(socket, 'open');
  let id = 0;
  const pending = new Map();
  socket.addEventListener('message', (event) => {
    const response = JSON.parse(event.data);
    pending.get(response.id)?.(response);
  });
  function call(method, params) {
    return new Promise((resolve, reject) => {
      const request = ++id;
      const timeout = setTimeout(() => {
        pending.delete(request);
        reject(new Error(method + ' timed out'));
      }, 5000);
      pending.set(request, ({error, result}) => {
        clearTimeout(timeout);
        pending.delete(request);
        if (error || result?.exceptionDetails) reject(new Error(method + ' failed'));
        else resolve(result);
      });
      socket.send(JSON.stringify({id:request, method, params}));
    });
  }
  const evaluate = async (expression) =>
    (await call('Runtime.evaluate', {expression, returnByValue:true})).result.value;
  const click = (text) => evaluate(`[...document.querySelectorAll('button')].find(button => button.textContent === ${JSON.stringify(text)}).click()`);
  const waitFor = (selector, text) => eventually(() => evaluate(
    `document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(text)})`));

  await eventually(() => evaluate("document.readyState === 'complete' && !!document.querySelector('#login')"));
  await evaluate(`document.querySelector('[name=token]').value = ${JSON.stringify(token)}; document.querySelector('#login').requestSubmit()`);
  await waitFor('#monitors', 'Payments API demo');
  for (let count = 1; count <= 4; count++) {
    await click('Simulate fail');
    await waitFor('#trend', 'across ' + count + ' checks');
  }
  await waitFor('#incidents', 'Open');
  if (await evaluate("document.querySelectorAll('#incidents article').length") !== 1) throw new Error('Duplicate incident');
  await click('Acknowledge');
  await waitFor('#incidents', 'Acknowledged');
  for (let count = 5; count <= 6; count++) {
    await click('Simulate pass');
    await waitFor('#trend', 'across ' + count + ' checks');
  }
  await waitFor('#incidents', 'Resolved');
  await waitFor('#trend', '33.33%');
  console.log('Browser smoke test passed');
} finally {
  socket?.close();
  if (browser.pid && browser.exitCode === null) {
    browser.kill();
    await once(browser, 'exit');
  }
  await new Promise((resolve) => app.close(resolve));
  try { rmSync(profile, {recursive:true, force:true, maxRetries:3}); }
  catch (error) { console.warn('Could not remove temporary browser profile:', error.code); }
}
