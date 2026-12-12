import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Read a deliberately small subset of the official workflows as data. Never run their shell.
const validPackage = name => typeof name === 'string' && /^[a-z0-9][a-z0-9.+-]*[a-z0-9+]$/.test(name);

function job(text, name) {
  const parts = text.replaceAll('\r\n', '\n').split(new RegExp(`^  ${name}: *$`, 'm'));
  if (parts.length !== 2) throw new Error(`Expected one upstream job: ${name}`);
  return parts[1].split(/^  [\w-]+:/m)[0];
}

export function aptPackages(text, target) {
  if (!['linux', 'rust_lint', 'build_tauri_app'].includes(target)) throw new Error('Unknown target');
  const release = target === 'linux';
  const body = job(text, release ? 'build-tauri' : target);
  const packages = new Set();
  for (const step of body.split(/^      - /m)) {
    if (!/\bapt(?:-get)?\s+install\b/.test(step)) continue;
    if (release) {
      const condition = step.match(/^ +if: (.+)$/m)?.[1] ?? '';
      if (/\.arch == ['"]armhf['"]|\.release == ['"]android['"]/.test(condition)) continue;
      if (!/\.release == ['"]linux['"]|contains\(matrix\.config\.os, ['"]ubuntu['"]\)/.test(condition)) {
        throw new Error('Review upstream apt platform condition: ' + condition);
      }
    }
    for (const line of step.replace(/\\[ \t]*\n/g, ' ').split('\n')) {
      if (!/\bapt(?:-get)?\s+install\b/.test(line) || line.trimStart().startsWith('#')) continue;
      const args = line.trim().match(/^(?:sudo +)?apt(?:-get)? +install +(.+)$/)?.[1];
      if (!args) throw new Error('Unsupported upstream apt command for ' + target);
      for (const arg of args.replace(/\s+#.*$/, '').trim().split(/\s+/)) {
        if (['-y', '--yes', '--no-install-recommends'].includes(arg)) continue;
        if (!validPackage(arg)) throw new Error('Invalid apt argument: ' + arg);
        packages.add(arg);
      }
    }
  }
  const required = ['pkg-config', 'libgtk-3-dev', 'libwebkit2gtk-4.1-dev', 'libasound2-dev'];
  if (release) required.push('libnss3', 'libspeechd2', 'libpulse0', 'libxkbcommon-x11-0');
  if (target === 'build_tauri_app') required.push('xvfb');
  for (const name of required) {
    if (!packages.has(name)) throw new Error(`Missing ${name}; review upstream dependencies for ${target}`);
  }
  return [...packages];
}

export function toolchain(text) {
  const body = job(text, 'build-tauri');
  function one(pattern, label) {
    const values = new Set([...body.matchAll(pattern)].map(match => match[1]));
    if (values.size !== 1) throw new Error('Review upstream ' + label);
    return [...values][0];
  }
  return {
    cef_cli_rev: one(/^ +rev=([a-f0-9]{40}) *$/gm, 'CEF revision'),
    ndk_version: one(/ndk[;/](\d+\.\d+\.\d+)\b/g, 'Android NDK'),
    java_version: one(/^ +java-version: *['"]?(\d+)['"]? *$/gm, 'Android JDK'),
    linux_packages: aptPackages(text, 'linux'),
  };
}

export function checksManifest(text, version) {
  return JSON.stringify({
    version,
    rust_lint: aptPackages(text, 'rust_lint'),
    build_tauri_app: aptPackages(text, 'build_tauri_app'),
  }, null, 2) + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = process.argv[2];
  const data = JSON.parse(readFileSync('personal/check-deps.json', 'utf8'));
  const { version } = JSON.parse(readFileSync('apps/readest-app/package.json', 'utf8'));
  if (data.version !== version) throw new Error('Run the official release sync to refresh PR dependencies');
  if (!Array.isArray(data[target]) || !data[target].length || !data[target].every(validPackage)) {
    throw new Error('Invalid PR dependency list');
  }
  console.log(data[target].join(' '));
}
