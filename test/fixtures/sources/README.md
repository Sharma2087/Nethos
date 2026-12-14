# Reader fixtures

Hand-written files in the shapes the session readers parse. **Never copy a real transcript or
database row in here.** Every name, path and message below is made up.

Tokens are filled in by `test/sources.test.ts` when it copies these to a temporary folder:

| Token | Becomes |
|---|---|
| `@ISO-<n>@` | an ISO timestamp `n` seconds ago |
| `@MS-<n>@` | milliseconds since 1970, `n` seconds ago |
| `@S-<n>@` | seconds since 1970, `n` seconds ago |
| `@PID@` | the test's own process id (a process that is alive) |
| `@ROOT@` | the temporary folder |

`broken/` holds the same stores after a made-up format change, to prove a reader reports
"The format may have changed" instead of quietly showing nothing.
