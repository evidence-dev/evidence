# Agents.md

Evidence is an agent-ready tool for creating reports from your data — markdown with inline SQL, rendered as interactive reports.

## Contributing

Open issues and PRs as normal. See [CONTRIBUTING.md](CONTRIBUTING.md) for details.

Coordinate additions or renames at the repository root with a maintainer.

## Layout

- `core/` — library containing user components, query engine, rendering primitives.
- `cli/` — the `evidence` CLI which renders interactive reports. Built with Bun.
- `docs/`
- `patches/`

## Scripts

Requires [Node](https://nodejs.org) 24+, [pnpm](https://pnpm.io) and [bun](https://bun.com).

| Task                                              | Command          |
| ------------------------------------------------- | ---------------- |
| Install                                           | `pnpm install`   |
| Build the CLI (to `cli/dist/evidence`)            | `pnpm cli:build` |
| Unit tests                                        | `pnpm test`      |
| Type check                                        | `pnpm check`     |
| Run the CLI locally (against the fixture project) | `pnpm evd`       |
| Docs site                                         | `pnpm docs:dev`  |
