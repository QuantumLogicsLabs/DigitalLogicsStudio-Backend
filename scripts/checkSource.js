const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
let count = 0, failed = 0;
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git'].includes(entry.name)) continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) { walk(file); continue; }
    if (!entry.isFile()) continue;
    try {
      if (file.endsWith('.js')) {
        const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
        if (result.status !== 0) throw new Error(result.stderr || 'Syntax check failed');
      } else if (file.endsWith('.json')) JSON.parse(fs.readFileSync(file, 'utf8'));
      else continue;
      count++;
    } catch (error) { failed++; console.error(file, error.message); }
  }
}
walk(root);
console.log(`${count} source/JSON files passed; ${failed} failed.`);
process.exitCode = failed ? 1 : 0;
