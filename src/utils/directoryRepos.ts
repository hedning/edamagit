import * as fs from 'fs/promises';
import * as path from 'path';
import { Uri } from 'vscode';
import { resolveGitDir } from './gitDir';
import { gitRunInUri, LogLevel } from './gitRawRunner';

export interface ChildRepo {
  name: string;
  uri: Uri;
  /** Checked-out branch; undefined when detached or HEAD is unreadable. */
  branch?: string;
  /** Last commit on HEAD; undefined for an empty repo or when git fails. */
  commit?: { hash: string; subject: string };
}

/**
 * The immediate subdirectories of `dir` that are git working trees, i.e. have
 * a `.git` directory or `.git` pointer file (linked worktree / submodule).
 * Sorted by name.
 */
export async function listChildRepos(dir: Uri): Promise<ChildRepo[]> {
  let entries;
  try {
    entries = await fs.readdir(dir.fsPath, { withFileTypes: true });
  } catch {
    return [];
  }

  const repos = await Promise.all(entries
    .filter(e => e.isDirectory())
    .map(async (e): Promise<ChildRepo | undefined> => {
      const childPath = path.join(dir.fsPath, e.name);
      try {
        await fs.stat(path.join(childPath, '.git'));
      } catch {
        return undefined;
      }
      const uri = Uri.file(childPath);
      const [branch, commit] = await Promise.all([readBranch(uri), readLastCommit(uri)]);
      return { name: e.name, uri, branch, commit };
    }));

  return repos
    .filter((r): r is ChildRepo => r !== undefined)
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function readBranch(repoRoot: Uri): Promise<string | undefined> {
  try {
    const { gitDir } = await resolveGitDir(repoRoot);
    const head = (await fs.readFile(path.join(gitDir.fsPath, 'HEAD'), 'utf8')).trim();
    return head.match(/^ref:\s*refs\/heads\/(.+)$/)?.[1];
  } catch {
    return undefined;
  }
}

async function readLastCommit(repoRoot: Uri): Promise<ChildRepo['commit']> {
  try {
    const { stdout } = await gitRunInUri(repoRoot, ['log', '-1', '--format=%H%x00%s'], {}, LogLevel.None);
    const [hash, subject] = stdout.trimEnd().split('\0');
    return hash ? { hash, subject: subject ?? '' } : undefined;
  } catch {
    return undefined;
  }
}
