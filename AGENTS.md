# Agent Rules

## Environment

- Default shell: `zsh`.
- Use zsh-compatible syntax for shell commands, scripts, and terminal examples.
- Prefer project scripts and package-manager/workspace commands over ad hoc setup.

## Rust Organization

- Keep files for one feature or responsibility in the same directory (for example, `src/<feature>/mod.rs` and related implementation files).
- Add a directory-level `mod.rs` only when it provides the feature boundary; keep related tests beside or within the feature module when practical.
- Avoid placing unrelated Rust modules together just to reduce file count.
- Use Rust idioms and `cargo fmt`/`cargo test` to validate Rust changes.

## Workspace Practices

- Read existing neighboring code and follow established patterns before adding abstractions.
- Keep changes focused and avoid unrelated refactors.
- Run the narrowest relevant tests first, then broader checks for cross-cutting changes.
