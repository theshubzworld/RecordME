import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const SECRET_PATTERNS = [
  { name: 'Groq API Key', regex: 'gsk_[A-Za-z0-9]{16,}' },
  { name: 'OpenAI / Stripe Key', regex: 'sk-(proj-|live-|test-)?[A-Za-z0-9]{20,}' },
  { name: 'GitHub PAT', regex: 'gh[pousr]_[A-Za-z0-9]{20,}' },
  { name: 'AWS Access Key', regex: 'AKIA[0-9A-Z]{16}' },
];

let found = false;
for (const pat of SECRET_PATTERNS) {
  for (const mode of [[], ['--cached']]) {
    try {
      const out = execFileSync('git', ['grep', '-n', '-E', ...mode, pat.regex, '--', ':(exclude)tests/secret-scan.mjs'], {
        cwd: rootDir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      if (out.trim()) {
        console.error(`FAIL [Secret Scan]: Detected ${pat.name} (${mode.length ? 'staged' : 'tracked'}):\n${out}`);
        found = true;
      }
    } catch (err) {
      // git grep exits with status 1 when no matches are found (good!)
      if (err.status !== 1) {
        console.error(`Secret scan error for ${pat.name}:`, err.stderr || err.message);
        process.exit(2);
      }
    }
  }
}

if (found) {
  process.exit(1);
}
console.log('PASS [Secret Scan]: Zero secrets found in tracked or staged git files');
