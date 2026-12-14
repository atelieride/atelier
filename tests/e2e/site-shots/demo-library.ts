import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { AUTHOR } from '../../../src/demo/world/project';

// The Folders shot's second folder: acme-ui, the components the fictional store's pages use, by the world's author.
// It sits next to the store in the fake home, as a library a change to the store often spans.
export const LIBRARY_NAME = 'acme-ui';

const FILES: Record<string, string> = {
  'package.json': '{\n  "name": "@acme/ui",\n  "version": "2.4.0",\n  "main": "src/index.ts"\n}\n',
  'README.md': '# acme-ui\n\nThe components every Acme app shares.\n',
  'src/index.ts': "export { Banner } from './Banner';\nexport { Button } from './Button';\n",
  'src/Button.tsx': "export function Button({ label, onClick }: { label: string; onClick(): void }) {\n  return <button className=\"acme-button\" onClick={onClick}>{label}</button>;\n}\n",
  'src/Banner.tsx': "import { Button } from './Button';\n\nexport interface BannerProps {\n  title: string;\n  action?: { label: string; onClick(): void };\n}\n\n/** A welcome strip across the top of a page, with at most one action. */\nexport function Banner({ title, action }: BannerProps) {\n  return (\n    <section className=\"acme-banner\" role=\"status\">\n      <h2>{title}</h2>\n      {action && <Button label={action.label} onClick={action.onClick} />}\n    </section>\n  );\n}\n",
  'src/tokens.css': ':root {\n  --acme-accent: #8b5cf6;\n  --acme-radius: 10px;\n}\n'
};

const COMMITS = [
  { message: 'Start the shared components', files: ['package.json', 'README.md', 'src/Button.tsx', 'src/tokens.css'] },
  { message: 'Add the welcome banner', files: ['src/Banner.tsx', 'src/index.ts'] }
];

const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', `user.name=${AUTHOR.name}`, '-c', `user.email=${AUTHOR.email}`, ...a], { cwd, env: gitEnv });

/** Creates <home>/code/acme-ui with its two-commit history and returns its path. */
export function makeDemoLibrary(home: string): string {
  const root = join(home, 'code', LIBRARY_NAME);
  for (const [rel, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  git(root, 'init', '-q', '-b', 'main');
  for (const c of COMMITS) {
    git(root, 'add', '--', ...c.files);
    git(root, 'commit', '-q', '-m', c.message);
  }
  return root;
}
