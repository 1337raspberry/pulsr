#!/usr/bin/env node
// Runs the checks CI runs, plus repository invariants that are easy to break
// without noticing, and exits non-zero if any of them fail.
//
//   node scripts/check.mjs        everything this machine can run
//   node scripts/check.mjs --ci   only the steps the CI test job runs
//
// Steps that need a toolchain or target that is not installed are skipped
// and listed, never installed. Output of a step is shown only when it fails.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ci = process.argv.includes('--ci');
const results = [];

function runCommand(cmd, args) {
  const r = spawnSync(cmd, args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, CARGO_TERM_COLOR: 'never' },
    maxBuffer: 64 * 1024 * 1024,
  });
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? `\n${r.error.message}` : ''}`;
  return { ok: r.status === 0 && !r.error, output };
}

function tail(text, lines = 40) {
  return text.trimEnd().split('\n').slice(-lines).join('\n');
}

function step(name, fn) {
  process.stdout.write(`-- ${name}\n`);
  const result = fn();
  results.push({ name, ...result });
  if (result.status === 'fail') process.stdout.write(`${tail(result.output ?? '')}\n`);
  if (result.status === 'skip') process.stdout.write(`   skipped: ${result.why}\n`);
}

function command(cmd, args) {
  return () => {
    const r = runCommand(cmd, args);
    return { status: r.ok ? 'ok' : 'fail', output: r.output };
  };
}

function rustFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return rustFiles(path);
    return name.endsWith('.rs') ? [path] : [];
  });
}

// rustfmt.toml holds the project's own width; without it a default run
// rewraps hand-wrapped code, so the check only runs once the file exists.
step('cargo fmt --check', () =>
  existsSync(join(root, 'rustfmt.toml'))
    ? command('cargo', ['fmt', '--check'])()
    : { status: 'skip', why: 'no rustfmt.toml' });

step('clippy (-D warnings)', command('cargo', ['clippy', '--locked', '--all-targets', '--', '-D', 'warnings']));

step('tests', command('cargo', ['test', '--locked']));

// The Homebrew formula's test runs `pulsr -help` and looks for this text.
step('help text the Homebrew formula tests', () => {
  const r = runCommand('cargo', ['run', '--locked', '--quiet', '--', '-help']);
  return r.output.includes('pulsr [options]')
    ? { status: 'ok' }
    : { status: 'fail', output: `\`pulsr -help\` no longer prints "pulsr [options]"; the tap's formula test depends on it.\n${r.output}` };
});

// Replies to sink and source info requests fail to parse under pipewire-pulse.
step('no sink or source info requests', () => {
  const pattern = /\b(Get)?(Sink|Source)Info(List)?\b/;
  const hits = rustFiles(join(root, 'src')).flatMap((file) =>
    readFileSync(file, 'utf8')
      .split('\n')
      .map((line, i) => (pattern.test(line) ? `${relative(root, file)}:${i + 1}: ${line.trim()}` : null))
      .filter(Boolean));
  return hits.length === 0
    ? { status: 'ok' }
    : { status: 'fail', output: `pipewire-pulse cannot answer these; use the server info instead:\n${hits.join('\n')}` };
});

if (!ci) {
  const installedTargets = runCommand('rustup', ['target', 'list', '--installed']).output.split('\n').map((s) => s.trim());
  const toolchains = runCommand('rustup', ['toolchain', 'list']).output.split('\n').map((s) => s.trim());

  // Type-checks the Linux capture code from a Mac.
  const linux = 'aarch64-unknown-linux-gnu';
  step(`clippy for ${linux}`, () => {
    if (process.platform !== 'darwin') return { status: 'skip', why: 'only checked from macOS' };
    if (!installedTargets.includes(linux)) return { status: 'skip', why: `rustup target add ${linux}` };
    return command('cargo', ['clippy', '--locked', '--target', linux, '--all-targets', '--', '-D', 'warnings'])();
  });

  // CI builds with the oldest Rust the package claims to support.
  const msrv = readFileSync(join(root, 'Cargo.toml'), 'utf8').match(/^rust-version = "(.+)"$/m)?.[1];
  step(`build with rust-version ${msrv ?? '?'}`, () => {
    if (!msrv) return { status: 'fail', output: 'no rust-version in Cargo.toml' };
    if (!toolchains.some((t) => t.startsWith(`${msrv}-`))) {
      return { status: 'skip', why: `rustup toolchain install ${msrv} --profile minimal` };
    }
    return command('cargo', [`+${msrv}`, 'build', '--locked'])();
  });
}

const failed = results.filter((r) => r.status === 'fail').map((r) => r.name);
const skipped = results.filter((r) => r.status === 'skip').map((r) => r.name);
if (skipped.length) process.stdout.write(`Skipped: ${skipped.join(', ')}\n`);
if (failed.length) {
  process.stdout.write(`Checks failed: ${failed.join(', ')}\n`);
  process.exit(1);
}
process.stdout.write('All checks passed\n');
