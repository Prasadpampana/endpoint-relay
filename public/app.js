const find = (id) => document.getElementById(id);
let token = '';
let busy = false;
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
  const {monitors, incidents, trend} = await api('dashboard');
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
    card.append(node('h3', incident.name + ' · ' + state), node('p', 'Opened ' + date(incident.opened_at)));
    if (incident.resolved_at) card.append(node('p', 'Resolved ' + date(incident.resolved_at)));
    if (state === 'Open') card.append(command('Acknowledge', 'incidents/' + incident.id + '/acknowledge'));
    return card;
  }) : [node('p', 'No incidents yet')]));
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
find('login').addEventListener('submit', (event) => {
  event.preventDefault();
  handle(async () => {
    token = new FormData(event.target).get('token').trim();
    await refresh();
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
setInterval(() => { if (!find('console').hidden && !busy) handle(refresh); }, 15000);

const launchToken = new URLSearchParams(location.hash.slice(1)).get('session');
find('signout').addEventListener('click', () => location.replace(location.pathname));
if (launchToken) {
  history.replaceState(null, '', location.pathname);
  find('login').elements.token.value = launchToken;
  find('login').requestSubmit();
}
