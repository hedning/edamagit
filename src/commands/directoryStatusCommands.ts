import { commands, TextEditor, window } from 'vscode';
import { views } from '../extension';
import * as Constants from '../common/constants';
import DirectoryStatusView, { RepositoryItemView } from '../views/directoryStatusView';
import { TerminalItemView } from '../views/terminals/terminalsSectionView';
import { magitStatusForPath } from './statusCommands';

type DirectoryViewCommand = (view: DirectoryStatusView) => Promise<any>;

/**
 * Directory status views have no repository, so the repo-priming wrappers
 * can't serve them. Route to `handler` when the editor shows one, otherwise
 * fall through to the regular command.
 */
export function onDirectoryView(handler: DirectoryViewCommand, fallback: (editor: TextEditor) => Promise<any>) {
  return (editor: TextEditor) => {
    const view = views.get(editor.document.uri.toString());
    return view instanceof DirectoryStatusView ? handler(view) : fallback(editor);
  };
}

export const directoryVisitAtPoint = (inWorktree: boolean): DirectoryViewCommand => async view => {
  const position = window.activeTextEditor?.selection.active;
  if (!position) return;
  const selected = view.click(position);

  if (selected instanceof RepositoryItemView) {
    // ctrl+enter opens the repository folder in VS Code, as for worktrees.
    return inWorktree
      ? magitStatusForPath(selected.repo.uri)
      : commands.executeCommand('vscode.openFolder', selected.repo.uri);
  }
  if (selected instanceof TerminalItemView) {
    return selected.terminal.show();
  }
  window.setStatusBarMessage('There is no thing at point that could be visited', Constants.StatusMessageDisplayTimeout);
};

export async function directoryRefresh(view: DirectoryStatusView) {
  return view.update();
}
