import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkInputs, checkSource, planBuild, validatePublishRun } from '../verify-publish-run.mjs';

const repository = 'SavingBigHead/readest';
const run = {
  status: 'completed', event: 'push', head_branch: 'main',
  path: '.github/workflows/personal-release.yml', head_sha: 'a'.repeat(40),
  repository: { full_name: repository }, head_repository: { full_name: repository },
};
const jobs = ['cadence', 'check', 'prepare', 'verify',
  'build (windows, windows-latest, x86_64-pc-windows-msvc)',
  'build (linux, ubuntu-22.04, x86_64-unknown-linux-gnu)',
  'build (android, ubuntu-latest, aarch64-linux-android)',
].map((name) => ({ name, conclusion: 'success' }));

test('only completed personal runs with all checks and all three builds can be reused', () => {
  assert.equal(validatePublishRun(run, jobs, repository), run.head_sha);
  for (const name of jobs.map((job) => job.name)) {
    assert.throws(() => validatePublishRun(run, jobs.filter((job) => job.name !== name), repository));
    assert.throws(() => validatePublishRun(run, jobs.map((job) => job.name === name ? { ...job, conclusion: 'failure' } : job), repository));
  }
});

test('untrusted repositories, branches, workflows and events cannot provide release artifacts', () => {
  for (const change of [
    { status: 'in_progress' }, { event: 'pull_request' }, { head_branch: 'feature' },
    { path: '.github/workflows/other.yml' }, { head_sha: 'invalid\nsha' },
    { repository: { full_name: 'other/readest' } },
    { head_repository: { full_name: 'other/readest' } },
  ]) {
    assert.throws(() => validatePublishRun({ ...run, ...change }, jobs, repository));
  }
  assert.throws(() => validatePublishRun(run, [...jobs, jobs[4]], repository));
});

const fail = (...names) => jobs.map(job => names.some(p => job.name.startsWith(`build (${p},`))
  ? { ...job, conclusion: 'failure' } : job);

test('one failed platform or several can be rebuilt without scheduling successful platforms', () => {
  for (const platform of ['windows', 'linux', 'android']) {
    const plan = planBuild(run, fail(platform), repository, platform);
    assert.deepEqual(plan.include.map(c => c.platform), [platform]);
    assert.equal(plan.reuse.length, 2);
    assert.ok(!plan.reuse.includes(platform));
  }
  const partial = fail('android', 'windows');
  assert.throws(() => planBuild(run, partial, repository, 'windows'));
  const plan = planBuild(run, partial, repository, 'failed');
  assert.deepEqual(plan.reuse, ['linux']);
  assert.deepEqual(plan.include.map(c => c.platform), ['windows', 'android']);
  assert.throws(() => planBuild(run, jobs, repository, 'failed'));
  assert.throws(() => planBuild(run, fail('linux'), repository, 'android'));
  assert.throws(() => planBuild(run, fail('linux').slice(1), repository, 'linux'));
});

test('completed recovery runs can retry publication but a failed reuse cannot publish', () => {
  const recovered = jobs.map(job => job.name.startsWith('build (linux,') ? { ...job, name: 'reuse (linux)' } : job);
  assert.equal(validatePublishRun(run, recovered, repository), run.head_sha);
  assert.throws(() => validatePublishRun(run, [...recovered, jobs[5]], repository));
  assert.throws(() => validatePublishRun(run, recovered.map(job => job.name.startsWith('reuse')
    ? { ...job, conclusion: 'failure' } : job), repository));
});

test('a recovery needs matching source metadata and live artifacts for every reused platform', () => {
  const meta = { controller_sha: run.head_sha, repository, upstream_sha: 'b'.repeat(40), upstream_tag: 'v1.2.3',
    version: '1.2.3-personal.2', release_tag: 'personal-v1.2.3-r2' };
  const artifacts = ['source', 'linux'].map(p => ({ name: 'personal-' + p, size_in_bytes: 10, expired: false }));
  const check = (changes, list = artifacts) => checkSource({ ...meta, ...changes }, run, meta.release_tag, list, ['linux']);
  check({});
  for (const changes of [{ repository: 'other/fork' }, { controller_sha: 'c'.repeat(40) },
    { upstream_sha: 'abc' }, { version: '1.2.3-personal.1' }, { upstream_tag: 'v1.2.4' }, { release_tag: 'other' }]) {
    assert.throws(() => check(changes));
  }
  assert.throws(() => check({}, artifacts.slice(0, 1)));
  assert.throws(() => check({}, [...artifacts, artifacts[1]]));
  assert.throws(() => check({}, [artifacts[0], { ...artifacts[1], expired: true }]));
});

test('isolated Android fixes allow desktop reuse, shared app changes require a full rebuild', () => {
  const changes = ['personal/build-android.sh', 'personal/tests/access.test.mjs'];
  checkInputs(changes, ['linux', 'windows']);
  assert.throws(() => checkInputs(changes, ['android']));
  for (const name of ['patch-access.mjs', 'prepare.mjs', 'updater.pub', 'revision.json', 'unknown.mjs']) {
    assert.throws(() => checkInputs(['personal/' + name], ['linux']));
  }
});
