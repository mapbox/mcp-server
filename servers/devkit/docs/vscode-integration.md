# VS Code Integration

This guide explains how to configure Visual Studio Code for use with the Mapbox MCP DevKit Server.

## Requirements

- [Visual Studio Code](https://code.visualstudio.com/) installed
- GitHub Copilot extension installed and configured
- Mapbox MCP DevKit Server built locally

```sh
# from the mapbox/mcp-server repository root:
# using node
pnpm install
pnpm --filter @mapbox/mcp-devkit-server build

# or alternatively, using docker
docker build -f servers/devkit/Dockerfile -t mapbox-mcp-devkit .
```

## Setup Instructions

### Configure VS Code to use Mapbox MCP DevKit Server

1. Open your VS Code `settings.json` file:
   - **Mac/Linux**: `Cmd+Shift+P` → "Preferences: Open User Settings (JSON)"
   - **Windows**: `Ctrl+Shift+P` → "Preferences: Open User Settings (JSON)"

2. At the top level of the JSON file, add the MCP configuration:
   - **NPM version** (recommended for simplicity)

     ```json
     "mcp": {
       "servers": {
         "MapboxDevKit": {
           "type": "stdio",
           "command": "npx",
           "args": ["-y", "@mapbox/mcp-devkit-server"],
           "env": {
             "MAPBOX_ACCESS_TOKEN": "<YOUR_TOKEN>"
           }
         }
       }
     }
     ```

   - **Docker version** (recommended for isolation)

     ```json
     "mcp": {
       "servers": {
         "MapboxDevKit": {
           "type": "stdio",
           "command": "docker",
           "args": [
             "run",
             "-i",
             "--rm",
             "--env",
             "MAPBOX_ACCESS_TOKEN=<YOUR_TOKEN>",
             "mapbox-mcp-devkit"
           ]
         }
       }
     }
     ```

   - **Node version** (for local development)
     ```json
     "mcp": {
       "servers": {
         "MapboxDevKit": {
           "type": "stdio",
           "command": "node",
           "args": [
             "/absolute/path/to/repo/dist/esm/index.js"
           ],
           "env": {
             "MAPBOX_ACCESS_TOKEN": "<YOUR_TOKEN>"
           }
         }
       }
     }
     ```

3. Save the `settings.json` file.

4. Restart VS Code to apply the changes.

### Verify Installation

After restarting VS Code, you should see "Mapbox DevKit" appear in the GitHub Copilot tools menu or MCP servers list.

## Important Notes

### Token Scopes

Your Mapbox access token must have the appropriate scopes for the tools you want to use. See the [main README](../README.md#tools) for required token scopes per tool.

### Configuration Options

Additional environment variables you can set:

- `OTEL_EXPORTER_OTLP_ENDPOINT` - Enable OpenTelemetry tracing (see [tracing docs](./tracing.md))
- `OTEL_SERVICE_NAME` - Override service name for tracing
- `MAPBOX_API_ENDPOINT` - Override Mapbox API endpoint (advanced)

## Complete Example Configuration

Here's a complete `settings.json` example with the NPM version:

```json
{
  "editor.fontSize": 14,
  "editor.tabSize": 2,
  "mcp": {
    "servers": {
      "MapboxDevKit": {
        "type": "stdio",
        "command": "npx",
        "args": ["-y", "@mapbox/mcp-devkit-server"],
        "env": {
          "MAPBOX_ACCESS_TOKEN": "pk.eyJ1IjoiZXhhbXBsZSIsImEiOiJjbGV4YW1wbGUifQ.example"
        }
      }
    }
  }
}
```

## Troubleshooting

### Server Not Appearing

If the Mapbox DevKit Server doesn't appear in VS Code's MCP servers:

1. **Check GitHub Copilot**: Ensure GitHub Copilot is installed and active
2. **Verify token**: Check that your `MAPBOX_ACCESS_TOKEN` is valid
3. **Docker image**: If using Docker, verify the image exists: `docker images | grep mapbox-mcp-devkit`
4. **Check Output**: Open "Output" panel → Select "MCP" from dropdown to see logs

### Connection Errors / JSON-RPC Parsing Errors

If you see JSON-RPC or parsing errors in the Output panel:

1. **Build fresh**: Run `pnpm build` to ensure you have the latest build
2. **Path verification**: For Node version, verify the path to `dist/esm/index.js` is correct and absolute
3. **Check logs**: Open "Output" panel → Select "MCP" from dropdown to see detailed logs

### Tool Execution Failures

If tools fail to execute:

1. **Token scopes**: Verify your Mapbox token has the required scopes (see [README](../README.md))
2. **Rate limits**: Check if you're hitting API rate limits (429 errors)
3. **Verbose errors**: Add `"VERBOSE_ERRORS": "true"` to the env config for detailed error messages
4. **Network**: Ensure you can reach `api.mapbox.com` from your network

## Example Usage

Once configured, you can use natural language in GitHub Copilot Chat to interact with Mapbox tools:

```
@MapboxDevKit list all my Mapbox styles
```

```
@MapboxDevKit show me the bounding box for Tokyo, Japan
```

```
@MapboxDevKit convert these coordinates to lat/lng: -122.4194, 37.7749
```

```
@MapboxDevKit create a new Mapbox style called 'dark-mode-map'
```

See the [README](../README.md#example-prompts) for more example prompts and available tools.

## Additional Resources

- [VS Code MCP Documentation](https://code.visualstudio.com/docs/copilot/mcp)
- [GitHub Copilot Documentation](https://docs.github.com/en/copilot)
- [Mapbox Token Scopes](https://docs.mapbox.com/api/overview/#access-tokens-and-token-scopes)
- [OpenTelemetry Tracing Guide](./tracing.md)
