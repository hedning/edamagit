import formatDistanceToNowStrict from 'date-fns/formatDistanceToNowStrict';
import { Uri } from 'vscode';
import { buildMagitUri, MagitUri } from '../common/magitUri';
import { MagitLog } from '../models/magitLog';
import { MagitLogEntry } from '../models/magitLogCommit';
import { MagitRepository } from '../models/magitRepository';
import GitTextUtils from '../utils/gitTextUtils';
import { CommitItemView } from './commits/commitSectionView';
import { DocumentView, RebuildableViewKind } from './general/documentView';
import { TextView } from './general/textView';
import { Token } from './general/semanticTextView';
import { SemanticTokenTypes } from '../common/constants';
import { gitRunInUri, LogLevel } from '../utils/gitRawRunner';
import { Ref } from '../typings/git';
import ViewUtils from '../utils/viewUtils';
import MagitUtils from '../utils/magitUtils';
import { ErrorMessageView } from './errorMessageView';
import assert = require('assert');

/** Box drawing chars
    0 	1 	2 	3 	4 	5 	6 	7 	8 	9 	A 	B 	C 	D 	E 	F
U+250x 	─ 	━ 	│ 	┃ 	┄ 	┅ 	┆ 	┇ 	┈ 	┉ 	┊ 	┋ 	┌ 	┍ 	┎ 	┏
U+251x 	┐ 	┑ 	┒ 	┓ 	└ 	┕ 	┖ 	┗ 	┘ 	┙ 	┚ 	┛ 	├ 	┝ 	┞ 	┟
U+252x 	┠ 	┡ 	┢ 	┣ 	┤ 	┥ 	┦ 	┧ 	┨ 	┩ 	┪ 	┫ 	┬ 	┭ 	┮ 	┯
U+253x 	┰ 	┱ 	┲ 	┳ 	┴ 	┵ 	┶ 	┷ 	┸ 	┹ 	┺ 	┻ 	┼ 	┽ 	┾ 	┿
U+254x 	╀ 	╁ 	╂ 	╃ 	╄ 	╅ 	╆ 	╇ 	╈ 	╉ 	╊ 	╋ 	╌ 	╍ 	╎ 	╏
U+255x 	═ 	║ 	╒ 	╓ 	╔ 	╕ 	╖ 	╗ 	╘ 	╙ 	╚ 	╛ 	╜ 	╝ 	╞ 	╟
U+256x 	╠ 	╡ 	╢ 	╣ 	╤ 	╥ 	╦ 	╧ 	╨ 	╩ 	╪ 	╫ 	╬ 	╭ 	╮ 	╯
U+257x 	╰ 	╱ 	╲ 	╳ 	╴ 	╵ 	╶ 	╷ 	╸ 	╹ 	╺ 	╻ 	╼ 	╽ 	╾ 	╿
*/

const ascii = {
  /**
   * defaults to ╰
   */
  l: '\\',

  /**
   * defaults to ╯
   */
  r: '/',
  up: '|',
  star: '*',
  pipe: '|',
  _: '_',
} as const;

