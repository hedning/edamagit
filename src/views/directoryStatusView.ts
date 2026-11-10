import * as path from 'path';
import { Uri } from 'vscode';
import { MagitUriScheme, MagitLanguageId, SemanticTokenTypes } from '../common/constants';
import { DirectoryStatusAuthority, MagitUri, repoUriFromMagitUri } from '../common/magitUri';
import { magitConfig } from '../extension';
import { ChildRepo, listChildRepos } from '../utils/directoryRepos';
import { DocumentView } from './general/documentView';
import { LineBreakView } from './general/lineBreakView';
import { Section, SectionHeaderView } from './general/sectionHeader';
import { UnclickableTextView } from './general/textView';
import { SemanticTextView, Token } from './general/semanticTextView';
import GitTextUtils from '../utils/gitTextUtils';
import { View } from './general/view';
import { TerminalsSectionView, terminalsUnderDirectory } from './terminals/terminalsSectionView';

/**
 * Status-like view for a directory that isn't inside a git repository: lists
 * the editor terminals anywhere below it and the immediate subdirectories
 * that are git repositories.
 */
export default class DirectoryStatusView extends DocumentView {

  constructor(uri: MagitUri, public readonly directory: Uri) {
    super(uri);
  }

  provideContent(repos: ChildRepo[]) {
    this.subViews = [
      new UnclickableTextView(`Directory: ${this.directory.fsPath}`),
      new LineBreakView(),
    ];

    if (repos.length > 0) {
      this.addSubview(new RepositoriesSectionView(repos));
      this.addSubview(new LineBreakView());
    }

    if (!magitConfig.hiddenStatusSections.has('terminals')) {
      const terminals = terminalsUnderDirectory(this.directory);
      if (terminals.length > 0) {
        this.addSubview(new TerminalsSectionView(terminals, this.directory));
        this.addSubview(new LineBreakView());
      }
    }
  }

  // Ignores the repository argument: the content comes from the filesystem
  // and open terminals, not from git.
  public async update(): Promise<void> {
    this.provideContent(await listChildRepos(this.directory));
    await this.triggerUpdate();
  }
}

export class RepositoriesSectionView extends View {
  isFoldable = true;

  get id() { return Section.Repositories.toString(); }

  constructor(repos: ChildRepo[]) {
    super();
    const nameWidth = Math.max(0, ...repos.map(r => r.name.length));
    const branchWidth = Math.max(0, ...repos.map(r => branchLabel(r).length));
    this.subViews = [
      new SectionHeaderView(Section.Repositories, repos.length),
      ...repos.map(r => new RepositoryItemView(r, nameWidth, branchWidth)),
    ];
  }
}

export class RepositoryItemView extends SemanticTextView {
  constructor(public repo: ChildRepo, nameWidth: number, branchWidth: number) {
    super();
    const label = branchLabel(repo);
    const padding = ' '.repeat(branchWidth - label.length);
    const commit = repo.commit ? `  ${GitTextUtils.shortHash(repo.commit.hash)} ${GitTextUtils.shortCommitMessage(repo.commit.subject)}` : '';
    this.content = label ? [
      `  ${repo.name.padEnd(nameWidth)}  `,
      repo.branch ? new Token(label, SemanticTokenTypes.RefName) : label,
      commit ? padding + commit : '',
    ] : [`  ${repo.name}`];
  }
}

function branchLabel(repo: ChildRepo): string {
  return repo.branch ?? (repo.commit ? '(detached)' : '');
}

export const DirectoryStatus = {
  authority: DirectoryStatusAuthority,
  buildUri: (directory: Uri): MagitUri => Uri.from({
    scheme: MagitUriScheme,
    authority: DirectoryStatusAuthority,
    path: `${directory.path}/${DirectoryStatusAuthority}.${MagitLanguageId}`,
    query: JSON.stringify({ title: `: ${path.basename(directory.fsPath) || directory.fsPath}` }),
  }) as MagitUri,
  build: async (uri: MagitUri): Promise<DocumentView | undefined> => {
    const view = new DirectoryStatusView(uri, repoUriFromMagitUri(uri));
    view.provideContent(await listChildRepos(view.directory));
    return view;
  },
};
