// Build de Vercel: genera public/sw.js con la versión del commit,
// así cada deploy actualiza la app instalada en los teléfonos.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const version = (process.env.VERCEL_GIT_COMMIT_SHA || String(Date.now())).slice(0, 12);
const sw = fs.readFileSync(path.join(root, 'sw.template.js'), 'utf8').replaceAll('__VERSION__', version);
fs.writeFileSync(path.join(root, 'public', 'sw.js'), sw);
console.log('sw.js generado, versión', version);
