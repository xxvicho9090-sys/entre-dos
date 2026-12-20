// Almacenamiento clave → JSON.
// Con DATABASE_URL usa Postgres (datos compartidos y persistentes).
// Sin ella usa data.json local (solo para desarrollo).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const dir = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.join(dir, 'data.json');
const url = (process.env.DATABASE_URL || '').trim().replace(/^DATABASE_URL=/, '').replace(/^['"]|['"]$/g, '');
let pool = null;
let mem = {};

export async function init() {
  if (url) {
    const local = /localhost|127\.0\.0\.1/.test(url);
    pool = new pg.Pool({ connectionString: url, ssl: local ? false : { rejectUnauthorized: false }, max: 5 });
    await pool.query('create table if not exists kv (k text primary key, v jsonb not null)');
    console.log('Almacenamiento: Postgres');
  } else {
    if (fs.existsSync(FILE)) mem = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    console.log('Almacenamiento: archivo local data.json (solo desarrollo)');
  }
}

export async function get(k) {
  if (pool) {
    const r = await pool.query('select v from kv where k = $1', [k]);
    return r.rows[0]?.v ?? null;
  }
  return mem[k] ?? null;
}

export async function set(k, v) {
  if (pool) {
    await pool.query('insert into kv (k, v) values ($1, $2) on conflict (k) do update set v = excluded.v', [k, JSON.stringify(v)]);
    return;
  }
  mem[k] = v;
  fs.writeFileSync(FILE, JSON.stringify(mem));
}
