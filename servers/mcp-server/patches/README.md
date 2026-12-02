# Dependency Patches

There are no dependency patches at the moment. This folder only keeps their history. The package used to run patch-package on `postinstall`, which made every npm install of the package pull in patch-package and run it with nothing to apply. Both were removed after the move to the pnpm workspace.

## History

### @modelcontextprotocol/sdk (retired)

Until the move to MCP TypeScript SDK v2, a patch to `@modelcontextprotocol/sdk` made output schema validation non-fatal: when a tool's `structuredContent` didn't match its output schema, or a tool with an output schema returned none, the SDK logged a warning instead of failing the tool call.

SDK v2 accepts any [Standard Schema](https://standardschema.dev/) as a tool's `outputSchema`, so the same behavior now comes from `src/tools/lenientOutputSchema.ts` (the published JSON Schema is unchanged, validation only warns) and `BaseTool.installTo` (a missing `structuredContent` is sent as `{}`), with no patch. `test/tools/lenientOutputSchema.test.ts` covers both through a real `tools/call`.

## Adding a patch

Use pnpm's built-in patching from the repo root: `pnpm patch <package>@<version>`, edit the copy it opens, then `pnpm patch-commit <path>`. pnpm writes the patch under the root `patches/` folder and records it in `pnpm-workspace.yaml`, so it applies to installs in this repo. Patches don't reach npm users of `@mapbox/mcp-server`.
