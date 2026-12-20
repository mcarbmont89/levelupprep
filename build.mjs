// Copies the public site and the members pages into dist/, which the Worker serves as static assets.
import { cp, mkdir, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const out = resolve(root, 'dist');
const entries = ['index.html', '_tokens.css', 'attribution.js', 'academics', 'admissions', 'athletics', 'coaches', 'members'];

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
for (const entry of entries) await cp(resolve(root, entry), resolve(out, entry), { recursive: true });
console.log(`Built ${entries.length} entries into dist/`);
