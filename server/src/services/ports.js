import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { IS_MOCK } from '../config.js';

const exec = promisify(execFile);

export async function listeningPorts() {
  if (IS_MOCK) return new Set();
  try {
    const { stdout } = await exec('ss', ['-lntu']);
    const ports = new Set();
    for (const line of stdout.split(/\n/)) {
      const m = line.match(/:(\d+)\s/);
      if (m) ports.add(Number(m[1]));
    }
    return ports;
  } catch {
    return new Set();
  }
}

export async function findPortConflicts(ports) {
  const used = await listeningPorts();
  return ports.filter((p) => p && used.has(Number(p)));
}
