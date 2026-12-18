const find = (id) => document.getElementById(id);
let viewer;
let busy = false;
let editing = null;
let availabilityRows = [];
let selectedHistory;
let toastTimer;
function notify(text) {
  clearTimeout(toastTimer);
  find('success').textContent = text;
  find('success').hidden = false;
  toastTimer = setTimeout(() => { find('success').hidden = true; }, 3500);
}
function filterMonitors() {
  const term = find('monitor-search').value.trim().toLowerCase();
  const cards = [...find('monitors').children];
  for (const card of cards) card.hidden = !card.dataset.search.includes(term);
  find('no-monitors').hidden = cards.some(card => !card.hidden);
}
find('monitor-search').oninput = filterMonitors;
find('close-history').onclick = () => {
  selectedHistory = null;
  find('history').hidden = true;
};
function renderTimeline(rows) {
  const hour = 3600000;
  const latest = Math.floor(Date.now()/hour)*hour;
  const columns = [];
  for (let index=24; index>=0; index--) {
    const at = latest-index*hour;
    const samples = rows.filter(row => row.hour === at);
    const block = node('div','');
    block.dataset.state = !samples.length ? 'empty' : samples.some(row => row.availability < 100) ? 'fail' : 'pass';
    block.title = date(at) + ' · ' + (samples.map(row =>
      (row.simulated ? 'Demo ' : 'HTTPS ') + row.availability + '% (' + row.samples + ')').join(' · ') || 'No samples');
    block.setAttribute('aria-label',block.title);
    block.setAttribute('role','img');
    columns.push(block);
  }
  find('timeline').replaceChildren(...columns);
  find('timeline-summary').textContent = rows.length ? 'Green · All passed     Amber · Failures     Gray · No checks' : 'No checks yet. Run a check from Monitors to start tracking availability.';
}
function filteredAvailability() {
  const source = find('source-filter').value;
  return availabilityRows.filter((row) => source === 'all' || source === (row.simulated ? 'simulation' : 'https'));
}
function showModule() {
  const panels = [...document.querySelectorAll('[data-module]')];
  const selected = panels.find((panel) => '#' + panel.dataset.module === location.hash) || panels[0];
  for (const panel of panels) panel.hidden = panel !== selected;
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === '#' + selected.dataset.module) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}
window.addEventListener('hashchange', showModule);
showModule();
function filterIncidents() {
  const needle = find('incident-search').value.trim().toLowerCase();
  const cards = [...find('incidents').querySelectorAll('article')];
  for (const card of cards) card.hidden = !card.textContent.toLowerCase().includes(needle);
  find('incident-empty').hidden = !cards.length || cards.some((card) => !card.hidden);
}
const empty = document.createElement('p');
empty.id = 'incident-empty';
empty.textContent = 'No matching incidents';
find('incidents').after(empty);
find('incident-search').addEventListener('input', filterIncidents);
const date = (value) => new Date(value).toLocaleString();
function node(tag, text) {
  const result = document.createElement(tag);
  result.textContent = text;
  return result;
}
async function api(path, method = 'GET', data) {
  const headers = viewer ? {'X-Relay-User':String(viewer.id)} : {};
  if (data) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api/' + path, {method, headers, body: data && JSON.stringify(data)});
  const result = await response.json();
  if (response.status === 401 && viewer) {
    location.reload();
    throw new Error('Session expired');
  }
  if (!response.ok) throw new Error(result.error);
  return result;
}
async function handle(operation) {
  if (busy) return;
  busy = true;
  const feedback = find('entry').hidden ? find('message') : find('auth-message');
  try { await operation(); feedback.textContent = ''; }
  catch (error) { feedback.textContent = error.message; }
  finally { busy = false; }
}
function button(text, operation) {
  const result = node('button', text);
  result.addEventListener('click', () => handle(operation));
  return result;
}
function command(text, path) {
  return button(text, async () => { await api(path, 'POST'); await refresh(); });
}
async function refresh() {
  const [{monitors, archived, incidents, trend, allowedHosts}, events, members] = await Promise.all([api('dashboard'), api('activity'),api('team')]);
  const current = members.find(member => member.id === viewer.id);
  if (current?.role !== viewer.role) return location.reload();
  renderTimeline(trend);
  find('members').replaceChildren(...members.map(member => {
    const row = node('article','');
    row.append(node('strong',member.email),node('span',member.role));
    if (viewer.role === 'owner' && member.role !== 'owner') {
      const role = member.role === 'operator' ? 'viewer' : 'operator';
      row.append(button('Make ' + role, async () => {
        await api('team','POST',{member:member.id,role});
        await refresh();
        notify('Member access updated');
      }));
      row.append(button('Remove access', async () => {
        if (!confirm('Remove access for ' + member.email + '?')) return;
        await api('team','POST',{remove:member.id});
        await refresh();
      }));
    }
    return row;
  }));
  find('host-help').textContent = 'Allowed hosts: ' + (allowedHosts.join(', ') || 'none configured');
  find('updated').textContent = 'Updated ' + new Date().toLocaleTimeString();
  find('health').replaceChildren(...monitors.map((monitor) => {
    const card = node('article', '');
    card.dataset.state = monitor.enabled ? monitor.status : 'paused';
    card.append(node('h3', monitor.name), node('p', monitor.url || 'Simulation'),
      node('strong', monitor.enabled ? monitor.status : 'paused'),
      node('p', monitor.checked_at ? 'Last checked ' + date(monitor.checked_at) : 'Awaiting first check'));
    card.append(node('small',monitor.availability == null ? 'No samples in 24 hours' : monitor.availability + '% available · 24h'));
    return card;
  }));
  find('events').replaceChildren(...(events.length ? events.map((event) =>
    node('li', date(event.at) + ' · ' + event.monitor + ' · ' + event.event)) : [node('li', 'No activity recorded yet')]));
  find('enabled-count').textContent = monitors.filter((monitor) => monitor.enabled).length;
  if (!monitors.length) find('health').append(node('p','No active monitors. Add or restore a monitor to see its health.'));
  find('open-count').textContent = monitors.filter((monitor) => monitor.status === 'outage').length;
  find('open-count').parentElement.classList.toggle('urgent', Number(find('open-count').textContent) > 0);
  find('recent').replaceChildren(...events.slice(0,5).map(event => {
    const item = node('li','');
    item.append(node('strong',event.monitor),node('span',event.event),node('time',date(event.at)));
    return item;
  }));
  find('sample-count').textContent = trend.reduce((sum, row) => sum + row.samples, 0);
  find('monitors').replaceChildren(...monitors.map((monitor) => {
    const { id, name, url, enabled, status, availability } = monitor;
    const path = 'monitors/' + id + '/';
    const card = node('article', '');
    card.dataset.search = (name + ' ' + (url || 'Simulation')).toLowerCase();
    card.append(node('h3', name), node('p', url ?? 'Simulated monitor'),
      node('p', (enabled ? status : 'paused') + ' · ' + (availability == null ? 'No samples' : availability + '% available')));
    if (enabled && url) card.append(command('Run check', path + 'run'));
    card.append(button('Settings', () => {
      editing = id;
      find('edit-target').hidden = !url;
      find('settings').elements.url.disabled = !url;
      find('settings').elements.url.value = url || '';
      find('settings').elements.name.value = name;
      find('settings').elements.interval.value = monitor.interval;
      find('edit-error').textContent = '';
      find('editor').showModal();
    }));
    if (enabled && !url) card.append(command('Simulate fail', path + 'fail'), command('Simulate pass', path + 'pass'));
    card.append(command(enabled ? 'Pause' : 'Resume', path + (enabled ? 'pause' : 'resume')),
      button('History', async () => {
        selectedHistory = id;
        await displayHistory(monitor);
        find('history').scrollIntoView({block:'nearest'});
      }),
      button('Archive', async () => {
        if (!confirm('Archive ' + name + '? Checks will stop. You can restore this monitor later.')) return;
        await api('monitors/' + id,'DELETE');
        await refresh();
        notify('Monitor archived');
      }));
    return card;
  }));
  filterMonitors();
  find('archive').hidden = !archived.length;
  find('archived').replaceChildren(...archived.map(monitor => {
    const row = node('article','');
    row.append(node('strong',monitor.name),node('small',monitor.url || 'Simulation'));
    if (viewer.role !== 'viewer') row.append(button('Restore',async () => {
      await api('monitors/' + monitor.id + '/restore','POST');
      find('monitor-search').value = '';
      await refresh();
      notify('Monitor restored in paused state');
    }));
    return row;
  }));
  if (selectedHistory) {
    const selected = monitors.find(m => m.id === selectedHistory);
    if (selected) await displayHistory(selected);
    else find('close-history').click();
  }
  find('incidents').replaceChildren(...(incidents.length ? incidents.map((incident) => {
    const card = node('article', '');
    const state = incident.resolved_at ? 'Resolved' : incident.acknowledged_at ? 'Acknowledged' : 'Open';
    card.append(node('h3', '#' + incident.id + ' · ' + incident.name + ' · ' + state), node('p', 'Opened ' + date(incident.opened_at)));
    if (incident.acknowledged_at) card.append(node('p', 'Acknowledged ' + date(incident.acknowledged_at)));
    if (incident.resolved_at) card.append(node('p', 'Resolved ' + date(incident.resolved_at)));
    if (state === 'Open') card.append(command('Acknowledge', 'incidents/' + incident.id + '/acknowledge'));
    return card;
  }) : [node('p', 'No incidents yet')]));
  if (viewer.role === 'viewer') {
    for (const control of document.querySelectorAll('#incidents button, #monitors button')) {
      control.hidden = control.textContent !== 'History';
    }
  }
  filterIncidents();
  availabilityRows = trend;
  renderAvailability();
}
async function displayHistory(monitor) {
  const checks = await api('monitors/' + monitor.id + '/checks');
  if (selectedHistory !== monitor.id) return;
  find('history').querySelector('h2').textContent = 'Recent checks · ' + monitor.name;
  find('checks').replaceChildren(...(checks.length ? checks.map(row =>
    node('li',date(row.at) + ' · ' + (row.ok ? 'Pass' : 'Fail') + ' · ' + row.detail + ' · ' + row.latency + ' ms'))
    : [node('li','No checks yet')]));
  find('history').hidden = false;
}
function renderAvailability() {
  const trend = filteredAvailability();
  find('export').disabled = trend.length === 0;
  find('trend').replaceChildren(...(trend.length ? trend.map((row) => {
    const label = node('label', date(row.hour) + ' · ' + (row.simulated ? 'Simulation' : 'HTTPS') +
      ' · ' + row.availability + '% across ' + row.samples + ' checks');
    const meter = document.createElement('meter');
    meter.max = 100;
    meter.value = row.availability;
    label.append(meter);
    return label;
  }) : [node('p', 'No samples yet')]));
}
find('source-filter').addEventListener('change', renderAvailability);
find('export').addEventListener('click', () => {
  const lines = ['hour_utc,source,samples,availability_percent'];
  for (const row of filteredAvailability()) {
    lines.push([new Date(row.hour).toISOString(), row.simulated ? 'simulation' : 'https',
      row.samples, row.availability].join(','));
  }
  const url = URL.createObjectURL(new Blob([lines.join('\r\n') + '\r\n'], {type:'text/csv;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'endpoint-relay-availability.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

async function enter() {
  viewer = await api('me');
  if (!viewer) return;
  renderPlan();
  find('identity').textContent = viewer.email + ' · ' + viewer.role;
  find('workspace-title').textContent = viewer.name;
  find('invite').hidden = viewer.role !== 'owner';
  find('add').hidden = viewer.role === 'viewer';
  await refresh();
  find('entry').hidden = true;
  find('console').hidden = false;
  find('sync').hidden = false;
  document.body.classList.add('signed-in');
}

function renderPlan() {
  const owner = viewer.role === 'owner';
  const paid = ['active','trialing'].includes(viewer.status);
  find('billing-link').hidden = !owner;
  find('plan').textContent = owner ? (paid ? 'Pro' : 'Free') + ' · ' + viewer.name : 'Owner access required';
  find('plan-detail').textContent = !owner ? 'Contact your workspace owner.' :
    !viewer.billing ? 'Subscription checkout is unavailable on this installation.' :
    'Subscription status: ' + viewer.status + '. Pro includes up to 50 live monitors. Free includes 3.';
  find('checkout').hidden = !owner || !viewer.billing || !['free','canceled','incomplete_expired'].includes(viewer.status);
  find('portal').hidden = !owner || !viewer.billing || viewer.status === 'free';
  find('billing-refresh').hidden = !owner || !viewer.billing;
}
for (const [id, action] of [['checkout','checkout'],['portal','portal'],['billing-refresh','refresh']]) {
  find(id).onclick = () => handle(async () => {
    const result = await api('billing','POST',{action});
    if (result.url) location.assign(result.url);
    else { viewer.status = result.status; renderPlan(); }
  });
}
const link = new URLSearchParams(location.hash.slice(1));
const purpose = link.has('reset') ? 'reset' : link.has('verify') ? 'verify' : null;
if (purpose) {
  history.replaceState(null,'',location.pathname);
  find('mode').add(new Option(purpose === 'reset' ? 'Set new password' : 'Verify email',purpose));
  find('mode').value = purpose;
}
find('mode').onchange = () => {
  const mode = find('mode');
  const needPassword = !['forgot','resend','verify'].includes(mode.value);
  const needEmail = !['reset','verify'].includes(mode.value);
  find('password-label').hidden = find('password-tip').hidden = !needPassword;
  find('email-label').hidden = !needEmail;
  find('login').elements.email.disabled = !needEmail;
  find('login').elements.password.disabled = !needPassword;
  find('workspace-label').hidden = mode.value !== 'create';
  find('invite-label').hidden = mode.value !== 'join';
  find('submit-auth').textContent = mode.selectedOptions[0].text;
  find('login').elements.password.autocomplete = mode.value === 'login' ? 'current-password' : 'new-password';
};
find('login').onsubmit = event => {
  event.preventDefault();
  handle(async () => {
    const data = Object.fromEntries(new FormData(event.target));
    const mode = find('mode').value;
    if (mode !== 'join') delete data.invite;
    if (mode !== 'create') delete data.workspace;
    if (mode === 'join' && !data.invite.trim()) throw new Error('Enter your invitation code');
    if (['forgot','resend','reset','verify'].includes(mode)) {
      await api(mode,'POST',{...data,token:link.get(mode)});
      event.target.reset();
      find('mode').value = 'login';
      find('mode').onchange();
      find('notice').textContent = mode === 'reset' ? 'Password updated. Sign in again.' :
        mode === 'verify' ? 'Email verified. Sign in to continue.' : 'If eligible, your account will receive an email. Check your inbox.';
      return;
    }
    const result = await api(mode === 'login' ? 'login' : 'register','POST',data);
    if (result.pending) {
      find('notice').textContent = 'Verify your email before signing in. Use Resend verification if needed.';
      find('mode').value = 'login';
      find('mode').onchange();
      return;
    }
    event.target.reset();
    await enter();
  });
};
find('invite').onsubmit = event => {
  event.preventDefault();
  handle(async () => {
    const result = await api('team','POST',{role:event.target.elements.role.value});
    find('invite-result').textContent = 'Share privately with the recipient · ' + result.invite;
  });
};
find('add').addEventListener('submit', (event) => {
  event.preventDefault();
  handle(async () => {
    const input = Object.fromEntries(new FormData(event.target));
    await api('monitors', 'POST', {...input, interval: Number(input.interval)});
    find('monitor-search').value = '';
    event.target.reset();
    await refresh();
    notify('Monitor added');
  });
});
find('cancel').addEventListener('click', () => find('editor').close());
find('settings').addEventListener('submit', (event) => {
  event.preventDefault();
  handle(async () => {
    const fields = find('settings').elements;
    try {
      const changes = {name:fields.name.value, interval:Number(fields.interval.value)};
      if (!fields.url.disabled) changes.url = fields.url.value;
      await api('monitors/' + editing, 'PATCH', changes);
      find('editor').close();
      find('monitor-search').value = '';
      await refresh();
      notify('Settings saved');
    } catch (error) {
      find('edit-error').textContent = error.message;
    }
  });
});
setInterval(() => { if (!find('console').hidden && !busy) handle(refresh); }, 15000);


find('signout').onclick = () => handle(async () => {
  await api('logout','POST');
  history.replaceState(null, '', location.pathname);
  location.reload();
});
find('refresh').onclick = () => handle(refresh);
const notice = node('p','');
notice.id = 'notice';
notice.setAttribute('role','status');
find('auth-message').after(notice);
find('mode').onchange();
if (!purpose) handle(enter);