function prettifyGraph(prev: string, current: string, next: string): string {
  // Consider using a string replace here
  let out: string = '';
  for (let i = 0; i < current.length; i++) {
    const c = current[i];
    const l = i - 1;
    const r = i + 1;
    switch (c) {
      case '*': {
        if (
          (prev[i] === ascii.pipe || prev[i] === ascii.star) &&
          (next[i] === ascii.pipe || next[i] === ascii.star)
        ) { out += '┿'; break; }
        if (
          prev[r] === ascii.r &&
          (next[i] === ascii.pipe || next[i] === ascii.star)
        ) { out += '┿'; break; }
        if (
          prev[r] === ascii.r &&
          next[i] !== ascii.pipe &&
          next[i] !== ascii.star
        ) { out += '┷'; break; }
        if (
          prev[i] === ascii.pipe || prev[i] === ascii.star
        ) { out += '┷'; break; }
        if (
          next[i] === ascii.pipe || next[i] === ascii.star
        ) { out += '┯'; break; }

        out += '━'; break;
      }
      case '|': {
        if ( // check if the / goes through us or not
          current[r] === ascii.r &&
          current[l] !== ascii._ &&
          next[l] !== ascii.r
        ) { out += '├'; break; }
        if (
          next[r] === ascii.l &&
          next[i] === ' '
        ) { out += '╰'; break; }
        if (
          next[l] === ascii.r &&
          next[i] === ' '
        ) { out += '╯'; break; }

        out += '│'; break;
      }
      case ascii.r: {
        if (
          prev[r] === ascii.r &&
          next[i] === ascii.pipe &&
          current[r] === ' '
        ) { out += '│'; break; }

        out += '╯'; break;
      }
      case ascii.l: {
        if (
          prev[l] === ascii.star &&
          prev[i] === ' ' &&
          next[r] === ascii.star
        ) { out += '│'; break; }

        if ( // in-out
          next[i] === ascii.r
        ) { out += '│'; break; }

        out += '╰'; break;
      }
      case ' ': {
        if (
          prev[i] === ascii.l &&
          current[r] === ascii.star &&
          next[i] === ascii.r
        ) { out += '├'; break; }
        if (
          next[i] === ascii.l &&
          current[l] === ascii.star
        ) { out += '╮'; break; }
        if (
          prev[i] === ascii.l &&
          current[r] === ascii.star
        ) { out += '╰'; break; }
        if (
          (current[i + 2] === ascii.r || current[i + 2] === ascii._) &&
          next[i] === ascii.r
        ) { out += '╭'; break; }

        if (
          current[l] === ascii.pipe &&
          next[i] === ascii.l &&
          next[l] === ' '
        ) { out += '╮'; break; }
        if (
          current[l] === ascii.l &&
          next[i] === ascii.pipe
          // next[l] === ' '
        ) { out += '╮'; break; }
        if (
          current[l] === ascii.l &&
          next[i] === ascii.l &&
          next[l] === ' '
        ) { out += '╮'; break; }

        if (
          current[r] === ascii.pipe &&
          next[i] === ascii.r &&
          next[r] === ' '
        ) { out += '╭'; break; }
        if (
          current[r] === ascii.r &&
          next[i] === ascii.r &&
          next[r] === ' '
        ) { out += '╭'; break; }
        if (
          current[r] === ascii.r &&
          next[i] === ascii.pipe &&
          next[r] === ' '
        ) { out += '╭'; break; }

        if (
          current[r] === ascii.star &&
          next[i] === ascii.r &&
          next[l] === ascii.pipe
        ) { out += '╭'; break; }
        if (
          current[r] === ascii.r &&
          next[i] === ascii.star
        ) { out += '╭'; break; }

        out += ' '; break;
      }
      case ascii._: { out += '─'; break; }
      default: { out += c; }
    }
  }
  return out;
}

enum ParseState {
  Graph,
  Commit,
  CommitGraph,
  Hash,
  MaybeRefs,
  Refs,
  Author,
  Time,
  Message,
}

const graphChars = [ascii.l, ascii.pipe, ascii.star, ascii.r, ascii._, ' '];

