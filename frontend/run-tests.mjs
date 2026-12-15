// Un terminal VS Code peut ouvrir « c:\ » au lieu de « C:\ » : Vitest se charge
// alors deux fois et échoue. Il est donc lancé depuis le chemin exact du disque.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';

const root = realpathSync.native(import.meta.dirname);
const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs');
const { status } = spawnSync(process.execPath, [vitest, 'run', ...process.argv.slice(2)], {
  cwd: root,
  stdio: 'inherit',
});
process.exit(status ?? 1);
