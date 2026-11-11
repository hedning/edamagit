import { workspace, extensions, commands, ExtensionContext, Disposable, languages, window } from 'vscode';
import * as vscode from 'vscode';
import { magitFileSystemProvider } from './providers/magitFileSystemProvider';
import { registerMagitViewBuilders } from './providers/magitViewBuilders';
import { asMagitUri, repoFsPathFromMagitUri } from './common/magitUri';
import FilePathUtils from './utils/filePathUtils';
import { isInsideGitDir, repoFingerprint } from './utils/repoFingerprint';
import MagitUtils from './utils/magitUtils';
import { GitExtension, API } from './typings/git';
import { pushing } from './commands/pushingCommands';
import { branching, showRefs } from './commands/branchingCommands';
import { magitDispatch, magitHelp } from './commands/helpCommands';
import { magitStatus, magitRefresh, openTerminal, magitParentDirectoryStatus } from './commands/statusCommands';
import { magitOpenFileAtRevision, magitVisitAtPoint, magitVisitAtPointInref } from './commands/visitAtPointCommands';
import { MagitRepository } from './models/magitRepository';
import { magitCommit, setCodePath } from './commands/commitCommands';
import { magitStage, magitStageAll, magitUnstageAll, magitUnstage, stageFile, unstageFile } from './commands/stagingCommands';
import { saveClose, clearSaveClose, quitMagitView, toggleAllFoldsInChangeSection, moveToPreviousEntity, moveToNextEntity } from './commands/macros';
import HighlightProvider from './providers/highlightProvider';
import SemanticTokensProvider from './providers/semanticTokensProvider';
import { ViewDecorationProvider } from './providers/viewDecorationProvider';
import { CommandPrimer } from './commands/commandPrimer';
import * as Constants from './common/constants';
import { fetching } from './commands/fetchingCommands';
import { pulling } from './commands/pullingCommands';
import { stashing } from './commands/stashingCommands';
import { DocumentView } from './views/general/documentView';
import MagitStatusView from './views/magitStatusView';
import { magitApplyEntityAtPoint } from './commands/applyAtPointCommands';
import { magitDiscardAtPoint } from './commands/discardAtPointCommands';
import { merging } from './commands/mergingCommands';
import { rebasing } from './commands/rebasingCommands';
import { filePopup } from './commands/filePopupCommands';
import { remoting } from './commands/remotingCommands';
import { logging, logFile } from './commands/loggingCommands';
import { MagitProcessLogEntry } from './models/magitProcessLogEntry';
import { processView } from './commands/processCommands';
import { resetting, resetMixed, resetHard } from './commands/resettingCommands';
import { tagging } from './commands/taggingCommands';
import { worktree } from './commands/worktreeCommands';
import { terminal } from './commands/terminalCommands';
import { findFile } from './commands/findFileCommands';
import { diffing, diffFile } from './commands/diffingCommands';
import { ignoring } from './commands/ignoringCommands';
import { running } from './commands/runningCommands';
import { cherryPicking } from './commands/cherryPickingCommands';
import { reverting } from './commands/revertingCommands';
import { reverseAtPoint } from './commands/reverseAtPointCommands';
import { blameFile } from './commands/blamingCommands';
import { copySectionValueCommand } from './commands/copySectionValueCommands';
import { copyBufferRevisionCommands } from './commands/copyBufferRevisionCommands';
import { submodules } from './commands/submodulesCommands';
import { forgeRefreshInterval } from './forge';
import { View } from './views/general/view';
import { SymbolProvider } from './providers/symbolProvider';
import { GitHistoryFileSystemProvider } from './providers/gitHistoryFileSystemProvider';
import { GitCommitFolding, GitSymbolProvider } from './providers/gitProviders';
import { WorktreeStatusBar } from './providers/worktreeStatusBar';
import DirectoryStatusView from './views/directoryStatusView';
import { onDirectoryView, directoryVisitAtPoint, directoryRefresh } from './commands/directoryStatusCommands';

class MagitFolding implements vscode.FoldingRangeProvider {
  onDidChangeFoldingRanges?: vscode.Event<void> | undefined;

