#!/usr/bin/env node
// One command to put the members area live on Cloudflare.
//   node scripts/setup-cloudflare.mjs
// Tuition is recorded by the owner (cash, check, card at the desk, education provider funding); no card data online.
//
// What it does, in order, and safe to run again:
//   1. checks you are logged in to Wrangler
//   2. creates the D1 database "prep-db" if it does not exist, and binds it as DB in wrangler.jsonc
//   3. applies the database migrations (tables, school year, calendar)
//   4. builds the site and deploys the Worker
//   5. if there is no admin yet, sets a one-time BOOTSTRAP_TOKEN and prints the setup link
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DB_NAME = 'prep-db';
const configPath = resolve(root, 'wrangler.jsonc');
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

const step = (n, text) => console.log(`\n\x1b[1;33m[${n}/5]\x1b[0m ${text}`);
const die = (text) => { console.error(`\n\x1b[1;31mStopped:\x1b[0m ${text}`); process.exit(1); };

// Runs wrangler and returns its output, or shows it live when interactive is true.
function wrangler(argv, { interactive = false, input } = {}) {
  if (interactive) {
    const r = spawnSync(npx, ['wrangler', ...argv], { cwd: root, stdio: 'inherit' });
    if (r.status !== 0) die(`wrangler ${argv.join(' ')} failed.`);
    return '';
  }
  try {
    return execFileSync(npx, ['wrangler', ...argv], { cwd: root, encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (e) {
    const out = `${e.stdout ?? ''}${e.stderr ?? ''}`.trim();
    throw new Error(out || e.message);
  }
}
const parseJson = (text) => JSON.parse(text.slice(text.indexOf(text.trimStart()[0] === '{' ? '{' : '[')));

// 1. login
step(1, 'Checking your Cloudflare login');
try {
  const who = wrangler(['whoami']);
  if (/not authenticated|You are not logged in/i.test(who)) throw new Error('not logged in');
  console.log(who.split('\n').filter((l) => /logged in|email|Account/i.test(l)).slice(0, 4).join('\n'));
} catch {
  console.log('You need to log in first. A browser window will open.');
  wrangler(['login'], { interactive: true });
}

// 2. database
step(2, `Making sure the database "${DB_NAME}" exists`);
const findDb = () => parseJson(wrangler(['d1', 'list', '--json'])).find((d) => d.name === DB_NAME);
let db = findDb();
if (!db) {
  console.log('Creating it now (in the US, close to Indio)…');
  wrangler(['d1', 'create', DB_NAME, '--location', 'wnam']);
  db = findDb();
  if (!db) die('The database was created but could not be found. Run this script again.');
} else {
  console.log('Already there.');
}
const id = db.uuid ?? db.database_id ?? db.id;
const config = JSON.parse(readFileSync(configPath, 'utf8'));
config.d1_databases = [{ binding: 'DB', database_name: DB_NAME, database_id: id, migrations_dir: 'migrations' }];
writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
console.log(`wrangler.jsonc now points DB at ${id}.`);

// 3. migrations
step(3, 'Creating the tables and loading the school year and calendar');
wrangler(['d1', 'migrations', 'apply', DB_NAME, '--remote'], { interactive: true });

// 4. build and deploy
step(4, 'Building the site and deploying');
const build = spawnSync(process.execPath, ['build.mjs'], { cwd: root, stdio: 'inherit' });
if (build.status !== 0) die('The build failed.');
wrangler(['deploy'], { interactive: true });

// 5. first admin
step(5, 'Checking for an admin account');
let admins = 1;
try {
  const out = parseJson(wrangler(['d1', 'execute', DB_NAME, '--remote', '--json', '--command', "SELECT COUNT(*) AS n FROM users WHERE role = 'admin'"]));
  admins = out[0]?.results?.[0]?.n ?? 1;
} catch (e) {
  console.log(`Could not check (${String(e.message).split('\n')[0]}). Skipping.`);
}
if (admins > 0) {
  console.log('An admin already exists. Nothing to do.');
} else {
  const token = randomBytes(18).toString('base64url');
  wrangler(['secret', 'put', 'BOOTSTRAP_TOKEN'], { input: `${token}\n` });
  console.log(`
  No admin yet. Open this page on your site and create the owner account:

      https://<your-site>/members/join/?setup

  Setup code (works once):  ${token}

  After the account is created, remove the code:
      npx wrangler secret delete BOOTSTRAP_TOKEN`);
}
console.log('\n\x1b[1;32mDone.\x1b[0m Members area: https://<your-site>/members/\n');
