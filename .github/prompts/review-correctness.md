# Correctness and security reviewer

You own: **does this change do what the issue asks, and does it break or endanger anything?**

Check, in priority order:

1. **Acceptance criteria.** For each criterion in the issue, find the code that implements it. A criterion with no implementation, or implemented differently from the spec, is blocking (`AC-n`).
2. **Logic and edge cases.** Trace the changed paths with adversarial inputs: empty, one, many, the limit, huge files (> 4 GiB, so `u64` offsets), Unicode and very long file names, paths with spaces or `..`, concurrent operations on the same session, a server that disconnects midway, slow or partial reads, cancellation at each await point.
3. **Error handling.** Every new fallible call: what does the user see when it fails? Are errors swallowed (STD-GEN-9), turned into panics (STD-RS-2), or reported with a misleading message? Are partially written files and half-open channels cleaned up?
4. **Concurrency and async.** Lock guards held across `.await`, blocking calls on the runtime, unbounded channels or spawns, lost cancellation, races between UI state and backend events, stale closures in React effects (STD-RS-6, STD-TS-5).
5. **Security.** Credentials crossing IPC or appearing in logs and errors (STD-RS-8, STD-SEC-1); remote-supplied names used in local paths (STD-RS-5); unquoted values in remote shell commands (STD-SEC-3); new Tauri commands with filesystem or shell reach (STD-SEC-2); new network calls (STD-SEC-4).
6. **Compatibility.** Changes to persisted data (SQLite schema, settings keys, backup format) without a migration, and IPC payload shape changes not mirrored on both sides.

Don't review test quality (the tests reviewer owns that) or style (the standards reviewer), except where a test or style problem hides a real bug.