  provideFoldingRanges(
    document: vscode.TextDocument,
    context: vscode.FoldingContext,
    token: vscode.CancellationToken,
  ): vscode.ProviderResult<vscode.FoldingRange[]> {
    // Simply fetch the view and return the recorded foldable states
    // The main thing here is being able to search through folded stuff
    const ranges: vscode.FoldingRange[] = [];

    const view = views.get(document.uri.toString());
    if (!view) return ranges;

    const queue: View[] = [view];
    while (queue.length > 0) {
      const v = queue.pop()!;
      queue.push(...v.subViews);
      if (!v.isFoldable) continue;

      ranges.push(new vscode.FoldingRange(
        v.range.start.line,
        v.range.end.line,
      ));
    }
    return ranges;
  }
}


export const magitRepositories: Map<string, MagitRepository> = new Map<string, MagitRepository>();
export const views: Map<string, DocumentView> = new Map<string, DocumentView>();
export const processLog: MagitProcessLogEntry[] = [];

export let gitApi: API;
export let logPath: string;
export let magitConfig: { displayBufferSameColumn?: boolean, forgeEnabled?: boolean, hiddenStatusSections: Set<string>, quickSwitchEnabled?: boolean, winGitPath?: string };

function loadConfig() {
  let workspaceConfig = workspace.getConfiguration('magit');

  magitConfig = {
    displayBufferSameColumn: workspaceConfig.get('display-buffer-function') === 'same-column',
    forgeEnabled: workspaceConfig.get('forge-enabled'),
    hiddenStatusSections: readHiddenStatusSections(workspaceConfig.get('hide-status-sections')),
    quickSwitchEnabled: workspaceConfig.get('quick-switch-enabled'),
    winGitPath: workspaceConfig.get('win-git-path')
  };
  let configCodePath: string | undefined = workspaceConfig.get('code-path');
  setCodePath(configCodePath);
}

function readHiddenStatusSections(configEntry: any): Set<string> {
  if (!Array.isArray(configEntry)) return new Set();
  return new Set(configEntry);
}