function parseLine(line: string | undefined): { graph: string } | { graph: string, refs: string, author: string, time: string, hash: string, message: string } {
  if (line === undefined) return { graph: '' };

  let state = ParseState.Graph;
  let graph = '';
  let refs = '';
  let author = '';
  let time = '';
  let hash = '';
  let message = '';

  let i = 0;
  while (i < line.length) {
    const char = line[i];

    switch (state) {
      case ParseState.Graph: {
        if (graphChars.includes(char)) {
          graph += char;
        } else {
          state = ParseState.Hash;
          continue;
        }
        break;
      }
      case ParseState.Hash: {
        state = ParseState.MaybeRefs;
        let stop = line.indexOf('\x1f', i);
        hash = line.slice(i, stop);
        i = stop;
        break;
      }
      case ParseState.MaybeRefs: {
        if (char !== '\x1f') state = ParseState.Refs;
        else state = ParseState.Author;
        break;
      }
      case ParseState.Refs: {
        if (char === '\x1f') state = ParseState.Author;
        refs += char;
        break;
      }
      case ParseState.Author: {
        if (char === '\x1f') state = ParseState.Time;
        else author += char;
        break;
      }
      case ParseState.Time: {
        if (char === '\x1f') state = ParseState.Message;
        else if (char !== ' ') time += char;
        break;
      }
      case ParseState.Message: {
        message = line.slice(i);
        i = line.length;
        break;
      }
    }

    i += 1;
  }

  if (hash) {
    return {
      graph,
      refs,
      author,
      time,
      hash,
      message,
    };
  } else {
    return { graph };
  }
}

function parseLog(stdout: string): MagitLogEntry[] {
  const lines = stdout.match(/[^\r\n]+/g);
  if (!lines) return [];

  if (lines.length < 2) return [];

  let prev = { graph: '' };
  let i = 0;
  let current = parseLine(lines[i]);
  i += 1;
  let next = parseLine(lines[i]) ?? { graph: '' };
  const commits: MagitLogEntry[] = [];
  while (i <= lines.length) {
    const graph = prettifyGraph(prev.graph, current.graph, next.graph);

    if ('refs' in current) {
      const time = new Date(Number(current.time) * 1000);
      assert(!isNaN(Number(time))); // Make sure we're getting a valid date
      commits.push({
        graph: graph ? [graph] : undefined,
        refs: (current.refs ?? '').split(', ').filter((m: string) => m),
        author: current.author,
        time: time, // convert seconds to milliseconds
        commit: {
          hash: current.hash,
          message: current.message,
          parents: [],
          authorEmail: undefined
        }
      });
    } else {
      commits[commits.length - 1]?.graph?.push(graph);
    }

    i += 1;
    prev = current;
    current = next;
    next = parseLine(lines[i]);
  }

  return commits;
}
export default class LogView extends DocumentView {

  needsUpdate = true
  isFoldable = true;
  args: string[];
  revs: string[];
  paths: string[];
  // First-line summary surfaced by the symbol provider so sticky scroll keeps
  // "Commits in <rev>" pinned while scrolling through the commit list.
  public headerText: string = '';

  constructor(uri: MagitUri) {
    super(uri);
    const q = uri.query ? JSON.parse(uri.query) as { revs?: string; args?: string; paths?: string } : {};
    this.revs = (q.revs ?? '').replace(/∕/g, '/').split(' ').filter(r => r.length > 0);
    this.args = (q.args ?? '').split(' ').filter(a => a.length > 0);
    this.paths = (q.paths ?? '').split(' ').filter(p => p.length > 0);
  }

  public async update(state: MagitRepository) {
    const revName = this.revs.join(' ');
    this.headerText = `Commits in ${revName}`;

    let output;
    try {
      output = await gitRunInUri(state.uri, this.args.concat(this.revs, ['--'], this.paths), {}, LogLevel.Error);
    } catch (error: any) {
      // Revs live in the URI, so a refresh after e.g. deleting the logged
      // branch makes `git log` fail. Render the error instead of throwing so
      // the document (and FS-provider rebuilds) stay alive.
      this.subViews = [
        new TextView(this.headerText),
        new ErrorMessageView(error.stderr ?? error.message ?? String(error)),
      ];
      this.triggerUpdate();
      return;
    }

    const refs = state.remotes.reduce((prev, remote) => remote.branches.concat(prev), state.branches.concat(state.tags));

    const defaultBranches: { [remoteName: string]: string } = {};
    for (const remote of state.remotes) {
      if (remote.defaultBranch) defaultBranches[remote.name] = remote.defaultBranch;
    }

    const logEntries = parseLog(output.stdout);

    const refMap: { [commit: string]: Ref[] } = {};

    for (const ref of refs) {
      if (!ref.commit) continue;
      if (!refMap[ref.commit]) refMap[ref.commit] = [];
      refMap[ref.commit].push(ref);
    }

    this.subViews = [
      new TextView(this.headerText),
      ...logEntries.map(entry => new CommitLongFormItemView(entry, refMap[entry.commit.hash], state.HEAD?.name, defaultBranches)),
    ];

    this.triggerUpdate();
  }

}

