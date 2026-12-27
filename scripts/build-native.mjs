import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const nativeDir = path.resolve(__dirname, '..', 'native', 'gpu-render');
const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
const candidates = [
  path.join(pf86, 'Microsoft Visual Studio', '2022', 'BuildTools', 'VC', 'Auxiliary', 'Build', 'vcvars64.bat'),
  path.join(pf86, 'Microsoft Visual Studio', '2022', 'Community', 'VC', 'Auxiliary', 'Build', 'vcvars64.bat'),
  path.join(pf86, 'Microsoft Visual Studio', '2022', 'Professional', 'VC', 'Auxiliary', 'Build', 'vcvars64.bat'),
  path.join(pf86, 'Microsoft Visual Studio', '2022', 'Enterprise', 'VC', 'Auxiliary', 'Build', 'vcvars64.bat'),
];
const vcvars = candidates.find((p) => fs.existsSync(p));
if (!vcvars) {
  console.error('Could not find Visual Studio 2022 vcvars64.bat');
  process.exit(1);
}

const cmd = `call "${vcvars}" >nul && cl /nologo /O2 /EHsc /std:c++20 /W3 recordme_gpu_render.cpp /Fe:recordme-gpu-render.exe`;
const res = spawnSync('cmd.exe', ['/d', '/s', '/c', `"${cmd}"`], {
  cwd: nativeDir,
  stdio: 'inherit',
  windowsVerbatimArguments: true,
});
const objFile = path.join(nativeDir, 'recordme_gpu_render.obj');
if (fs.existsSync(objFile)) {
  try { fs.unlinkSync(objFile); } catch { /* ignore */ }
}
process.exit(res.status ?? 1);
