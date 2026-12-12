import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { githubAPI } from './check-release.mjs';

const platforms = [
  { platform: 'windows', os: 'windows-latest', rust_target: 'x86_64-pc-windows-msvc' },
  { platform: 'linux', os: 'ubuntu-22.04', rust_target: 'x86_64-unknown-linux-gnu' },
  { platform: 'android', os: 'ubuntu-latest', rust_target: 'aarch64-linux-android' },
];

export function planBuild(run, jobs, repository, rebuild = 'none') {
  if (run.status !== 'completed' || run.head_branch !== 'main' ||
      run.repository?.full_name !== repository || run.head_repository?.full_name !== repository ||
      run.path !== '.github/workflows/personal-release.yml' ||
      !['push', 'schedule', 'workflow_dispatch'].includes(run.event) ||
      !/^[a-f0-9]{40}$/i.test(run.head_sha ?? '')) {
    throw new Error('Only completed personal release runs from this repository main branch can be reused');
  }
  for (const name of ['cadence', 'check', 'prepare', 'verify']) {
    const matches = jobs.filter((job) => job.name === name);
    if (matches.length !== 1 || matches[0].conclusion !== 'success') {
      throw new Error('Source run did not pass ' + name);
    }
  }
  const include = [];
  const reuse = [];
  for (const config of platforms) {
    const { platform } = config;
    const matches = jobs.filter(job => job.name.startsWith(`build (${platform},`) || job.name === `reuse (${platform})`);
    if (matches.length !== 1) throw new Error('Missing or ambiguous platform: ' + platform);
    const result = matches[0].conclusion;
    if (result === 'success') {
      reuse.push(platform);
    } else if (['failure', 'timed_out', 'cancelled'].includes(result) && ['failed', platform].includes(rebuild)) {
      include.push(config);
    } else {
      throw new Error(`Source run did not build ${platform} successfully; choose failed to retry all failed platforms`);
    }
  }
  if (rebuild !== 'none' && (!include.length || !reuse.length)) {
    throw new Error('No matching partial build. Use publish-only or a fresh build.');
  }
  return { include, reuse };
}

export function validatePublishRun(run, jobs, repository) {
  planBuild(run, jobs, repository);
  return run.head_sha;
}

export function checkSource(meta, run, tag, artifacts, reuse) {
  const selected = /^personal-v(\d+\.\d+\.\d+)-r([1-9]\d*)$/.exec(tag);
  if (!selected || meta.controller_sha !== run.head_sha || meta.repository !== run.repository.full_name ||
      !/^[a-f0-9]{40}$/.test(meta.upstream_sha) || meta.release_tag !== tag ||
      meta.upstream_tag !== `v${selected[1]}` || meta.version !== `${selected[1]}-personal.${selected[2]}`) {
    throw new Error('Source run does not match the selected release or controller');
  }
  for (const platform of ['source', ...reuse]) {
    const found = artifacts.filter(a => a.name === 'personal-' + platform);
    if (found.length !== 1 || found[0].expired || !(found[0].size_in_bytes > 0)) {
      throw new Error('Missing, expired or ambiguous artifact: personal-' + platform);
    }
  }
}

async function getRun(id, repository) {
  if (!/^\d{1,20}$/.test(id ?? '') || !/^[\w.-]+\/[\w.-]+$/.test(repository ?? '')) {
    throw new Error('Invalid source run or repository');
  }
  const route = '/repos/' + repository + '/actions/runs/' + id;
  const [run, result] = await Promise.all([githubAPI(route), githubAPI(route + '/jobs?per_page=100')]);
  if (result.total_count !== result.jobs.length) throw new Error('Incomplete source job list');
  return { run, jobs: result.jobs, route };
}

export function checkInputs(changed, reuse) {
  for (const file of changed) {
    if (!file || /^personal\/(?:tests\/.*|README\.md|check-deps\.json|(?:verify-publish-run|check-release|publish|sync-release|build-deps)\.mjs)$/.test(file)) continue;
    if (!reuse.includes('android') && /^personal\/(?:build-android\.sh|android-maven\.init\.gradle|configure-android\.mjs)$/.test(file)) continue;
    if (!reuse.includes('linux') && /^personal\/(?:arch\/.*|prepare-arch\.mjs)$/.test(file)) continue;
    throw new Error('Personal build inputs changed; start a fresh build: ' + file);
  }
}

function verifyPatch(sha, reuse) {
  if (sha === process.env.GITHUB_SHA) return;
  // A workflow fix may be newer than the binaries. Compare the inputs that affect the app.
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
  git('fetch', '--no-tags', '--no-recurse-submodules', '--depth=1', '--filter=blob:none', 'origin', sha);
  const changed = git('diff', '--no-renames', '--name-only', sha, 'HEAD', '--', 'personal').trim().split('\n');
  checkInputs(changed, reuse);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { GITHUB_REPOSITORY: repository, SOURCE_RUN_ID: id, REBUILD: rebuild } = process.env;
  if (process.argv[2] === 'plan') {
    let include = platforms, reuse = [];
    if (rebuild && rebuild !== 'none') {
      const { run, jobs, route } = await getRun(id, repository);
      ({ include, reuse } = planBuild(run, jobs, repository, rebuild));
      const meta = JSON.parse(readFileSync('prior/build.json', 'utf8'));
      const list = await githubAPI(route + '/artifacts?per_page=100');
      if (list.total_count !== list.artifacts.length) throw new Error('Incomplete artifact list');
      checkSource(meta, run, process.env.RELEASE_TAG, list.artifacts, reuse);
      verifyPatch(run.head_sha, reuse);
      appendFileSync(process.env.GITHUB_OUTPUT, `expected_sha=${meta.upstream_sha}\n`);
    }
    const summary = `Build: ${include.map(p => p.platform).join(', ')}. Reuse: ${reuse.join(', ') || 'none'}.`;
    console.log(summary);
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n');
    appendFileSync(process.env.GITHUB_OUTPUT, `matrix=${JSON.stringify({ include })}\nreuse=${JSON.stringify(reuse)}\n`);
  } else {
    const { run, jobs } = await getRun(id, repository);
    const sha = validatePublishRun(run, jobs, repository);
    appendFileSync(process.env.GITHUB_ENV, 'EXPECTED_CONTROLLER_SHA=' + sha + '\n');
    console.log('Reusing verified builds from run ' + id + ' (' + sha + ')');
  }
}
