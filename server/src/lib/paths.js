import path from 'node:path';

export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function assertInside(root, target) {
  const r = path.resolve(root);
  const t = path.resolve(target);
  if (t !== r && !t.startsWith(r + path.sep)) {
    throw new HttpError(400, 'PATH_ESCAPE', '路径不合法');
  }
  return t;
}

export function safeJoin(root, ...parts) {
  return assertInside(root, path.join(root, ...parts));
}

export function validName(name) {
  return typeof name === 'string' && /^[A-Za-z0-9_\-. ]{1,64}$/.test(name) && !name.includes('..');
}

export function maskToken(token) {
  if (!token) return '';
  const t = String(token);
  if (t.length <= 10) return '******';
  return `${t.slice(0, 6)}${'*'.repeat(Math.min(12, t.length - 10))}${t.slice(-4)}`;
}

export function formatBytes(n) {
  if (!n) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}
