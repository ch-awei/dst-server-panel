import fs from 'node:fs/promises';
import path from 'node:path';

const queues = new Map();

export async function ensureDir(dir) {
  await fs.mkdir(dir, { recursive: true });
}

export async function readJson(file, fallback) {
  try {
    const raw = await fs.readFile(file, 'utf8');
    return JSON.parse(raw);
  } catch {
    return structuredClone(fallback);
  }
}

export async function writeJson(file, data) {
  const prev = queues.get(file) || Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => {
      await ensureDir(path.dirname(file));
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      const fh = await fs.open(tmp, 'w', 0o600);
      try {
        await fh.writeFile(JSON.stringify(data, null, 2), 'utf8');
        await fh.sync();
      } finally {
        await fh.close();
      }
      await fs.rename(tmp, file);
    });
  queues.set(file, next);
  return next;
}

export async function updateJson(file, fallback, mutate) {
  const data = await readJson(file, fallback);
  const out = (await mutate(data)) ?? data;
  await writeJson(file, out);
  return out;
}

export async function removeFile(file) {
  await fs.rm(file, { force: true });
}

export async function pathExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function dirSize(dir) {
  let total = 0;
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += await dirSize(p);
    else if (e.isFile()) {
      try {
        total += (await fs.stat(p)).size;
      } catch {
        /* ignore */
      }
    }
  }
  return total;
}
