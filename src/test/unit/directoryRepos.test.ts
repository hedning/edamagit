import * as assert from 'assert';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { Uri } from 'vscode';
import { listChildRepos } from '../../utils/directoryRepos';

suite('listChildRepos', () => {
  let tmp: string;

  setup(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'edamagit-dirrepos-'));
  });

  teardown(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  test('lists immediate git children sorted, with branch or short hash', async () => {
    await fs.mkdir(path.join(tmp, 'b-repo', '.git'), { recursive: true });
    await fs.writeFile(path.join(tmp, 'b-repo', '.git', 'HEAD'), 'ref: refs/heads/feature/x\n');
    await fs.mkdir(path.join(tmp, 'a-repo', '.git'), { recursive: true });
    await fs.writeFile(path.join(tmp, 'a-repo', '.git', 'HEAD'), '0123456789abcdef\n');
    await fs.mkdir(path.join(tmp, 'plain'), { recursive: true });
    await fs.mkdir(path.join(tmp, 'plain', 'nested', '.git'), { recursive: true });
    await fs.writeFile(path.join(tmp, 'file.txt'), '');

    const repos = await listChildRepos(Uri.file(tmp));

    assert.deepStrictEqual(repos.map(r => [r.name, r.uri.fsPath, r.head]), [
      ['a-repo', path.join(tmp, 'a-repo'), '0123456'],
      ['b-repo', path.join(tmp, 'b-repo'), 'feature/x'],
    ]);
  });

  test('follows a .git pointer file (linked worktree)', async () => {
    const wtGitDir = path.join(tmp, 'main', '.git', 'worktrees', 'wt');
    await fs.mkdir(wtGitDir, { recursive: true });
    await fs.writeFile(path.join(wtGitDir, 'HEAD'), 'ref: refs/heads/wt-branch\n');
    await fs.writeFile(path.join(tmp, 'main', '.git', 'HEAD'), 'ref: refs/heads/main\n');
    await fs.mkdir(path.join(tmp, 'wt'));
    await fs.writeFile(path.join(tmp, 'wt', '.git'), `gitdir: ${wtGitDir}\n`);

    const repos = await listChildRepos(Uri.file(tmp));

    assert.deepStrictEqual(repos.map(r => [r.name, r.head]), [
      ['main', 'main'],
      ['wt', 'wt-branch'],
    ]);
  });

  test('missing directory yields no repos', async () => {
    assert.deepStrictEqual(await listChildRepos(Uri.file(path.join(tmp, 'nope'))), []);
  });
});
