import fsp from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from '../config.js';

const file = path.join(DATA_DIR, 'audit.jsonl');

export async function audit(req, action, detail = '', result = 'ok') {
  const entry = {
    at: new Date().toISOString(),
    user: req.user?.username || 'system',
    ip: req.ip,
    action,
    detail,
    result,
  };
  try {
    await fsp.appendFile(file, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch {
    /* ignore */
  }
}

export async function readAudit(limit = 100) {
  try {
    const raw = await fsp.readFile(file, 'utf8');
    return raw
      .split(/\r?\n/)
      .filter(Boolean)
      .slice(-limit)
      .reverse()
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}
