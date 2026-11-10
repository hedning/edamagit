import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { Uri } from 'vscode';
import { listChildRepos } from '../../utils/directoryRepos';

const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Alice',
  GIT_AUTHOR_EMAIL: 'alice@example.com',
  GIT_COMMITTER_NAME: 'Alice',
  GIT_COMMITTER_EMAIL: 'alice@example.com',
};

function git(cwd: string, args: string[]): string {
  const result = spawnSync('git', args, { cwd, env: gitEnv, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed (status ${result.status}): ${result.stderr}`);
  }
  return result.stdout;
}

suite('listChildRepos', () => {
  let tmp: string;

  setup(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'edamagit-dirrepos-'));
  });

  teardown(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  test('lists immediate git children sorted, with branch and last commit', async () => {
    const b = path.join(tmp, 'b-repo');
    await fs.mkdir(b);
    git(b, ['init', '-q', '-b', 'feature/x']);
    git(b, ['commit', '-q', '--allow-empty', '-m', 'Second subject\n\nbody']);
    const bHash = git(b, ['rev-parse', 'HEAD']).trim();

    const a = path.join(tmp, 'a-repo');
    await fs.mkdir(a);
    git(a, ['init', '-q', '-b', 'main']);
    git(a, ['commit', '-q', '--allow-empty', '-m', 'First']);
    git(a, ['checkout', '-q', '--detach']);
    const aHash = git(a, ['rev-parse', 'HEAD']).trim();

    await fs.mkdir(path.join(tmp, 'plain', 'nested', '.git'), { recursive: true });
    await fs.writeFile(path.join(tmp, 'file.txt'), '');

    const repos = await listChildRepos(Uri.file(tmp));

    assert.deepStrictEqual(repos.map(r => [r.name, r.uri.fsPath, r.branch, r.commit]), [
      ['a-repo', a, undefined, { hash: aHash, subject: 'First' }],
      ['b-repo', b, 'feature/x', { hash: bHash, subject: 'Second subject' }],
    ]);
  });

  test('empty repo has a branch but no commit', async () => {
    const e = path.join(tmp, 'empty');
    await fs.mkdir(e);
    git(e, ['init', '-q', '-b', 'main']);

    const repos = await listChildRepos(Uri.file(tmp));

    assert.deepStrictEqual(repos.map(r => [r.name, r.branch, r.commit]), [['empty', 'main', undefined]]);
  });

  test('follows a .git pointer file (linked worktree)', async () => {
    const main = path.join(tmp, 'main');
    await fs.mkdir(main);
    git(main, ['init', '-q', '-b', 'main']);
    git(main, ['commit', '-q', '--allow-empty', '-m', 'Init']);
    git(main, ['worktree', 'add', '-q', '-b', 'wt-branch', path.join(tmp, 'wt')]);

    const repos = await listChildRepos(Uri.file(tmp));

    assert.deepStrictEqual(repos.map(r => [r.name, r.branch, r.commit?.subject]), [
      ['main', 'main', 'Init'],
      ['wt', 'wt-branch', 'Init'],
    ]);
  });

  test('missing directory yields no repos', async () => {
    assert.deepStrictEqual(await listChildRepos(Uri.file(path.join(tmp, 'nope'))), []);
  });
});
