# Contributing

Thanks for your interest in improving Evidence!

## How to contribute

Open issues and pull requests in this repository. Include a description of the change and how you tested it. Maintainers will follow up with feedback or questions.

When a contribution is included, maintainers may close the PR with a link to the commit containing the change. Your authorship is preserved.

## Build from Source

Requires [Node](https://nodejs.org) 24+, [pnpm](https://pnpm.io) and [bun](https://bun.com).

```bash
pnpm install
pnpm run cli:build
```

The binary is written to `cli/dist/evidence`.

To run the CLI from source without building:

```bash
pnpm evd help
pnpm evd dev
```

## Running tests

Unit tests use [Vitest](https://vitest.dev) and live next to source as `*.test.ts`, mostly under `core/` and `cli/`.

```bash
pnpm test              # run all tests
pnpm test -- -t "name" # filter by test name
pnpm check             # type check (core + cli)
```

## Adding a language

Chart date labels and the built-in report UI (tables, filters, pickers, legends) are translated per language under `core/src/locale/`. A new language is an i18next JSON file, a date-fns locale config and one registry line — see [`core/src/locale/README.md`](core/src/locale/README.md).

## Reporting issues

Open issues in this repo. Please include your CLI version (`evidence version`) and steps to reproduce.
