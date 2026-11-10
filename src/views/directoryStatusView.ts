import * as path from 'path';
import { Uri } from 'vscode';
import { MagitUriScheme, MagitLanguageId } from '../common/constants';
import { DirectoryStatusAuthority, MagitUri, repoUriFromMagitUri } from '../common/magitUri';
import { magitConfig } from '../extension';
import { ChildRepo, listChildRepos } from '../utils/directoryRepos';
import { DocumentView } from './general/documentView';
import { LineBreakView } from './general/lineBreakView';
import { Section, SectionHeaderView } from './general/sectionHeader';
import { TextView, UnclickableTextView } from './general/textView';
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
    this.subViews = [
      new SectionHeaderView(Section.Repositories, repos.length),
      ...repos.map(r => new RepositoryItemView(r, nameWidth)),
    ];
  }
}

export class RepositoryItemView extends TextView {
  constructor(public repo: ChildRepo, nameWidth: number) {
    super(`  ${repo.name.padEnd(nameWidth)}  ${repo.head ?? ''}`.trimEnd());
  }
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
