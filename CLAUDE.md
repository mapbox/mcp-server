# Mapbox MCP Server

An MCP (Model Context Protocol) server that provides AI agents with geospatial intelligence capabilities through Mapbox APIs. This enables AI applications to understand locations, navigate the physical world, and access rich spatial data including geocoding, search, routing, travel time analysis, and map visualization.

## Tech Stack

- **Runtime**: Node.js 22+ LTS
- **Language**: TypeScript (strict mode)
- **Testing**: Vitest
- **Package Manager**: pnpm (workspace)

## Project Structure

The repo is a pnpm workspace. The DevKit server, `@mapbox/mcp-devkit-server`, is in `servers/devkit/`, and the docs server, `@mapbox/mcp-docs-server`, is in `servers/docs/`. Each has its own CLAUDE.md and AGENTS.md. The rest of this file covers the main server, the `@mapbox/mcp-server` package in `servers/mcp-server/`:

```
servers/mcp-server/src/
├── index.ts                    # Main MCP server entry point
├── config/toolConfig.ts        # Tool configuration parser
├── tools/                      # MCP tool implementations
│   ├── MapboxApiBasedTool.ts   # Base class for Mapbox API tools
│   ├── toolRegistry.ts         # Tool registration system
│   └── */Tool.ts               # Individual tool implementations
├── resources/                  # MCP resources (static data)
│   ├── MapboxApiBasedResource.ts
│   └── resourceRegistry.ts
└── utils/
    ├── httpPipeline.ts         # HTTP policy pipeline system
    ├── tracing.ts              # OpenTelemetry instrumentation
    └── versionUtils.ts         # Version info utilities

servers/mcp-server/test/        # Mirrors src/ structure
```

## Key Patterns

### Tool Architecture

- All Mapbox API tools extend `MapboxApiBasedTool` (servers/mcp-server/src/tools/MapboxApiBasedTool.ts:16)
- Tools receive `httpRequest` via dependency injection (servers/mcp-server/src/tools/toolRegistry.ts:22-29)
- Register new tools in `ALL_TOOLS` array (servers/mcp-server/src/tools/toolRegistry.ts:18)

### HTTP Pipeline System

- **Never patch global.fetch** - use `HttpPipeline` with dependency injection instead
- Pipeline applies policies (User-Agent, Retry, etc.) to all HTTP requests (servers/mcp-server/src/utils/httpPipeline.ts:21)
- Default pipeline exported as `httpRequest` (servers/mcp-server/src/utils/httpPipeline.ts)

### Resource System

- Static reference data exposed as MCP resources (servers/mcp-server/src/resources/)
- Resources use URI pattern: `mapbox://resource-name`
- Example: category list at `mapbox://categories` or `mapbox://categories/{language}`

### Skills

- Skills served over the MCP Skills extension (servers/mcp-server/src/skills/) come from mapbox/mapbox-agent-skills, never from this repo
- `servers/mcp-server/agent-skills.json` pins the commit (full SHA) and maps each served skill to the tools it needs
- `npm run fetch-skills` (also run by `prepare` on install and by `npm run build`) generates the gitignored `src/skills/agentSkills.generated.ts`
- To change a skill: edit it in mapbox-agent-skills, then bump `ref` here; tests fail if a skill names a tool this server doesn't have
- `--disable-skills` or `DISABLE_SKILLS=true` turns skills off (for plugins that ship their own copies)

## Essential Workflows

### Development

```bash
pnpm install             # Install dependencies (from the repo root)
cd servers/mcp-server
pnpm test                # Run tests with Vitest
pnpm run build           # Compile TypeScript
pnpm run inspect:build   # Test with MCP inspector
```

### Creating a New Tool

```bash
# From servers/mcp-server.
# Interactive mode (requires TTY - use in terminal):
pnpm exec plop create-tool

# Non-interactive mode (for AI agents, CI, or scripts):
pnpm exec plop create-tool "ToolName" "tool_name_tool"

# Example:
pnpm exec plop create-tool "Search" "search_tool"
# Creates SearchTool in servers/mcp-server/src/tools/search-tool/ with schemas and tests
```

**Note**: When running from AI agents or non-TTY environments (like Claude Code), always use non-interactive mode with command-line arguments to avoid readline errors.

### Pre-commit

- Husky hooks auto-run linting and formatting
- All checks must pass before commit

### Pull Requests

When creating pull requests:

- **Always update servers/mcp-server/CHANGELOG.md** - Document what changed, why, and any breaking changes
- Follow the existing changelog format (check recent entries for examples)
- Add your entry under the "Unreleased" section at the top
- Include the PR number and a brief description of the change

### Release Process

Releases go through the `mcp-server-publisher` workflow with `package_path` set to `servers/mcp-server`, which runs these steps for you. By hand, from `servers/mcp-server`:

```bash
# 1. Bump version in package.json
npm version <new-version> --no-git-tag-version

# 2. Sync version to manifest.json and server.json
npm run sync-manifest

# 3. Prepare CHANGELOG (replaces "Unreleased" with version and date)
npm run changelog:prepare-release <new-version>

# 4. Review changes, then commit and tag
git add package.json manifest.json server.json CHANGELOG.md
git commit -m "Release v<new-version>"
git tag v<new-version>
git push && git push --tags
```

**Important**: The publisher workflow (`mcp-server-publisher`) validates that `package.json` and `server.json` versions match the release version. Skipping the version bump or manifest sync will cause publish failures.

The `changelog:prepare-release` script automatically:

- Replaces "## Unreleased" with "## {version} - {date}"
- Adds a new empty "## Unreleased" section at the top
- Validates version format and CHANGELOG structure

## Important Constraints

- **Dependency Injection**: Tools must accept `httpRequest` parameter for testability
- **No Global Patching**: Use explicit pipelines instead of modifying globals
- **Strict Types**: Avoid `any` - add comment if absolutely necessary
- **Test Mocking**: Never make real network calls in tests

## Documentation

- **Detailed Standards**: See servers/mcp-server/docs/engineering_standards.md for complete guidelines
- **Tracing Setup**: See servers/mcp-server/docs/tracing.md for OpenTelemetry configuration
- **Integration Guides**: See servers/mcp-server/docs/ for Claude Desktop, VS Code, Cursor, and Goose setup
- **Direct Imports**: See servers/mcp-server/docs/importing-tools.md for using tools/resources/prompts in your own applications

## Package Exports

The package provides subpath exports for direct integration without running the MCP server:

- `@mapbox/mcp-server/tools` - Tool classes and pre-configured instances
- `@mapbox/mcp-server/resources` - Resource classes and instances
- `@mapbox/mcp-server/prompts` - Prompt classes and instances
- `@mapbox/mcp-server/utils` - HTTP pipeline utilities (httpRequest, HttpPipeline, policies)

All exports support both ESM and CommonJS via tshy dual builds.
