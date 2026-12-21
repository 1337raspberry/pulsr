#!/usr/bin/env node
// Stop hook: runs scripts/check.mjs before Claude finishes a turn, and sends
// Claude back with the failures if it is red.
//
// - Skips when the code (src/, Cargo files, rustfmt.toml, the check script)
//   matches HEAD, or matches the last tree the check passed on, so a turn
//   that changed no code runs nothing.
// - Gives up after three failed tries in one session, so it cannot loop.
// - Any problem in the hook itself lets Claude stop (exit 0): a broken hook
//   must not trap the session.
//
// Exit codes: 0 lets Claude stop; 2 sends Claude back with stderr.

import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_TRIES = 3;
const PATHS = ['src', 'Cargo.toml', 'Cargo.lock', 'rustfmt.toml', 'scripts/check.mjs'];
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function git(args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed`);
  return r.stdout;
}

// Writes a temporary file beside `path` (failing if it already exists), then
// renames it into place, so a reader never sees a half-written file.
function writeAtomic(path, text) {
  const temp = `${path}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    writeFileSync(temp, text, { flag: 'wx' });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

function readStdin() {
  try {
    return JSON.parse(readFileSync(0, 'utf8') || '{}');
  } catch {
    return {};
  }
}

function main() {
  const input = readStdin();
  const session = String(input.session_id ?? 'unknown').replace(/[^A-Za-z0-9_-]/g, '') || 'unknown';
  // State lives in this checkout's own git directory (per worktree), not in a
  // shared temporary folder. No git directory: do nothing.
  let gitDir;
  try {
    gitDir = git(['rev-parse', '--absolute-git-dir']).toString('utf8').trim();
  } catch {
    return 0;
  }
  if (!gitDir) return 0;
  const state = join(gitDir, 'pulsr-stop-check');
  mkdirSync(state, { recursive: true });
  const triesFile = join(state, `${session}.tries`);
  const greenFile = join(state, 'green');

  const diff = git(['diff', 'HEAD', '--binary', '--', ...PATHS]);
  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z', '--', ...PATHS])
    .toString('utf8')
    .split('\0')
    .filter(Boolean);
  if (diff.length === 0 && untracked.length === 0) return 0;

  const hash = createHash('sha256').update(git(['rev-parse', 'HEAD'])).update(diff);
  for (const file of untracked) hash.update(file).update(readFileSync(join(root, file)));
  const fingerprint = hash.digest('hex');

  let green = '';
  try { green = readFileSync(greenFile, 'utf8'); } catch {}
  if (green === fingerprint) return 0;

  let tries = 0;
  try { tries = Number(readFileSync(triesFile, 'utf8')) || 0; } catch {}
  if (input.stop_hook_active && tries >= MAX_TRIES) {
    rmSync(triesFile, { force: true });
    process.stdout.write(`Checks still failing after ${MAX_TRIES} tries; stopping anyway.\n`);
    return 0;
  }

  const r = spawnSync(process.execPath, [join(root, 'scripts', 'check.mjs')], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status === 0) {
    writeAtomic(greenFile, fingerprint);
    rmSync(triesFile, { force: true });
    process.stdout.write('Checks passed\n');
    return 0;
  }

  writeAtomic(triesFile, String(tries + 1));
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`.trimEnd().split('\n').slice(-80).join('\n');
  process.stderr.write(
    `${output}\n\nnode scripts/check.mjs failed. Fix the failures above. ` +
      "If a check is wrong or you can't reach something, don't work around it; say what's blocking you.\n",
  );
  process.stdout.write('Checks failed\n');
  return 2;
}

let code = 0;
try {
  code = main();
} catch (error) {
  process.stdout.write(`Stop check skipped: ${error.message}\n`);
  code = 0;
}
process.exit(code);
