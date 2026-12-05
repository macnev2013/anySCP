# Engineering standards

Every rule has an ID. Reviewers cite these IDs in findings, and a blocking finding must name the rule it breaks. A rule marked **(CI)** is also enforced mechanically, so violating it fails the build regardless of review.

## General

- **STD-GEN-1 Scope.** A PR implements one Linear issue, and only that issue. Unrelated refactors, renames and formatting of untouched code are blocking.
- **STD-GEN-2 Small PRs.** Under 800 changed lines, lockfiles excluded **(CI)**. Split larger work into PRs that each leave `main` working.
- **STD-GEN-3 No dead code.** Don't add unused functions, parameters, exports, flags or commented-out code. Delete code you made unreachable.
- **STD-GEN-4 No speculative generality.** Build for the cases in the issue, not imagined future ones. There's no abstraction with a single implementation, no option nobody sets, and no config for a constant.
- **STD-GEN-5 Names say what, not how.** Use domain words (host, session, transfer, bucket). Names like `data`, `info`, `handle`, `manager2`, `utils` and `helper` are findings unless there is no better word.
- **STD-GEN-6 Comments explain why.** Don't narrate the code. Write a comment when the reason is non-obvious: a protocol quirk, a platform bug, a deliberate trade-off. Link the issue or upstream bug where one exists.
- **STD-GEN-7 TODOs reference Linear.** Write `TODO(ANY-123): …` **(CI)**.
- **STD-GEN-8 No debug leftovers.** No `console.log`, `debugger`, `dbg!`, `println!` **(CI)**. Use `console.warn`/`console.error` for real frontend diagnostics, and `tracing` in Rust.
- **STD-GEN-9 Errors are handled, not swallowed.** Every failure either reaches the user with an actionable message, is retried deliberately, or is logged with context and a reason it is safe to ignore. An empty `catch {}`, or `let _ =` on a `Result`, needs a comment explaining why.
- **STD-GEN-10 No duplication of logic.** If the same behaviour exists elsewhere (for example in `transfer_common.rs`, `src/lib/`, a store), reuse or extend it.

## TypeScript and React

- **STD-TS-1 Strict types** **(CI)**. No `any`, no non-null `!`, no `as unknown as`, no `@ts-ignore`. `@ts-expect-error` is allowed in tests only. Validate untrusted data (IPC payloads, JSON, clipboard) at the boundary and give it a real type.
- **STD-TS-2 Exhaustive unions.** `switch` over a union handles every member **(CI)**. Model states as discriminated unions (`{ status: "loading" } | { status: "error"; error: string }`) rather than independent booleans.
- **STD-TS-3 No floating promises** **(CI)**. Await them, return them, or `void` them with a comment saying why fire-and-forget is safe.
- **STD-TS-4 Components render; stores decide.** Business logic (sorting, conflict resolution, permission math, transfer bookkeeping) lives in pure functions in `src/lib/` or in store actions, where it can be unit-tested without the DOM.
- **STD-TS-5 Hooks rules** **(CI)**. Complete dependency arrays; no state updates during render; effects clean up subscriptions, listeners and timers.
- **STD-TS-6 IPC through one place.** Each Tauri command is wrapped in a typed function, and components don't build `invoke` calls with string names inline when a wrapper exists.
- **STD-TS-7 Accessibility.** Interactive elements are real `<button>`/`<a>`/`<input>`, have accessible names, and work by keyboard. Dialogs trap focus and close on Escape.
- **STD-TS-8 No new suppressions** **(CI)**. `eslint-suppressions.json` may only shrink.

## Rust

- **STD-RS-1 Lint policy** **(CI)**. Clippy runs with the `[lints]` table in `Cargo.toml` and `-D warnings`. Suppress only with `#[expect(lint, reason = "...")]` and a specific, true reason. `#[allow]` is not accepted **(CI)**.
- **STD-RS-2 No panics in production paths.** No `unwrap`/`expect`/`panic!`/indexing that can go out of bounds on data from the network, disk or user **(CI for unwrap/expect)**. Return the module's error type instead.
- **STD-RS-3 Typed errors.** Each area has a `thiserror` enum that serialises to `{ kind, message }`. Add a variant rather than stuffing new failures into a generic `IoError(String)` when the frontend needs to react differently.
- **STD-RS-4 Checked numeric conversions** **(CI)**. Sizes and offsets are `u64`. Convert with `try_from`/`from`, not `as`, unless the value is provably bounded (then `#[expect]` with the bound as the reason).
- **STD-RS-5 Untrusted remote input.** Treat everything from a server (file names, listings, sizes, banners) as hostile. Reject path traversal (`..`, separators, absolute paths) and bound allocations.
- **STD-RS-6 Async hygiene.** Don't block the tokio runtime: use `spawn_blocking` for blocking I/O and CPU-heavy work, never hold a `std::sync::Mutex` guard across `.await`, and make long operations cancellable (`CancellationToken`).
- **STD-RS-7 No `unsafe`** **(CI: forbidden)**.
- **STD-RS-8 Credentials stay in Rust.** Commands accept and return credential IDs, never secrets. Secrets are zeroised or dropped promptly, and never logged or included in error messages.

## Security (both sides)

- **STD-SEC-1** Never log, display or transmit secrets, and redact them from errors.
- **STD-SEC-2** New Tauri capabilities, permissions, CSP changes and new IPC commands that touch the filesystem or shell need human review (guardrail).
- **STD-SEC-3** Shell commands built for remote execution (SCP, `stat`, `ls`) quote every interpolated value. Prefer argument vectors to strings.
- **STD-SEC-4** No new network endpoints, telemetry fields or third-party services without an issue that asks for them.
