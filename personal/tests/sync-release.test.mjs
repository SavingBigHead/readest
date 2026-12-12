import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checksManifest } from '../build-deps.mjs';
import { syncRelease } from '../sync-release.mjs';

test('sync takes the exact official tree except for both private directories and protects local edits', (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'readest-sync-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  function write(file, text) {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
    writeFileSync(path.join(cwd, file), text);
  }
  function commit(message) {
    git('add', '-A');
    git('commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  }
  git('init', '-q', '-b', 'official');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  const pkg = 'apps/readest-app/package.json';
  const pr = '  rust_lint:\n      - run: |\n          sudo apt-get install -y pkg-config libgtk-3-dev libwebkit2gtk-4.1-dev libasound2-dev\n';
  const checks = pr + pr.replace('rust_lint', 'build_tauri_app').trimEnd() + ' xvfb\n';
  write('.github/workflows/pull-request.yml', checks);
  write(pkg, '{"version":"1.0.0"}');
  write('.github/workflows/release.yml', 'official');
  write('removed.txt', 'old');
  const first = commit('first release');
  git('switch', '-qc', 'main');
  write('personal/patch', 'local');
  write('personal/check-deps.json', checksManifest(checks, '1.0.0'));
  write('.github/workflows/release.yml', 'local');
  const base = commit('maintain fork');
  git('switch', '-q', 'official');
  write(pkg, '{"version":"1.1.0"}');
  write('.github/workflows/nightly.yml', 'new upstream workflow');
  write('personal/new', 'upstream');
  write('.github/workflows/pull-request.yml', checks.replace('xvfb', 'xvfb libnew-dev'));
  write('new dir/added.txt', 'new');
  git('rm', '-q', 'removed.txt');
  const next = commit('second release');
  git('switch', '-q', 'main');
  assert.equal(syncRelease(cwd, 'v1.0.0', first), base);
  assert.throws(() => syncRelease(cwd, 'v1.2.0', next), /version differ/);
  const merged = syncRelease(cwd, 'v1.1.0', next);
  assert.equal(git('rev-parse', `${merged}^1`), base);
  assert.equal(git('rev-parse', `${merged}^2`), next);
  git('diff', '--exit-code', base, merged, '--', '.github', 'personal', ':(exclude)personal/check-deps.json');
  const deps = JSON.parse(git('show', `${merged}:personal/check-deps.json`));
  assert.equal(deps.version, '1.1.0');
  assert.ok(deps.build_tauri_app.includes('libnew-dev'));
  assert.ok(!deps.rust_lint.includes('libnew-dev'));
  git('diff', '--exit-code', next, merged, '--', '.', ':(exclude).github', ':(exclude)personal');
  assert.equal(git('status', '--porcelain'), '');
  write('local.txt', 'keep');
  commit('local app change');
  assert.throws(() => syncRelease(cwd, 'v1.1.0', next), /Local changes/);
  git('switch', '-q', '--detach', merged);
  assert.equal(syncRelease(cwd, 'v1.1.0', next), merged);
  assert.throws(() => syncRelease(cwd, 'v1.0.0', first), /roll back/);
});
