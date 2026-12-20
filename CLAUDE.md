# pulsr

A ridge visualiser in the terminal for whatever the computer is playing. Rust (edition 2024), one
binary; macOS captures through a Core Audio process tap (`src/audio/macos.rs`), Linux through the
PulseAudio native protocol (`src/audio/pulse.rs`).

## Code style

- Don't run `cargo fmt`: there is no rustfmt config and the code is hand-wrapped at about 120 columns,
  so a default run rewraps most files. If a file needs formatting, run
  `rustfmt --edition 2024 --config max_width=120,use_small_heuristics=Max <file>` on the edited files
  only (on a `mod.rs` it reformats the child modules too).
- Comments are terse: a line on what or why, no prose.

## Checks and CI

- CI runs `cargo clippy --locked --all-targets -- -D warnings` and `cargo test --locked` on Linux and
  macOS with the newest stable toolchain, which can be ahead of a local one: a new lint can fail CI
  with no code change. Run clippy with `-D warnings` before calling a change ready.
- CI also builds with the `rust-version` in `Cargo.toml`: a newer std API or language feature fails
  that job even when stable passes.
- Type-check the Linux code from a Mac with `cargo clippy --target aarch64-unknown-linux-gnu --all-targets`.
- A static Linux build from a Mac:
  `CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld cargo build --release --target x86_64-unknown-linux-musl`,
  run under `docker run --platform linux/amd64`.
- The repository's Actions policy allows only GitHub-owned actions, pinned by commit SHA as in the
  existing workflows: a third-party action will not run.

## Releasing

- Bump `version` in `Cargo.toml`, commit, then push `main` and the tag `v<version>`. `release.yml`
  rejects a tag that does not match the Cargo version, builds on native runners, fails unless the
  macOS binary is ad hoc signed, and leaves a draft release to be published by hand.
- Then update the Homebrew tap (`1337raspberry/homebrew-tap`) with its `update.yml` workflow or
  `scripts/update-formula.sh VERSION`. Both read the `.sha256` files of the published release, so
  publish the draft first.
- Never re-tag or replace a published version: the formula pins each archive's hash.
- The tap depends on the archive names (`pulsr-<version>-macos-apple-silicon`, `-linux-x86_64`,
  `-linux-arm64`, `.tar.gz` plus `.sha256`) and on `pulsr -help` printing `pulsr [options]` (the
  formula's test). Change either only together with the tap.

## Audio capture

- Linux uses only the `protocol` module of the `pulseaudio` crate, pinned at `=0.3.2`. Never ask the
  server for sink or source info: those replies fail to parse under pipewire-pulse. The default sink
  comes from the server info, and capture opens its `.monitor`.
- Test Linux start-up in silence with the default sink suspended, not only with a tone playing:
  PipeWire may hold back the record-stream reply until the sink runs, and that start-up once hung.
- The macOS tap only calls back while something is playing; `afplay -v 0.02 <wav>` feeds it quietly.
  Until the terminal has permission to record system audio, the tap delivers silence, so a shell
  without that permission cannot test capture.

## Running it headless

- `script -q out.txt sh -c "stty rows 30 cols 100; pulsr -testtone -seconds 1 -stats" < /dev/null`.
  Without the `stty` the pty is 0x0 and pulsr refuses to start (`tty::size`); the `< /dev/null`
  avoids an error from `script`. `-stats` reports what the capture heard.
- Test configuration against a throwaway `XDG_CONFIG_HOME`, never the real `~/.config/pulsr`: pulsr
  writes `state` there when it quits.

## Terminals and saved settings

- `Mode::for_terminal` goes by `TERM_PROGRAM` and `TERM` only. Don't detect terminals by their own
  variables (`KONSOLE_VERSION` and the like): they are not reliably set, and one was found empty.
- Config and state files outlive releases. `apply_state` skips values that no longer parse (an old
  `state` may still say `mode = sparks`, a removed mode), and a renamed option value keeps accepting
  its old spelling.

## Repository conventions

- `README.md` is the maintainer's own text and is often edited on GitHub: pull before committing,
  and don't edit it unless asked; point out what is stale instead.
