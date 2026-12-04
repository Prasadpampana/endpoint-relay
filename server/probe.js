import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList } from 'node:net';

const blocked = new BlockList();
for (const [ip, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]
]) blocked.addSubnet(ip, prefix);

export function parseTarget(input, hosts) {
  if (typeof input !== 'string' || input.length > 2048) return null;
  try {
    const url = new URL(input);
    if (url.protocol === 'https:' && hosts.has(url.hostname) &&
        /^[a-z][a-z0-9.-]*\.[a-z]+$/.test(url.hostname) &&
        !url.port && !url.username && !url.password && !url.search && !url.hash) return url;
  } catch { return null; }
  return null;
}

export async function probe(input, hosts) {
  const start = performance.now();
  const result = (ok, detail) => ({ ok, detail, latency: Math.round(performance.now() - start) });
  const url = parseTarget(input, hosts);
  if (!url) return result(false, 'Destination denied');
  let timer;
  try {
    const { address } = await Promise.race([
      lookup(url.hostname, { family: 4 }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error()), 3000); })
    ]);
    if (blocked.check(address)) return result(false, 'Destination denied');
    return await new Promise((resolve) => {
      const signal = AbortSignal.timeout(5000);
      const req = request(url, { family: 4, autoSelectFamily: false, signal,
        lookup: (_host, _options, callback) => callback(null, address, 4) }, (res) => {
        resolve(result(res.statusCode >= 200 && res.statusCode < 300, 'HTTP ' + res.statusCode));
        res.destroy();
      });
      req.on('error', () => resolve(result(false, signal.aborted ? 'Timeout' : 'Connection failed')));
      req.end();
    });
  } catch { return result(false, 'DNS failed'); }
  finally { clearTimeout(timer); }
}
