import crypto from 'node:crypto';

const tasks = new Map();

export function createTask(type, title) {
  const id = `task_${crypto.randomBytes(6).toString('hex')}`;
  const task = {
    id,
    type,
    title,
    status: 'running',
    percent: 0,
    message: '准备中',
    logs: [],
    createdAt: new Date().toISOString(),
    finishedAt: null,
  };
  tasks.set(id, task);
  return task;
}

export function updateTask(id, patch) {
  const t = tasks.get(id);
  if (!t) return null;
  Object.assign(t, patch);
  if (patch.message) {
    t.logs.push({ at: new Date().toISOString(), message: patch.message });
    if (t.logs.length > 200) t.logs.shift();
  }
  if (patch.status === 'done' || patch.status === 'failed') {
    t.finishedAt = new Date().toISOString();
  }
  return t;
}

export function getTask(id) {
  return tasks.get(id) || null;
}

export function listTasks() {
  return [...tasks.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 50);
}

export function runTask(type, title, fn) {
  const task = createTask(type, title);
  (async () => {
    try {
      await fn(task);
      if (task.status === 'running') {
        updateTask(task.id, { status: 'done', percent: 100, message: '完成' });
      }
    } catch (err) {
      updateTask(task.id, { status: 'failed', message: err.message || '执行失败' });
    }
  })();
  return task;
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
