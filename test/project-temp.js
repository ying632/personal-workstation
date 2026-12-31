// Loaded only by tests. The application protects its own source tree, so
// simulated projects must be siblings of the installation, not inside it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const project = path.resolve(import.meta.dirname, '..');
// The development copy lives on C: but shares the E: installation's test area.
const install = process.platform === 'win32' && /^C:\\/i.test(project)
  ? 'E:\\工作站' : project;
const base = install + '-测试临时';
fs.mkdirSync(base, { recursive: true });
function verifyDirectory(dir) {
  const info = fs.lstatSync(dir, { bigint: true });
  const real = fs.realpathSync.native(dir);
  if (!info.isDirectory() || info.isSymbolicLink() || path.relative(dir, real) !== '') {
    throw new Error('拒绝使用链接或重定向的测试目录 ' + dir);
  }
  return info;
}
verifyDirectory(base);
const run = fs.mkdtempSync(path.join(base, 'run-'));
const owner = verifyDirectory(run);

// Each test process owns exactly one random directory. Never sweep other runs.
process.once('exit', () => {
  try {
    verifyDirectory(base);
    const current = verifyDirectory(run);
    if (path.dirname(run) !== base || !/^run-[a-zA-Z0-9]{6}$/.test(path.basename(run)) ||
        current.dev !== owner.dev || current.ino !== owner.ino) {
      throw new Error('测试目录标识已改变');
    }
    fs.rmSync(run, {recursive: true, force: true, maxRetries: 4, retryDelay: 100});
  } catch (err) {
    console.error('测试临时目录未清理', run, err.message);
    process.exitCode ||= 1;
  }
});
for (const name of ['TEMP', 'TMP', 'TMPDIR']) process.env[name] = run;
if (path.resolve(os.tmpdir()) !== run) throw new Error('测试临时目录未生效');
