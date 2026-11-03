import { MagitRepository } from '../models/magitRepository';
import { MenuUtil, MenuState } from '../menu/menu';
import { gitRunInUri } from '../utils/gitRawRunner';
import MagitUtils from '../utils/magitUtils';
import { TabInputText, window } from 'vscode';
import { magitRepositories } from '../extension';
import { asMagitUri, repoFsPathFromMagitUri } from '../common/magitUri';
import { listWorktrees, Worktree, worktreeDescription } from '../utils/worktreeUtils';
import { PickMenuItem, PickMenuUtil } from '../menu/pickMenu';
import { magitStatusForPath } from './statusCommands';

const worktreeMenu = {
  title: 'Worktree',
  commands: [
    { label: 'b', description: 'Create new worktree', action: createWorktree },
    { label: 'c', description: 'Create new branch and worktree', action: createWorktreeAndBranch },
    { label: 'l', description: 'List worktrees', action: listAndOpenWorktree },
    { label: 'k', description: 'Remove worktree', action: removeWorktreeFromMenu },
  ]
};

export async function worktree(repository: MagitRepository) {

  return MenuUtil.showMenu(worktreeMenu, { repository });
}

async function createWorktree({ repository }: MenuState) {

  const ref = await MagitUtils.chooseRef(repository, 'Checkout ');

  if (ref) {
    const worktreePath = await window.showInputBox({ value: repository.uri.fsPath, prompt: 'Create worktree' });

    if (worktreePath) {
      const args = ['worktree', 'add', worktreePath, ref];
      return await gitRunInUri(repository.uri, args);
    }
  }
}

async function createWorktreeAndBranch({ repository }: MenuState) {

  const worktreePath = await window.showInputBox({ value: repository.uri.fsPath, prompt: 'Create worktree' });

  if (worktreePath) {

    const ref = await MagitUtils.chooseRef(repository, 'Create and checkout branch starting at');

    if (ref) {

      const branchName = await window.showInputBox({ prompt: 'Name for new branch' });

      if (branchName) {
        const args = ['worktree', 'add', '-b', branchName, worktreePath, ref];
        return await gitRunInUri(repository.uri, args);
      }
    }
  }
}

async function listAndOpenWorktree({ repository }: MenuState) {

  const worktrees = await listWorktrees(repository.uri);
  if (worktrees.length === 0) return;

  const items: PickMenuItem<Worktree>[] = worktrees.map(wt => ({
    label: wt.path.fsPath,
    description: worktreeDescription(wt),
    meta: wt,
  }));

  const chosen = await PickMenuUtil.showMenu(items, 'Open worktree status');
  if (!chosen || chosen.bare) return;

  return magitStatusForPath(chosen.path);
}

async function removeWorktreeFromMenu({ repository }: MenuState) {

  // The main worktree is always listed first and can't be removed
  const worktrees = (await listWorktrees(repository.uri)).slice(1);
  if (worktrees.length === 0) {
    window.showInformationMessage('No linked worktrees to remove');
    return;
  }

  const items: PickMenuItem<Worktree>[] = worktrees.map(wt => ({
    label: wt.path.fsPath,
    description: worktreeDescription(wt),
    meta: wt,
  }));

  const chosen = await PickMenuUtil.showMenu(items, 'Remove worktree');
  if (!chosen) return;

  return removeWorktree(repository, chosen);
}

export async function removeWorktree(repository: MagitRepository, worktree: Worktree) {

  const path = worktree.path.fsPath;
  const main = repository.worktrees[0] ?? (await listWorktrees(repository.uri))[0];

  if (!main || worktree.bare || path === main.path.fsPath) {
    window.showWarningMessage('Can\'t remove the main worktree');
    return;
  }

  const isActive = path === repository.uri.fsPath;
  const prompt = isActive ? `Remove active worktree ${path}?` : `Remove worktree ${path}?`;
  if (!await MagitUtils.confirmAction(prompt)) return;

  // Run from the main worktree so removing the active one doesn't pull the cwd out from under git
  const run = (...force: string[]) => gitRunInUri(main.path, ['worktree', 'remove', ...force, path]);

  try {
    await run();
  } catch (error: any) {
    const stderr: string = error.stderr ?? '';
    if (/locked working tree/.test(stderr)) {
      if (!await MagitUtils.confirmAction(`Worktree ${path} is locked, remove anyway?`)) return;
      await run('--force', '--force');
    } else if (/use --force/.test(stderr)) {
      if (!await MagitUtils.confirmAction(`Worktree ${path} has modified or untracked files, remove anyway?`)) return;
      await run('--force');
    } else {
      throw error;
    }
  }

  if (isActive) {
    await closeMagitViewsFor(path);
    magitRepositories.delete(path);
    return magitStatusForPath(main.path);
  }
}

async function closeMagitViewsFor(worktreePath: string) {
  const tabs = window.tabGroups.all.flatMap(group => group.tabs).filter(tab => {
    if (!(tab.input instanceof TabInputText)) return false;
    const magitUri = asMagitUri(tab.input.uri);
    return magitUri !== undefined && repoFsPathFromMagitUri(magitUri) === worktreePath;
  });
  await window.tabGroups.close(tabs);
}
