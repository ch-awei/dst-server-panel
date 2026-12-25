import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { IS_MOCK, getPaths, getSettings } from '../config.js';

const exec = promisify(execFile);

async function which(cmd) {
  try {
    const { stdout } = await exec('which', [cmd]);
    return stdout.trim();
  } catch {
    return null;
  }
}

async function diskFree(dir) {
  try {
    const stat = await fsp.statfs(dir);
    return stat.bavail * stat.bsize;
  } catch {
    return 0;
  }
}

async function swapTotal() {
  try {
    const raw = await fsp.readFile('/proc/meminfo', 'utf8');
    const m = raw.match(/SwapTotal:\s+(\d+)\s+kB/);
    return m ? Number(m[1]) * 1024 : 0;
  } catch {
    return 0;
  }
}

async function listeningPorts() {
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

export async function envCheck() {
  const paths = getPaths();
  const settings = getSettings();
  const checks = [];

  checks.push({
    key: 'node',
    label: 'Node.js',
    ok: Number(process.versions.node.split('.')[0]) >= 18,
    detail: `v${process.versions.node}`,
    hint: '需要 Node.js 18 以上',
  });

  if (IS_MOCK) {
    checks.push({ key: 'tmux', label: 'tmux', ok: true, detail: 'mock', hint: '' });
    checks.push({ key: 'steamcmd', label: 'steamcmd', ok: true, detail: 'mock', hint: '' });
    checks.push({ key: 'dst', label: 'DST 服务端', ok: true, detail: 'mock 已安装', hint: '' });
    checks.push({ key: 'swap', label: 'Swap', ok: true, detail: '2 GB (mock)', hint: '' });
    checks.push({ key: 'disk', label: '磁盘空间', ok: true, detail: '50 GB 可用 (mock)', hint: '' });
    checks.push({ key: 'writable', label: '目录写权限', ok: true, detail: paths.clusterRoot, hint: '' });
    checks.push({ key: 'ports', label: '端口占用', ok: true, detail: '未检测到冲突 (mock)', hint: '' });
    return { checks, paths, mode: 'mock' };
  }

  const tmuxBin = await which('tmux');
  checks.push({
    key: 'tmux',
    label: 'tmux',
    ok: Boolean(tmuxBin),
    detail: tmuxBin || '未安装',
    hint: 'sudo apt install -y tmux',
  });

  const steamcmdBin = (await which(settings.paths.steamcmd || 'steamcmd')) || (await which('steamcmd'));
  checks.push({
    key: 'steamcmd',
    label: 'steamcmd',
    ok: Boolean(steamcmdBin),
    detail: steamcmdBin || '未安装',
    hint: '运行 scripts/bootstrap.sh，或参考 Valve 官方文档安装',
  });

  let dstOk = false;
  let dstDetail = paths.bin;
  try {
    await fsp.access(paths.bin, fsp.constants ? fsp.constants.X_OK : 1);
    dstOk = true;
    dstDetail = '已安装';
  } catch {
    dstDetail = '未找到可执行文件';
  }
  checks.push({
    key: 'dst',
    label: 'DST 服务端',
    ok: dstOk,
    detail: dstDetail,
    hint: '安装/更新命令：steamcmd +login anonymous +app_update 343050 validate +quit',
  });

  const swap = await swapTotal();
  checks.push({
    key: 'swap',
    label: 'Swap',
    ok: swap > 0,
    detail: swap ? `${(swap / 1024 ** 3).toFixed(1)} GB` : '未启用',
    hint: 'sudo fallocate -l 2G /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile',
  });

  try {
    await fsp.mkdir(paths.clusterRoot, { recursive: true });
    await fsp.access(paths.clusterRoot, 2);
    checks.push({
      key: 'writable',
      label: '目录写权限',
      ok: true,
      detail: paths.clusterRoot,
      hint: '',
    });
  } catch {
    checks.push({
      key: 'writable',
      label: '目录写权限',
      ok: false,
      detail: paths.clusterRoot,
      hint: '检查运行用户对 ~/.klei 的权限',
    });
  }

  const free = await diskFree(paths.clusterRoot);
  checks.push({
    key: 'disk',
    label: '磁盘空间',
    ok: free > 2 * 1024 ** 3,
    detail: `${(free / 1024 ** 3).toFixed(1)} GB 可用`,
    hint: '建议至少保留 5 GB',
  });

  const used = await listeningPorts();
  const conflict = [10999, 11000].filter((p) => used.has(p));
  checks.push({
    key: 'ports',
    label: '端口占用',
    ok: conflict.length === 0,
    detail: conflict.length ? `${conflict.join(', ')} 已被占用` : '10999 / 11000 空闲',
    hint: '可在存档配置中修改端口',
  });

  return { checks, paths, mode: 'linux', host: os.hostname() };
}
