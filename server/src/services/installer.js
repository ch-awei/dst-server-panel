import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import { IS_MOCK, getPaths, getSettings } from '../config.js';
import { updateTask, sleep } from '../lib/tasks.js';

function runStream(cmd, args, opts, onLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
    const handle = (buf) => {
      const text = buf.toString('utf8');
      for (const line of text.split(/\r?\n/)) if (line.trim()) onLine(line.trim());
    };
    child.stdout.on('data', handle);
    child.stderr.on('data', handle);
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} 退出码 ${code}`))));
  });
}

export async function installOrUpdateDst(task) {
  if (IS_MOCK) {
    const steps = [
      [10, '连接 Steam 内容服务器'],
      [35, '校验 appmanifest'],
      [65, '下载服务端文件'],
      [90, '校验文件完整性'],
      [100, 'DST 服务端已就绪'],
    ];
    for (const [percent, message] of steps) {
      await sleep(450);
      updateTask(task.id, { percent, message });
    }
    return true;
  }

  const settings = getSettings();
  const steamcmd = settings.paths.steamcmd || 'steamcmd';
  updateTask(task.id, { percent: 5, message: '启动 steamcmd' });
  let lines = 0;
  await runStream(
    steamcmd,
    ['+login', 'anonymous', '+app_update', '343050', 'validate', '+quit'],
    { cwd: getPaths().dstHome || process.cwd() },
    (line) => {
      lines++;
      const percent = Math.min(95, 5 + lines * 2);
      updateTask(task.id, { percent, message: line.slice(0, 180) });
    },
  );
  updateTask(task.id, { percent: 100, message: '更新完成' });
  return true;
}

export async function updateServerMods(task, clusterDir) {
  if (IS_MOCK) {
    const steps = [
      [15, '读取 dedicated_server_mods_setup.lua'],
      [45, '下载创意工坊内容'],
      [80, '解压 MOD 到 mods 目录'],
      [100, 'MOD 更新完成'],
    ];
    for (const [percent, message] of steps) {
      await sleep(400);
      updateTask(task.id, { percent, message });
    }
    return true;
  }

  const paths = getPaths();
  await runStream(
    paths.bin,
    ['-only_update_server_mods', '-console'],
    { cwd: paths.binDir },
    (line) => updateTask(task.id, { percent: 50, message: line.slice(0, 180) }),
  );
  updateTask(task.id, { percent: 100, message: 'MOD 更新完成' });
  return true;
}

export async function checkWritable(dir) {
  await fsp.mkdir(dir, { recursive: true });
  const probe = `${dir}/.write-test`;
  await fsp.writeFile(probe, 'ok');
  await fsp.rm(probe, { force: true });
  return true;
}
