import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { existsSync } from 'node:fs';

const windows = process.platform === 'win32';
const source = resolve(process.env.ENDPOINTRELAY_PACKAGE || '.');
const folder = await mkdtemp(join(tmpdir(), 'EndpointRelay Browser Test '));
let server;
let browser;
try {
  for (const name of ['server', 'public', 'package.json', 'Start EndpointRelay.cmd', 'runtime']) {
    if (existsSync(join(source, name))) await cp(join(source, name), join(folder, name), {recursive:true});
  }
  const command = windows ? 'cmd.exe' : process.execPath;
  const args = windows ? ['/d', '/c', 'call "Start EndpointRelay.cmd" --no-browser --stdio-lifetime'] : ['server/index.js', '--stdio-lifetime'];
  server = spawn(command, args, {cwd:folder, windowsHide:true, windowsVerbatimArguments:windows,
    env:{...process.env, PORT:'0', ADMIN_TOKEN:''}, stdio:['pipe','pipe','inherit']});
  const lines = createInterface({input:server.stdout});
  let origin;
  let token;
  const timeout = setTimeout(() => lines.close(), 20000);
  try {
    for await (const line of lines) {
      if (line.startsWith('EndpointRelay at ')) origin = line.slice(17);
      if (line.startsWith('Session token: ')) token = line.slice(15);
      if (origin && token) break;
    }
  } finally { clearTimeout(timeout); }
  assert.ok(origin && token, 'Launcher must produce a local address and session credential');
  console.log('Launcher ready');
  browser = await chromium.launch({
    executablePath:process.env.CHROMIUM_PATH || undefined,
    channel:process.env.CHROMIUM_PATH ? undefined : windows ? 'msedge' : 'chrome',
    args:['--no-proxy-server']
  });
  const page = await browser.newPage();
  await page.goto(origin + '/#session=' + token);
  const click = (name) => page.getByRole('button', {name, exact:true}).click();
  const waitText = (selector, text) => page.locator(selector).filter({hasText:text}).waitFor();
  const navigate = (name) => page.getByRole('link', {name,exact:true}).click();
  await waitText('#health', 'Payments API demo');
  assert.equal(new URL(page.url()).hash, '');
  await navigate('Monitors');
  await click('Settings');
  await page.getByRole('dialog').getByLabel('Name', {exact:true}).fill('Payments acceptance');
  await click('Save settings');
  await waitText('#monitors', 'Payments acceptance');
  for (let n = 1; n <= 4; n++) {
    await click('Simulate fail');
    await page.waitForFunction((count) => document.querySelector('#sample-count').textContent === String(count), n);
  }
  assert.equal(await page.locator('#incidents article').count(), 1);
  await navigate('Incidents');
  await page.getByLabel('Search recent incidents').fill('unmatched');
  await page.getByText('No matching incidents').waitFor();
  await page.getByLabel('Search recent incidents').fill('Payments');
  await click('Acknowledge');
  await waitText('#incidents', 'Acknowledged');
  await navigate('Monitors');
  for (let n = 5; n <= 6; n++) {
    await click('Simulate pass');
    await page.waitForFunction((count) => document.querySelector('#sample-count').textContent === String(count), n);
  }
  await navigate('Incidents');
  await waitText('#incidents', 'Resolved');
  await navigate('Availability');
  await waitText('#trend', 'Simulation');
  await navigate('Activity');
  await waitText('#events', 'resolved');
  await navigate('Monitors');
  await click('History');
  await page.locator('#checks li').nth(5).waitFor();
  await click('Sign out');
  await page.getByLabel('Local session token').fill(token);
  await click('Sign in');
  await navigate('Monitors');
  await waitText('#monitors', '33.33%');
  console.log('Passed startup, launcher sign-in, incident lifecycle, history and manual sign-in.');
} finally {
  await browser?.close();
  if (server?.pid && server.exitCode === null) {
    const stopped = once(server, 'exit');
    server.stdin.end();
    await stopped;
  }
  await rm(folder, {recursive:true, force:true, maxRetries:5});
}
