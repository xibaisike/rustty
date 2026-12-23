# Agent Rules

## Environment

- tool of shell command: `zsh -ic '${command}'`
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
- Build the web packages through Turborepo (`pnpm run build` at the repo root). `turbo.json` owns the build dependency graph, so package scripts must not build each other; declare new cross-package build edges in `turbo.json` instead.