export const Log: RebuildableViewKind<[string[], string[], string[]]> = {
  authority: 'log',
  // U+2215 substitution on revs so `getUriBasenameLabel` doesn't chop the
  // `log: ` prefix off rev specs like `origin/main..HEAD`. Mirrors the
  // commit-detail trick. Reversed in `build`.
  buildUri: (repo, revs, args, paths) => {
    const revsLabel = revs.join(' ').replace(/\//g, '∕');
    return buildMagitUri(repo, 'log', {
      authority: Log.authority,
      title: revsLabel,
      query: {
        revs: revsLabel,
        args: args.join(' '),
        paths: paths.join(' '),
      },
    });
  },
  build: async (uri) => {
    const repo = await MagitUtils.ensureRepoForMagitUri(uri);
    if (!repo) return undefined;
    const view = new LogView(uri);
    await view.update(repo);
    return view;
  },
};

export class CommitLongFormItemView extends CommitItemView {

  constructor(public logEntry: MagitLogEntry, refs?: Ref[], headName?: string, defaultBranches?: { [remoteName: string]: string }) {
    super(logEntry.commit, undefined, undefined); // Don't pass refs, we're not using the content anyways
    this.content = [];

    const timeDistance = formatDistanceToNowStrict(logEntry.time);
    const hash = `${GitTextUtils.shortHash(logEntry.commit.hash)} `;
    const graph = logEntry.graph?.[0] ?? '';


    const msg = GitTextUtils.shortCommitMessage(logEntry.commit.message);

    const availableMsgWidth = 120 - this.content.reduce((prev, v) => prev + v.length, 0);
    let maxAuthorWidth = 17;
    // fixme: add setting toggle
    const shortenToInitials = true;
    if (shortenToInitials) {
      const initials = logEntry.author.split(/\s/).map(s => s.substring(0, 1)).join('');
      logEntry.author = initials;
      maxAuthorWidth = 4;
    }
    const truncatedAuthor = truncateText(logEntry.author, maxAuthorWidth, maxAuthorWidth + 1);
    const truncatedTime = truncateText(timeDistance, 9, 9 + 1);
    const preamble = `${hash}${truncatedAuthor}${truncatedTime}`;
    this.content.push(`${preamble}${graph}`);
    if (logEntry.refs.length) {
      this.content.push(...ViewUtils.generateRefTokensLine(logEntry.commit.hash, refs, headName, defaultBranches));
    }

    const truncatedMsg = msg;
    // const truncatedMsg = truncateText(msg, availableMsgWidth, availableMsgWidth + 1);
    this.content.push(truncatedMsg);

    // Add the rest of the graph for this commit
    if (logEntry.graph) {
      for (let i = 1; i < logEntry.graph.length; i++) {
        const g = logEntry.graph[i];
        const emptyHashSpace = ' '.repeat(preamble.length);
        this.content.push(`\n${emptyHashSpace}${g}`);
      }
    }
  }
}

function truncateText(txt: string, limit: number, padEnd?: number) {
  let ret = (txt.length >= limit) ? txt.substr(0, limit - 1) + '…' : txt;
  if (padEnd) {
    ret = ret.padEnd(padEnd);
  }
  return ret;
}
