import { h } from 'vue';
import { ElMessageBox } from 'element-plus';

function commitLine(label, commit) {
  if (!commit) return h('div', { style: 'color: var(--el-text-color-secondary)' }, `${label}：未知`);
  const date = commit.date ? new Date(commit.date).toLocaleString() : '';
  return h('div', { style: 'margin-top: 0.25rem' }, [
    h('span', { style: 'color: var(--el-text-color-secondary)' }, `${label}：`),
    h('b', { style: 'font-family: var(--el-font-family-monospace, monospace)' }, commit.short || ''),
    h('span', { style: 'color: var(--el-text-color-secondary)' }, ` ${commit.subject || ''}`),
    date ? h('div', { style: 'color: var(--el-text-color-placeholder); font-size: var(--el-font-size-extra-small)' }, date) : null,
  ]);
}

export async function promptUpdate(info, updater) {
  if (!info?.available) return false;
  try {
    await ElMessageBox.confirm(
      h('div', [
        h('div', '检测到面板有新版本，更新后服务会自动重启：'),
        commitLine('当前', info.current),
        commitLine('最新', info.latest),
        h(
          'div',
          { style: 'margin-top: 0.75rem; color: var(--el-text-color-secondary)' },
          '更新会自动拉取代码、安装依赖并重新构建前端，通常需要 1-3 分钟，期间请勿关闭服务器电源。',
        ),
      ]),
      '发现新版本',
      {
        confirmButtonText: '立即更新',
        cancelButtonText: '稍后',
        type: 'info',
        distinguishCancelAndClose: true,
      },
    );
  } catch {
    return false;
  }
  try {
    await updater.apply();
    return true;
  } catch {
    return false;
  }
}
