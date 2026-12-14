const path = require('node:path');
const { spawnSync } = require('node:child_process');

if (process.platform !== 'win32') {
  console.error('Build the DMS host installer on Windows x64.');
  process.exitCode = 1;
} else {
  const buildScript = path.join(__dirname, '..', 'installer', 'build.ps1');
  const result = spawnSync(
    'pwsh.exe',
    ['-NoProfile', '-File', buildScript, ...process.argv.slice(2)],
    { stdio: 'inherit' },
  );
  if (result.error) console.error(result.error.message);
  process.exitCode = result.status ?? 1;
}