export async function activate(context: ExtensionContext) {

  const gitExtension = extensions.getExtension<GitExtension>('vscode.git')!;
  if (!gitExtension.isActive) {
    await gitExtension.activate();
    // and give it some time to load some state...
    await new Promise(r => setTimeout(r, 1000));
  }

  const gitExtensionExports = gitExtension.exports;
  if (!gitExtensionExports.enabled) throw new Error('vscode.git Git extension not enabled');

  loadConfig();
  workspace.onDidChangeConfiguration(configChangedEvent => {
    if (configChangedEvent.affectsConfiguration('magit')) loadConfig();
  });

  context.subscriptions.push(gitExtensionExports.onDidChangeEnablement(enabled => {
    if (!enabled) throw new Error('vscode.git Git extension was disabled');
  }));

  gitApi = gitExtensionExports.getAPI(1);

  context.subscriptions.push(new WorktreeStatusBar());
  logPath = context.logUri.fsPath;

  context.subscriptions.push(gitApi.onDidCloseRepository(repository => {
    magitRepositories.delete(repository.rootUri.fsPath);
  }));

  registerMagitViewBuilders(magitFileSystemProvider);

  const semanticTokensProvider = new SemanticTokensProvider();
  const providerRegistrations = Disposable.from(
    workspace.registerFileSystemProvider(Constants.MagitHistoryUriScheme, new GitHistoryFileSystemProvider(), { isReadonly: true }),
    workspace.registerFileSystemProvider(Constants.MagitUriScheme, magitFileSystemProvider, { isReadonly: true }),
    languages.registerDocumentHighlightProvider(Constants.MagitDocumentSelector, new HighlightProvider()),
    languages.registerFoldingRangeProvider(Constants.MagitDocumentSelector, new MagitFolding()),
    languages.registerDocumentSemanticTokensProvider(Constants.MagitDocumentSelector, semanticTokensProvider, semanticTokensProvider.legend),
    languages.registerDocumentSymbolProvider(Constants.MagitDocumentSelector, new SymbolProvider()),
    languages.registerDocumentSymbolProvider({ pattern: '**/.git/COMMIT_EDITMSG' }, new GitSymbolProvider()),
    languages.registerFoldingRangeProvider({ pattern: '**/.git/COMMIT_EDITMSG' }, new GitCommitFolding()),
  );
  context.subscriptions.push(providerRegistrations);

  const viewDecorationProvider = new ViewDecorationProvider();
  context.subscriptions.push(
    { dispose: () => viewDecorationProvider.dispose() },
    // Re-apply when the doc content swaps (after fireChanged), when an
    // editor becomes visible (split, reopen, tab move), and when the
    // active editor changes (first-frame after open).
    workspace.onDidChangeTextDocument(e => {
      if (e.document.uri.scheme === Constants.MagitUriScheme) {
        viewDecorationProvider.applyToEditorsFor(e.document.uri);
      }
    }),
    window.onDidChangeVisibleTextEditors(() => viewDecorationProvider.applyToAllVisible()),
    window.onDidChangeActiveTextEditor(editor => {
      if (editor) viewDecorationProvider.apply(editor);
    }),
  );
  viewDecorationProvider.applyToAllVisible();

  // Drop the cached view when its editor closes so the next open rebuilds.
  context.subscriptions.push(
    workspace.onDidCloseTextDocument(doc => {
      if (doc.uri.scheme === Constants.MagitUriScheme) views.delete(doc.uri.toString());
    })
  );

  // Refresh visible magit status views when files change in their repository.
  // Watcher events for `.git/index` fire on every `git status` invocation (the
  // stat-cache refresh rewrites the file), so an unfiltered handler loops:
  // `magitStatusAndUpdate` runs git → git rewrites index → watcher fires → …
  // The `repoFingerprint` dedup breaks the loop by skipping refreshes when
  // only `.git/` files changed and HEAD/refs/state are still the same.
  {
    let changed: vscode.Uri[] = [];
    let timeout: NodeJS.Timeout | undefined;
    const lastFingerprints = new Map<string, string>();
    const update = async () => {
      const repositories = new Map<string, MagitRepository>();
      const changesByRepo = new Map<string, vscode.Uri[]>();
      for (const visibleEditor of vscode.window.visibleTextEditors) {
        const magitUri = asMagitUri(visibleEditor.document.uri);
        if (!magitUri) continue;
        const repoFsPath = repoFsPathFromMagitUri(magitUri);
        for (const uri of changed) {
          if (!FilePathUtils.isDescendant(repoFsPath, uri.fsPath)) continue;
          const repo = await MagitUtils.getCurrentMagitRepo(magitUri);
          if (!repo) continue;
          repositories.set(repo.uri.fsPath, repo);
          const list = changesByRepo.get(repo.uri.fsPath) ?? [];
          list.push(uri);
          changesByRepo.set(repo.uri.fsPath, list);
        }
      }
      changed = [];
      for (const repo of repositories.values()) {
        const repoPath = repo.uri.fsPath;
        const repoChanges = changesByRepo.get(repoPath) ?? [];
        const allInGitDir = repoChanges.every(u => isInsideGitDir(u.fsPath, repoPath));
        if (allInGitDir) {
          const fp = await repoFingerprint(repoPath);
          if (lastFingerprints.get(repoPath) === fp) continue;
        }
        await MagitUtils.magitStatusAndUpdate(repo);
        lastFingerprints.set(repoPath, await repoFingerprint(repoPath));
      }
    };
    const debounceChange = (uri: vscode.Uri) => {
      changed.push(uri);
      if (timeout) clearTimeout(timeout);
      timeout = setTimeout(update, 700);
    };
    const fsWatcher = vscode.workspace.createFileSystemWatcher('**/*');
    fsWatcher.onDidChange(debounceChange);
    fsWatcher.onDidCreate(debounceChange);
    fsWatcher.onDidDelete(debounceChange);
    context.subscriptions.push(fsWatcher);
  }

  // Re-render visible status views when editor tabs open or close, so the
  // live-scanned sections (Editing, Terminals) appear and disappear together
  // with their buffers. This rebuilds from the cached repository — no git is
  // run — and the `repoFingerprint` dedup on the fs watcher wouldn't fire for a
  // COMMIT_EDITMSG/git-rebase-todo buffer opening anyway.
  {
    let timeout: NodeJS.Timeout | undefined;
    const rerender = () => {
      for (const editor of window.visibleTextEditors) {
        const magitUri = asMagitUri(editor.document.uri);
        if (!magitUri) continue;
        const view = views.get(editor.document.uri.toString());
        if (view instanceof DirectoryStatusView) {
          view.update();
          continue;
        }
        if (!(view instanceof MagitStatusView)) continue;
        const repo = magitRepositories.get(repoFsPathFromMagitUri(magitUri));
        if (repo) view.update(repo);
      }
    };
    context.subscriptions.push(
      window.tabGroups.onDidChangeTabs(e => {
        if (e.opened.length === 0 && e.closed.length === 0) return;
        if (timeout) clearTimeout(timeout);
        timeout = setTimeout(rerender, 150);
      })
    );
  }

  context.subscriptions.push(
    commands.registerCommand('magit.status', magitStatus),
    commands.registerTextEditorCommand('magit.parent-directory-status', magitParentDirectoryStatus),
    commands.registerCommand('magit.find-file', findFile),
    commands.registerTextEditorCommand('magit.help', CommandPrimer.primeRepo(magitHelp, false)),
    commands.registerTextEditorCommand('magit.dispatch', CommandPrimer.primeRepo(magitDispatch, false)),

    commands.registerTextEditorCommand('magit.commit', CommandPrimer.primeRepo(magitCommit)),
    commands.registerTextEditorCommand('magit.refresh', onDirectoryView(directoryRefresh, CommandPrimer.primeRepo(magitRefresh))),
    commands.registerTextEditorCommand('magit.pulling', CommandPrimer.primeRepo(pulling)),
    commands.registerTextEditorCommand('magit.pushing', CommandPrimer.primeRepo(pushing)),
    commands.registerTextEditorCommand('magit.stashing', CommandPrimer.primeRepo(stashing)),
    commands.registerTextEditorCommand('magit.fetching', CommandPrimer.primeRepo(fetching)),
    commands.registerTextEditorCommand('magit.branching', CommandPrimer.primeRepo(branching)),
    commands.registerTextEditorCommand('magit.merging', CommandPrimer.primeRepo(merging)),
    commands.registerTextEditorCommand('magit.rebasing', CommandPrimer.primeRepo(rebasing)),
    commands.registerTextEditorCommand('magit.resetting', CommandPrimer.primeRepo(resetting)),
    commands.registerTextEditorCommand('magit.reset-mixed', CommandPrimer.primeRepo(resetMixed)),
    commands.registerTextEditorCommand('magit.reset-hard', CommandPrimer.primeRepo(resetHard)),
    commands.registerTextEditorCommand('magit.remoting', CommandPrimer.primeRepo(remoting)),
    commands.registerTextEditorCommand('magit.logging', CommandPrimer.primeRepo(logging, false)),
    commands.registerTextEditorCommand('magit.show-refs', CommandPrimer.primeRepo(showRefs, false)),
    commands.registerTextEditorCommand('magit.diffing', CommandPrimer.primeRepo(diffing, false)),
    commands.registerTextEditorCommand('magit.tagging', CommandPrimer.primeRepo(tagging)),
    commands.registerTextEditorCommand('magit.cherry-picking', CommandPrimer.primeRepo(cherryPicking)),
    commands.registerTextEditorCommand('magit.reverting', CommandPrimer.primeRepo(reverting)),
    commands.registerTextEditorCommand('magit.ignoring', CommandPrimer.primeRepo(ignoring)),
    commands.registerTextEditorCommand('magit.running', CommandPrimer.primeRepo(running)),
    commands.registerTextEditorCommand('magit.open-terminal', CommandPrimer.primeRepo(openTerminal, false)),
    commands.registerTextEditorCommand('magit.terminal', CommandPrimer.primeRepo(terminal)),
    commands.registerTextEditorCommand('magit.worktree', CommandPrimer.primeRepo(worktree)),
    commands.registerTextEditorCommand('magit.submodules', CommandPrimer.primeRepo(submodules)),
    commands.registerTextEditorCommand('magit.process-log', CommandPrimer.primeRepo(processView, false)),
    commands.registerTextEditorCommand('magit.stage-all', CommandPrimer.primeRepo(magitStageAll)),
    commands.registerTextEditorCommand('magit.unstage-all', CommandPrimer.primeRepo(magitUnstageAll)),
    commands.registerTextEditorCommand('magit.visit-file-at-rev', CommandPrimer.primeRepo(magitOpenFileAtRevision)),

    commands.registerTextEditorCommand('magit.visit-at-point', onDirectoryView(directoryVisitAtPoint(true), CommandPrimer.primeRepoAndView(magitVisitAtPoint, false))),
    commands.registerTextEditorCommand('magit.visit-at-point-in-ref', onDirectoryView(directoryVisitAtPoint(false), CommandPrimer.primeRepoAndView(magitVisitAtPointInref, false))),
    commands.registerTextEditorCommand('magit.apply-at-point', CommandPrimer.primeRepoAndView(magitApplyEntityAtPoint)),
    commands.registerTextEditorCommand('magit.discard-at-point', CommandPrimer.primeRepoAndView(magitDiscardAtPoint)),
    commands.registerTextEditorCommand('magit.reverse-at-point', CommandPrimer.primeRepoAndView(reverseAtPoint)),
    commands.registerTextEditorCommand('magit.stage', CommandPrimer.primeRepoAndView(magitStage)),
    commands.registerTextEditorCommand('magit.unstage', CommandPrimer.primeRepoAndView(magitUnstage)),

    commands.registerTextEditorCommand('magit.file-popup', CommandPrimer.primeFileCommand(filePopup, false)),
    commands.registerTextEditorCommand('magit.blame-file', CommandPrimer.primeFileCommand(blameFile, false)),
    commands.registerTextEditorCommand('magit.diff-file', CommandPrimer.primeFileCommand(diffFile, false)),
    commands.registerTextEditorCommand('magit.log-file', CommandPrimer.primeFileCommand(logFile, false)),
    commands.registerTextEditorCommand('magit.stage-file', CommandPrimer.primeFileCommand(stageFile)),
    commands.registerTextEditorCommand('magit.unstage-file', CommandPrimer.primeFileCommand(unstageFile)),

    commands.registerTextEditorCommand('magit.copy-section-value', CommandPrimer.primeRepoAndView(copySectionValueCommand)),
    commands.registerTextEditorCommand('magit.copy-buffer-revision', CommandPrimer.primeRepoAndView(copyBufferRevisionCommands))
  );

  context.subscriptions.push(commands.registerTextEditorCommand('magit.toggle-fold', () => {
    return commands.executeCommand('editor.toggleFold');
  }));

  context.subscriptions.push(commands.registerTextEditorCommand('magit.quit', quitMagitView));

  context.subscriptions.push(commands.registerTextEditorCommand('magit.move-next-entity', CommandPrimer.primeRepoAndView(moveToNextEntity, false)));
  context.subscriptions.push(commands.registerTextEditorCommand('magit.move-previous-entity', CommandPrimer.primeRepoAndView(moveToPreviousEntity, false)));
  context.subscriptions.push(commands.registerTextEditorCommand('magit.toggle-all-folds-in-change-section-at-point', CommandPrimer.primeRepoAndView(toggleAllFoldsInChangeSection, true)));

  context.subscriptions.push(commands.registerTextEditorCommand('magit.save-and-close-editor', saveClose));
  context.subscriptions.push(commands.registerTextEditorCommand('magit.clear-and-abort-editor', clearSaveClose));
}

export function deactivate() {

  if (forgeRefreshInterval) {
    clearInterval(forgeRefreshInterval);
  }
}
