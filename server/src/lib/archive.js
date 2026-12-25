import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import archiver from 'archiver';
import unzipper from 'unzipper';
import { HttpError } from './paths.js';

export async function extractZip(zipPath, destDir) {
  await fsp.mkdir(destDir, { recursive: true });
  const dir = await unzipper.Open.file(zipPath);
  const root = path.resolve(destDir);
  for (const entry of dir.files) {
    const target = path.resolve(destDir, entry.path);
    if (target !== root && !target.startsWith(root + path.sep)) {
      throw new HttpError(400, 'ZIP_SLIP', `压缩包包含非法路径: ${entry.path}`);
    }
    if (entry.type === 'SymbolicLink') {
      throw new HttpError(400, 'ZIP_SYMLINK', '压缩包不允许包含符号链接');
    }
    if (entry.type === 'Directory') {
      await fsp.mkdir(target, { recursive: true });
      continue;
    }
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await new Promise((resolve, reject) => {
      entry
        .stream()
        .pipe(fs.createWriteStream(target))
        .on('close', resolve)
        .on('error', reject);
    });
  }
}

const DEFAULT_EXCLUDES = [/server_log\.txt$/, /server_chat_log\.txt$/, /\.log$/, /[\\/]backup[\\/]/];

export function createZipStream(sourceDir, excludes = DEFAULT_EXCLUDES) {
  const archive = archiver('zip', { zlib: { level: 6 } });
  archive.on('warning', (err) => {
    if (err.code !== 'ENOENT') throw err;
  });
  archive.glob('**/*', {
    cwd: sourceDir,
    dot: true,
    ignore: ['**/server_log.txt', '**/server_chat_log.txt', '**/*.log', '**/backup/**'],
  });
  archive.finalize();
  return archive;
}
