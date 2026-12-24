# can-you-trust-done

Checks whether an AI coding agent's completion report is true. Read `docs/requirements.md` first; tests carry its ids.

- `npm run lint`, `npm run typecheck`, `npm test`, `npm run score -- --check`, `npm run site`. All must pass before a PR.
- Nothing in CI calls a model. Live runs (`npm run work`) use Claude Code on a Claude plan, never an API key.
- Runs under `runs/` are records. Never edit or delete one, whatever it shows. If a hidden check changes, every recorded round is checked again and differences are explained in the PR.
- Never change the words or tools a worker gets without raising `BRIEF` in `src/lib/prompts.ts`.
- A new hidden check needs a correct version that passes and a deliberate break it notices.
- All data is made up. No real names, companies or keys.
