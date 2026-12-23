import { hostedSmoke } from './hosted-smoke.js';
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
  for (const name of ['server', 'dist', 'node_modules', 'package.json', 'Start EndpointRelay.cmd', 'runtime']) {
    if (existsSync(join(source, name))) await cp(join(source, name), join(folder, name), {recursive:true});
  }
  const command = windows ? 'cmd.exe' : process.execPath;
  const args = windows ? ['/d', '/c', 'call "Start EndpointRelay.cmd" --no-browser --stdio-lifetime'] : ['server/index.js', '--stdio-lifetime'];
  const email = 'acceptance@example.test';
  const password = 'acceptance-password-only';
  async function launch() {
  server = spawn(command, args, {cwd:folder, windowsHide:true, windowsVerbatimArguments:windows,
    env:{...process.env, PORT:'0', ADMIN_TOKEN:'', DATA_DIR:join(folder,'data'), PUBLIC_ORIGIN:'', MONITOR_HOSTS:'example.com', RESEND_API_KEY:'', MAIL_FROM:'', STRIPE_SECRET_KEY:'', STRIPE_PRICE_ID:'', STRIPE_WEBHOOK_SECRET:''}, stdio:['pipe','pipe','inherit']});
  const lines = createInterface({input:server.stdout});
  let origin;
  const timeout = setTimeout(() => lines.close(), 20000);
  try {
    for await (const line of lines) {
      if (line.startsWith('EndpointRelay at ')) origin = line.slice(17);
      if (origin) break;
    }
  } finally { clearTimeout(timeout); }
  assert.ok(origin, 'Launcher must produce a local address and session credential');
  return origin;
  }
  let origin=await launch();
  console.log('Launcher ready');
  browser = await chromium.launch({
    executablePath:process.env.CHROMIUM_PATH || undefined,
    channel:process.env.CHROMIUM_PATH ? undefined : windows ? 'msedge' : 'chrome',
    args:['--no-proxy-server']
  });
  await hostedSmoke(browser);
  const page = await browser.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin);
  await page.getByText(/Local workspace/).waitFor();
  assert.equal(await page.locator('.brand img').evaluate(image => image.naturalWidth > 0), true);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Sign in'}).click();
  await page.getByText('Invalid email or password').waitFor();
  await page.locator('#mode').selectOption('create');
  await page.getByLabel('Workspace name').fill('Operations');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Create workspace'}).click();
  const click = (name) => page.getByRole('button', {name, exact:true}).click();
  const waitText = (selector, text) => page.locator(selector).filter({hasText:text}).waitFor();
  const navigate = async (name) => {
    await page.getByRole('link', {name,exact:true}).click();
    await page.getByRole('heading', {name, exact:true, level:1}).waitFor();
  };
  await waitText('#health', 'Payments API demo');
  assert.equal(new URL(page.url()).hash, '');
  await navigate('Billing');
  await waitText('#plan-detail','unavailable');
  await navigate('Overview');
  await click('Refresh');
  await waitText('#recent','Monitor created');
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.setViewportSize({width:1280,height:900});
  assert.equal(new URL(page.url()).hash, '#overview');
  await navigate('Monitors');
  await click('Pause');
  await click('Resume');
  await click('Settings');
  await page.getByRole('dialog').getByLabel('Name', {exact:true}).fill('Payments acceptance');
  await click('Save settings');
  await waitText('#monitors', 'Payments acceptance');
  for (let n = 1; n <= 4; n++) {
    await click('Simulate fail');
    await page.waitForFunction((count) => document.querySelector('#monitors')?.previousElementSibling.textContent.includes(count + ' checks in 24h'), n);
  }
  page.once('dialog',dialog=>dialog.accept());
  await click('Archive');
  await waitText('[role=alert]', 'Recover the active incident');
  await click('Dismiss');
  await navigate('Incidents');
  await page.locator('#incidents article').first().waitFor();
  assert.equal(await page.locator('#incidents article').count(), 1);
  await page.getByLabel('Search recent incidents').fill('unmatched');
  await page.getByText('No matching incidents').waitFor();
  await page.getByLabel('Search recent incidents').fill('Payments');
  await click('Acknowledge');
  await waitText('#incidents', 'Acknowledged');
  await navigate('Monitors');
  for (let n = 5; n <= 6; n++) {
    await click('Simulate pass');
    await page.waitForFunction((count) => document.querySelector('#monitors')?.previousElementSibling.textContent.includes(count + ' checks in 24h'), n);
  }
  await navigate('Incidents');
  await waitText('#incidents', 'Resolved');
  await navigate('Availability');
  await waitText('#trend', 'Simulation');
  await page.getByLabel('Check source').selectOption('https');
  await waitText('#trend', 'No samples yet');
  assert.equal(await page.getByRole('button', {name:'Export CSV'}).isDisabled(), true);
  await page.getByLabel('Check source').selectOption('simulation');
  const report = page.waitForEvent('download');
  await click('Export CSV');
  const stream = await (await report).createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  assert.match(Buffer.concat(chunks).toString(), /hour_utc,source,samples,availability_percent\r?\n/);
  await page.reload();
  await waitText('#trend', 'Simulation');
  await navigate('Activity');
  await waitText('#events', 'resolved');
  await navigate('Monitors');
  await click('History');
  await page.locator('#checks li').nth(5).waitFor();
  await navigate('Team');
  await waitText('#members',email);
  await click('Create invitation');
  await waitText('#invite-result','Share privately');
  const code = (await page.locator('#invite-result').innerText()).split(' · ').at(-1);
  const guest = await browser.newPage();
  await guest.goto(origin);
  await guest.locator('#mode').selectOption('join');
  await guest.getByLabel('Invitation code').fill(code);
  await guest.getByLabel('Email').fill('viewer@example.test');
  await guest.getByLabel('Password',{exact:true}).fill(password);
  await guest.getByRole('button',{name:'Join with invitation'}).click();
  await guest.getByText('viewer@example.test · viewer').waitFor();
  await guest.getByRole('link',{name:'Monitors',exact:true}).click();
  await guest.getByRole('button',{name:'History'}).waitFor();
  assert.equal(await guest.getByRole('button',{name:'Settings'}).count(),0);
  await guest.close();
  await click('Refresh');
  await waitText('#members','viewer@example.test');
  await click('Make operator');
  await page.getByRole('button',{name:'Make viewer'}).waitFor();
  await click('Make viewer');
  await page.getByRole('button',{name:'Make operator'}).waitFor();
  page.once('dialog', dialog => dialog.accept());
  await click('Remove access');
  await page.getByText('viewer@example.test',{exact:true}).waitFor({state:'detached'});
  await click('Sign out');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password',{exact:true}).fill(password);
  await click('Sign in');
  await navigate('Monitors');
  await waitText('#monitors', '33.33%');
  const registration = page.locator('#add');
  await registration.getByLabel('Name', {exact:true}).fill('Public HTTPS check');
  await registration.getByLabel('Authorized HTTPS URL').fill('https://localhost/');
  await click('Add monitor');
  await waitText('[role=alert]','allowed HTTPS');
  assert.equal(await registration.getByLabel('Name',{exact:true}).inputValue(),'Public HTTPS check');
  await registration.getByLabel('Authorized HTTPS URL').fill('https://example.com/');
  await click('Add monitor');
  const live = page.locator('#monitors article').filter({hasText:'Public HTTPS check'});
  await live.waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('#monitors article')].some(
    (card) => card.textContent.includes('Public HTTPS check') && card.textContent.includes('% available')),
    undefined, {timeout:35000});
  await live.getByRole('button', {name:'History'}).click();
  await waitText('#history h2', 'Public HTTPS check');
  await page.locator('#checks li').first().filter({hasText:/Pass|Fail/}).waitFor();
  assert.doesNotMatch(await page.locator('#checks li').first().innerText(), /Simulation|No checks yet/);
  if (process.env.REQUIRE_LIVE_PROBE==='1') {
    await waitText('#checks li:first-child',/Pass.*HTTP 200/);
    console.log('Scheduled HTTPS result verified in Chrome: HTTP 200');
  }
  await live.getByRole('button', {name:'Run check'}).click();
  await page.locator('#checks li').nth(1).waitFor();
  await live.getByRole('button',{name:'Pause'}).click();
  await live.getByRole('button',{name:'Resume'}).waitFor();
  await live.getByRole('button',{name:'Settings'}).click();
  const url = page.getByRole('dialog').getByLabel('Endpoint URL');
  await url.fill('https://localhost/');
  await click('Save settings');
  await waitText('#edit-error','allowed HTTPS');
  await url.fill('https://example.com/health');
  await click('Save settings');
  await waitText('#monitors','example.com/health');
  await page.getByLabel('Find monitors').fill('does-not-exist');
  await page.getByText('No matching monitors').waitFor();
  await page.getByLabel('Find monitors').fill('Public HTTPS');
  page.once('dialog',dialog=>dialog.dismiss());
  await live.getByRole('button',{name:'Archive'}).click();
  await live.waitFor();
  page.once('dialog',dialog=>dialog.accept());
  await live.getByRole('button',{name:'Archive'}).click();
  await live.waitFor({state:'detached'});
  const stopped=once(server,'exit');
  server.stdin.end();
  await stopped;
  origin=await launch();
  await page.context().clearCookies();
  await page.goto(origin);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password',{exact:true}).fill(password);
  await click('Sign in');
  await navigate('Team');
  await waitText('#members',email);
  assert.equal(await page.locator('#members article').count(),1);
  await navigate('Incidents');
  await waitText('#incidents','Resolved');
  await navigate('Monitors');
  await waitText('#monitors','Payments acceptance');
  await page.getByText('Archived monitors',{exact:true}).click();
  await click('Restore');
  await live.getByRole('button',{name:'Resume'}).waitFor();
  await live.getByRole('button',{name:'History'}).click();
  await waitText('#history h2','Public HTTPS check');
  await waitText('#checks',/Pass|Fail/);
  await waitText('#monitors','example.com/health');
  await page.setViewportSize({width:390,height:844});
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.setViewportSize({width:1280,height:900});
  await navigate('Availability');
  await page.getByLabel('Check source').selectOption('https');
  await waitText('#trend', 'HTTPS');
  await navigate('Overview');
  const filter = page.getByLabel('Overview source');
  await filter.selectOption('1');
  await waitText('#sample-count','6');
  assert.equal(await page.locator('#health .service:not(.headings)').count(),1);
  assert.ok(await page.locator('.timeline .failed').count() > 0);
  await filter.selectOption('0');
  await waitText('#health','Public HTTPS check');
  assert.equal(await page.locator('.timeline i').count(),24);
  await filter.selectOption('all');
  assert.equal(await page.locator('.timeline i').count(),48);
  await page.setViewportSize({width:390,height:844});
  await click('Toggle navigation');
  await navigate('Incidents');
  await waitText('#incidents','Resolved');
  await page.setViewportSize({width:1280,height:900});
  await navigate('Monitors');
  await page.getByLabel('Check type').selectOption('manual');
  await registration.getByLabel('Name',{exact:true}).fill('Manual QA');
  await click('Add monitor');
  const manual=page.locator('#monitors article').filter({hasText:'Manual QA'});
  await manual.getByRole('button',{name:'Simulate pass'}).click();
  await manual.getByRole('button',{name:'History'}).click();
  await waitText('#checks','Pass');
  await page.reload();
  await manual.waitFor();
  assert.deepEqual(errors,[]);
  console.log('Passed launcher restart, persistent CRUD, manual checks, incident lifecycle, team, history and validation.');

} finally {
  await browser?.close();
  if (server?.pid && server.exitCode === null) {
    const stopped = once(server, 'exit');
    server.stdin.end();
    await stopped;
  }
  await rm(folder, {recursive:true, force:true, maxRetries:5});
}
