import * as fs from 'fs/promises';
import * as path from 'path';
import { Uri } from 'vscode';
import { resolveGitDir } from './gitDir';

export interface ChildRepo {
  name: string;
  uri: Uri;
  /** Branch name, or short hash when detached. Undefined if HEAD is unreadable. */
  head?: string;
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
      return { name: e.name, uri, head: await readHead(uri) };
    }));

  return repos
    .filter((r): r is ChildRepo => r !== undefined)
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function readHead(repoRoot: Uri): Promise<string | undefined> {
  try {
    const { gitDir } = await resolveGitDir(repoRoot);
    const head = (await fs.readFile(path.join(gitDir.fsPath, 'HEAD'), 'utf8')).trim();
    const ref = head.match(/^ref:\s*refs\/heads\/(.+)$/);
    if (ref) return ref[1];
    return head.slice(0, 7) || undefined;
  } catch {
    return undefined;
  }
}
