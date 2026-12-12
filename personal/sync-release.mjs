import { checksManifest } from './build-deps.mjs';
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const keep = new Set(['.github', 'personal']);
const git = (cwd, args, input) => execFileSync('git', args, { cwd, input, encoding: 'utf8' }).trimEnd();

// Reuse Git trees, including deletions, executable bits, symlinks and submodule pins.
// Never stage a working directory or run code from the incoming release here.
export function sourceTree(cwd, base, upstream) {
  function entries(ref, preserved) {
    return git(cwd, ['ls-tree', '-z', ref]).split('\0').filter((entry) => {
      const name = entry.slice(entry.indexOf('\t') + 1);
      return entry && keep.has(name) === preserved;
    });
  }
  const local = entries(base, true);
  if (local.length !== keep.size || local.some((entry) => !entry.startsWith('040000 tree '))) {
    throw new Error('Missing personal or .github directory');
  }
  const tree = [...local, ...entries(upstream, false)];
  return git(cwd, ['mktree', '-z', '--missing'], tree.join('\0') + '\0');
}

// Replace just the generated file without checking out incoming code or touching the index.
function withChecks(cwd, tree, upstream, version) {
  const text = git(cwd, ['show', `${upstream}:.github/workflows/pull-request.yml`]);
  const blob = git(cwd, ['hash-object', '-w', '--stdin'], checksManifest(text, version));
  function replace(ref, name, entry) {
    const items = git(cwd, ['ls-tree', '-z', ref]).split('\0').filter(item => item && !item.endsWith('\t' + name));
    return git(cwd, ['mktree', '-z', '--missing'], [...items, `${entry}\t${name}`, ''].join('\0'));
  }
  const personal = replace(`${tree}:personal`, 'check-deps.json', `100644 blob ${blob}`);
  return replace(tree, 'personal', `040000 tree ${personal}`);
}

export function syncRelease(cwd, tag, upstream) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag) || !/^[a-f0-9]{40}$/.test(upstream)) {
    throw new Error('Invalid stable release or commit');
  }
  const base = git(cwd, ['rev-parse', 'HEAD']);
  const version = JSON.parse(git(cwd, ['show', `${upstream}:apps/readest-app/package.json`])).version;
  if ('v' + version !== tag) throw new Error('Release tag and package version differ');
  const source = sourceTree(cwd, base, upstream);
  const current = git(cwd, ['rev-parse', 'HEAD^{tree}']);
  const tree = withChecks(cwd, source, upstream, version);
  if (tree === current) return base;
  if (source === current) {
    return git(cwd, ['commit-tree', tree, '-p', base, '-m', `Refresh PR dependencies for ${tag}`]);
  }

  const previous = git(cwd, ['merge-base', base, upstream]);
  if (previous === upstream) throw new Error('Refusing to roll back or replace local source changes');
  if (sourceTree(cwd, base, previous) !== git(cwd, ['rev-parse', 'HEAD^{tree}'])) {
    throw new Error('Local changes outside .github/ and personal/; review before syncing');
  }
  return git(cwd, ['commit-tree', tree, '-p', base, '-p', upstream, '-m', `Sync official Readest ${tag}`]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const cwd = process.cwd();
  const tag = process.env.UPSTREAM_TAG;
  if (!/^v\d+\.\d+\.\d+$/.test(tag ?? '')) throw new Error('Invalid release tag');
  const base = git(cwd, ['rev-parse', 'HEAD']);
  if (base !== process.env.GITHUB_SHA || process.env.GITHUB_REF !== 'refs/heads/main') {
    throw new Error('Expected the triggering main commit');
  }
  git(cwd, ['fetch', '--no-tags', '--no-recurse-submodules',
    'https://github.com/readest/readest.git', 'refs/tags/' + tag]);
  const upstream = git(cwd, ['rev-parse', 'FETCH_HEAD^{commit}']);
  if (process.env.EXPECTED_UPSTREAM_SHA && process.env.EXPECTED_UPSTREAM_SHA !== upstream) {
    throw new Error('Official source changed since the original build; refusing to mix artifacts');
  }
  const next = syncRelease(cwd, tag, upstream);
  if (git(cwd, ['ls-remote', 'origin', 'refs/heads/main']).split('\t')[0] !== base) {
    throw new Error('main changed while checking the release; start a new run');
  }
  if (next !== base) git(cwd, ['push', 'origin', `${next}:refs/heads/main`]);
  console.log(`${tag} (${upstream}): ${next === base ? 'already in sync' : 'synced to ' + next}`);
  appendFileSync(process.env.GITHUB_OUTPUT, `upstream_sha=${upstream}\n`);
}
