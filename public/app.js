const find = (id) => document.getElementById(id);
let token = '';
let busy = false;
let editing = null;
let availabilityRows = [];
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
  const headers = {Authorization: 'Bearer ' + token};
  if (data) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api/' + path, {method, headers, body: data && JSON.stringify(data)});
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}
async function handle(operation) {
  if (busy) return;
  busy = true;
  try { await operation(); find('message').textContent = ''; }
  catch (error) { find('message').textContent = error.message; }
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
  const [{monitors, incidents, trend, allowedHosts}, events] = await Promise.all([api('dashboard'), api('activity')]);
  find('host-help').textContent = 'Allowed hosts: ' + (allowedHosts.join(', ') || 'none configured');
  find('health').replaceChildren(...monitors.map((monitor) => {
    const card = node('article', '');
    card.append(node('h3', monitor.name), node('p', monitor.url || 'Simulation'),
      node('strong', monitor.enabled ? monitor.status : 'paused'),
      node('p', monitor.checked_at ? 'Last checked ' + date(monitor.checked_at) : 'Awaiting first check'));
    return card;
  }));
  find('events').replaceChildren(...(events.length ? events.map((event) =>
    node('li', date(event.at) + ' · ' + event.monitor + ' · ' + event.event)) : [node('li', 'No activity recorded yet')]));
  find('enabled-count').textContent = monitors.filter((monitor) => monitor.enabled).length;
  find('open-count').textContent = monitors.filter((monitor) => monitor.status === 'outage').length;
  find('sample-count').textContent = trend.reduce((sum, row) => sum + row.samples, 0);
  find('monitors').replaceChildren(...monitors.map((monitor) => {
    const { id, name, url, enabled, status, availability } = monitor;
    const path = 'monitors/' + id + '/';
    const card = node('article', '');
    card.append(node('h3', name), node('p', url ?? 'Simulated monitor'),
      node('p', (enabled ? status : 'paused') + ' · ' + (availability == null ? 'No samples' : availability + '% available')));
    if (enabled && url) card.append(command('Run check', path + 'run'));
    card.append(button('Settings', () => {
      editing = id;
      find('settings').elements.name.value = name;
      find('settings').elements.interval.value = monitor.interval;
      find('edit-error').textContent = '';
      find('editor').showModal();
    }));
    if (enabled && !url) card.append(command('Simulate fail', path + 'fail'), command('Simulate pass', path + 'pass'));
    card.append(command(enabled ? 'Pause' : 'Resume', path + (enabled ? 'pause' : 'resume')),
      button('History', async () => {
        const checks = await api(path + 'checks');
        find('history').querySelector('h2').textContent = 'Recent checks · ' + name;
        find('checks').replaceChildren(...(checks.length ? checks.map((row) =>
          node('li', date(row.at) + ' · ' + (row.ok ? 'Pass' : 'Fail') + ' · ' + row.detail + ' · ' + row.latency + ' ms'))
          : [node('li', 'No checks yet')]));
        find('history').hidden = false;
      }));
    return card;
  }));
  find('incidents').replaceChildren(...(incidents.length ? incidents.map((incident) => {
    const card = node('article', '');
    const state = incident.resolved_at ? 'Resolved' : incident.acknowledged_at ? 'Acknowledged' : 'Open';
    card.append(node('h3', '#' + incident.id + ' · ' + incident.name + ' · ' + state), node('p', 'Opened ' + date(incident.opened_at)));
    if (incident.acknowledged_at) card.append(node('p', 'Acknowledged ' + date(incident.acknowledged_at)));
    if (incident.resolved_at) card.append(node('p', 'Resolved ' + date(incident.resolved_at)));
    if (state === 'Open') card.append(command('Acknowledge', 'incidents/' + incident.id + '/acknowledge'));
    return card;
  }) : [node('p', 'No incidents yet')]));
  filterIncidents();
  availabilityRows = trend;
  renderAvailability();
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
find('login').addEventListener('submit', (event) => {
  event.preventDefault();
  handle(async () => {
    token = new FormData(event.target).get('token').trim();
    sessionStorage.removeItem('endpoint-session');
    await refresh();
    sessionStorage.setItem('endpoint-session', token);
    event.target.reset();
    event.target.hidden = true;
    find('console').hidden = false;
  });
});
find('add').addEventListener('submit', (event) => {
  event.preventDefault();
  handle(async () => {
    const input = Object.fromEntries(new FormData(event.target));
    await api('monitors', 'POST', {...input, interval: Number(input.interval)});
    event.target.reset();
    await refresh();
  });
});
find('cancel').addEventListener('click', () => find('editor').close());
find('settings').addEventListener('submit', (event) => {
  event.preventDefault();
  handle(async () => {
    const fields = find('settings').elements;
    try {
      await api('monitors/' + editing, 'PATCH', {name:fields.name.value, interval:Number(fields.interval.value)});
      find('editor').close();
      await refresh();
    } catch (error) {
      find('edit-error').textContent = error.message;
    }
  });
});
setInterval(() => { if (!find('console').hidden && !busy) handle(refresh); }, 15000);

const launchToken = new URLSearchParams(location.hash.slice(1)).get('session');
find('signout').addEventListener('click', () => {
  sessionStorage.removeItem('endpoint-session');
  location.replace(location.pathname);
});
const savedToken = launchToken || sessionStorage.getItem('endpoint-session');
if (savedToken) {
  if (launchToken) history.replaceState(null, '', location.pathname);
  find('login').elements.token.value = savedToken;
  find('login').requestSubmit();
}
