import { DatabaseSync, backup } from 'node:sqlite';
import { existsSync, renameSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [legacy, owner] = process.argv.slice(2);
if (!legacy || !owner) throw new Error('Supply the old SQLite path and the destination owner email');
const directory = resolve(process.env.DATA_DIR || 'data');
const accounts = new DatabaseSync(join(directory,'accounts.sqlite'),{readOnly:true});
const row = accounts.prepare("SELECT team FROM users WHERE email=? AND role='owner'").get(owner.toLowerCase());
accounts.close();
if (!row) throw new Error('Workspace owner missing');
const target = join(directory,'workspace-' + row.team + '.sqlite');
if (resolve(legacy) === target || existsSync(target+'-wal') || existsSync(target+'-shm')) {
  throw new Error('Choose a separate source and stop the destination service first');
}
const source = new DatabaseSync(legacy,{readOnly:true});
const destination = new DatabaseSync(target,{readOnly:true});
const used = destination.prepare('SELECT (SELECT COUNT(*) FROM checks) + (SELECT COUNT(*) FROM activity) AS total').get().total;
destination.close();
if (used > 1) throw new Error('Import only into a new workspace');
for (const table of ['monitors','checks','incidents','activity']) source.prepare('SELECT * FROM ' + table + ' LIMIT 1').get();
const staged = target + '.import';
if (existsSync(staged) || existsSync(target+'.original')) throw new Error('Existing migration files found');
await backup(source,staged);
source.close();
renameSync(target,target+'.original');
try { renameSync(staged,target); }
catch (error) { renameSync(target+'.original',target); throw error; }
console.log('Imported into workspace',row.team);
