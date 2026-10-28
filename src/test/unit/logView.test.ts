import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Uri } from 'vscode';
import LogView, { Log } from '../../views/logView';
import { makeRepository, renderView } from './views/fixtures';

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

suite('LogView.update', () => {
  let tmp: string;

  setup(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'edamagit-logview-'));
    git(tmp, ['init', '-q', '-b', 'main']);
    git(tmp, ['commit', '-q', '--allow-empty', '-m', 'init']);
  });

  teardown(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  test('renders a git error instead of throwing when the logged branch is deleted', async () => {
    git(tmp, ['branch', 'feature']);
    const repo = makeRepository({ uri: Uri.file(tmp) });
    const view = new LogView(Log.buildUri(repo, ['feature'], ['log', '--format=%H\x1f%d\x1f%an\x1f%at\x1f%s'], []));

    git(tmp, ['branch', '-D', 'feature']);
    await view.update(repo);

    const text = renderView(view);
    assert.match(text, /^Commits in feature/);
    assert.match(text, /GitError!/);
  });
});
