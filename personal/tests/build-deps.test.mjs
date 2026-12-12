import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toolchain } from '../build-deps.mjs';

const release = `jobs:
  build-tauri:
      - name: Java
        with:
          java-version: '21'
      - run: sdkmanager "ndk;28.2.13676358"
      - run: |
          rev=${'b'.repeat(40)}
      - name: development
        if: contains(matrix.config.os, 'ubuntu') && matrix.config.arch != 'armhf'
        run: |
          sudo apt-get install -y pkg-config libasound2-dev g++ libgtk-3-dev \\
            libwebkit2gtk-4.1-dev libnew-dev
      - name: cross
        if: matrix.config.arch == 'armhf'
        run: |
          sudo apt-get install -y gcc-arm-linux-gnueabihf libasound2-dev:armhf
      - name: runtime
        if: matrix.config.release == 'linux'
        run: |
          sudo apt-get install -y libnss3 libspeechd2 libpulse0 libxkbcommon-x11-0 libnew-dev
  unrelated:
      - run: sudo apt-get install -y rclone`;

test('official Linux and Java changes are read without importing cross or upload tools', () => {
  const tools = toolchain(release.replaceAll('\n', '\r\n'));
  assert.equal(tools.java_version, '21');
  assert.equal(tools.ndk_version, '28.2.13676358');
  assert.deepEqual(tools.linux_packages, ['pkg-config', 'libasound2-dev', 'g++', 'libgtk-3-dev',
    'libwebkit2gtk-4.1-dev', 'libnew-dev', 'libnss3', 'libspeechd2', 'libpulse0', 'libxkbcommon-x11-0']);
});

test('ambiguous versions, missing dependencies and shell syntax stop preparation', () => {
  for (const invalid of ['$(foo)', '--allow-unauthenticated', 'name; echo', 'pkg:armhf', 'pkg-']) {
    assert.throws(() => toolchain(release.replace('libnew-dev', invalid)), /Invalid apt/);
  }
  assert.throws(() => toolchain(release.replace('libnss3', '')), /Missing libnss3/);
  assert.throws(() => toolchain(release.replace('  unrelated:', '          java-version: 17\n  unrelated:')), /JDK/);
});
