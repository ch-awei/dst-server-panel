import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { ROOT_DIR } from '../config.js';
import { updateTask } from '../lib/tasks.js';

const exec = promisify(execFile);
const APP_ROOT = process.env.DST_PANEL_UPDATE_ROOT || ROOT_DIR;
const GIT_TIMEOUT = 30000;
const BUILD_TIMEOUT = 10 * 60 * 1000;

let updating = false;

export function isUpdating() {
  return updating;
}

export function canAutoRestart() {
  // systemd 服务会设置 INVOCATION_ID，退出进程后由 Restart=always 自动拉起
  return Boolean(process.env.INVOCATION_ID) || process.env.DST_PANEL_RESTART_ON_UPDATE === '1';
}

async function git(args, opts = {}) {
  const { stdout } = await exec('git', ['-c', `safe.directory=${APP_ROOT}`, ...args], {
    cwd: APP_ROOT,
    timeout: GIT_TIMEOUT,
    maxBuffer: 1024 * 1024,
    ...opts,
  });
  return String(stdout || '').trim();
}

async function hasGitRepo() {
  try {
    await fsp.access(path.join(APP_ROOT, '.git'));
    return true;
  } catch {
    return false;
  }
}

async function currentBranch() {
  try {
    const branch = await git(['symbolic-ref', '--short', 'HEAD']);
    if (branch) return branch;
  } catch {
    /* ignore */
  }
  return 'main';
}

async function readVersion() {
  try {
    const raw = await fsp.readFile(path.join(APP_ROOT, 'package.json'), 'utf8');
    return JSON.parse(raw).version || '';
  } catch {
    return '';
  }
}

async function readCommit(ref) {
  try {
    const raw = await git(['log', '-1', '--format=%H%n%h%n%cI%n%s', ref]);
    const [hash, short, date, ...rest] = raw.split('\n');
    if (!hash) return null;
    return { hash, short, date, subject: rest.join(' ') };
  } catch {
    return null;
  }
}

function gitErrorReason(err) {
  const text = `${err?.stderr || ''}\n${err?.message || ''}`.toLowerCase();
  if (text.includes('authentication') || text.includes('could not read username') || text.includes('repository not found')) {
    return '无法访问远程仓库（可能需要登录凭据或仓库不是公开仓库）';
  }
  if (text.includes('could not resolve host') || text.includes('network') || text.includes('timed out')) {
    return '无法连接远程仓库，请检查服务器的网络';
  }
  if (text.includes('couldn\'t find remote ref') || text.includes('could not find remote ref')) {
    return '远程仓库分支不存在或仓库还没有提交';
  }
  const line = String(err?.stderr || err?.message || '未知错误').trim().split('\n').filter(Boolean).pop();
  return `检查更新失败：${line || '未知错误'}`;
}

export async function checkForUpdates() {
  const version = await readVersion();
  const base = {
    version,
    supported: true,
    available: false,
    current: null,
    latest: null,
    branch: '',
    reason: '',
    autoRestart: canAutoRestart(),
    checkedAt: new Date().toISOString(),
  };

  if (!(await hasGitRepo())) {
    return { ...base, supported: false, reason: '当前部署不是 git 仓库，无法自动检查更新' };
  }

  const branch = await currentBranch();
  base.branch = branch;
  try {
    await git(['fetch', '--quiet', '--depth=1', 'origin', branch]);
  } catch (err) {
    return { ...base, reason: gitErrorReason(err) };
  }

  const latest = await readCommit('FETCH_HEAD');
  const current = await readCommit('HEAD');
  if (!latest) {
    return { ...base, current, reason: '远程仓库没有可用的提交' };
  }
  return {
    ...base,
    available: !current || current.hash !== latest.hash,
    current,
    latest,
  };
}

function runStream(cmd, args, opts, onLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
    const handle = (buf) => {
      const text = buf.toString('utf8');
      for (const line of text.split(/\r?\n/)) if (line.trim()) onLine(line.trim().slice(0, 180));
    };
    child.stdout.on('data', handle);
    child.stderr.on('data', handle);
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} 退出码 ${code}`))));
  });
}

async function resolveNpm() {
  const sibling = path.join(path.dirname(process.execPath), 'npm');
  try {
    await fsp.access(sibling, fs.constants.X_OK);
    return sibling;
  } catch {
    return 'npm';
  }
}

export async function applyUpdate(task) {
  if (updating) throw new Error('更新正在进行中');
  if (!(await hasGitRepo())) throw new Error('当前部署不是 git 仓库，无法自动更新');
  updating = true;
  let restarting = false;
  try {
    const branch = await currentBranch();
    updateTask(task.id, { percent: 10, message: `拉取远程分支 ${branch}` });
    try {
      await git(['fetch', '--quiet', '--depth=1', 'origin', branch], { timeout: 60000 });
    } catch (err) {
      throw new Error(gitErrorReason(err));
    }

    updateTask(task.id, { percent: 25, message: '切换到最新代码' });
    await git(['reset', '--hard', 'FETCH_HEAD']);

    const npm = await resolveNpm();
    const npmOpts = { cwd: APP_ROOT, timeout: BUILD_TIMEOUT };

    updateTask(task.id, { percent: 35, message: '安装 npm 依赖（可能需要几分钟）' });
    try {
      await runStream(npm, ['ci', '--no-audit', '--no-fund'], npmOpts, (line) => {
        updateTask(task.id, { percent: 50, message: line });
      });
    } catch (err) {
      updateTask(task.id, { percent: 50, message: 'npm ci 失败，改用 npm install 重试' });
      await runStream(npm, ['install', '--no-audit', '--no-fund'], npmOpts, (line) => {
        updateTask(task.id, { percent: 55, message: line });
      });
    }

    updateTask(task.id, { percent: 70, message: '构建前端' });
    await runStream(npm, ['run', 'build'], npmOpts, (line) => {
      updateTask(task.id, { percent: 85, message: line });
    });

    if (canAutoRestart()) {
      restarting = true;
      task.restart = true;
      updateTask(task.id, { percent: 98, message: '更新完成，面板服务即将重启' });
      // 等待任务状态被前端轮询到后再退出，由 systemd 自动拉起新版本
      setTimeout(() => process.exit(0), 3000);
    } else {
      task.restart = false;
      updateTask(task.id, { percent: 98, message: '更新完成，请手动重启面板服务后生效' });
    }
    return true;
  } finally {
    if (!restarting) updating = false;
  }
}
