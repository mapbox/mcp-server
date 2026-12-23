# Mapbox MCP Server

[![npm version](https://img.shields.io/npm/v/@mapbox/mcp-server)](https://www.npmjs.com/package/@mapbox/mcp-server)

Node.js server implementing Model Context Protocol (MCP) for Mapbox APIs.

## Unlock Geospatial Intelligence for Your AI Applications

The Mapbox MCP Server transforms any AI agent or application into a geospatially-aware system by providing seamless access to Mapbox's comprehensive location intelligence platform. With this server, your AI can understand and reason about places, navigate the physical world, and access rich geospatial data including:

- **Global geocoding** to convert addresses and place names to coordinates and vice versa
- **Points of interest (POI) search** across millions of businesses, landmarks, and places worldwide
- **Multi-modal routing** for driving, walking, and cycling with real-time traffic
- **Travel time matrices** to analyze accessibility and optimize logistics
- **Route optimization** to find the optimal visiting order for multiple stops (traveling salesman problem)
- **Map matching** to snap GPS traces to the road network for clean route visualization
- **Isochrone generation** to visualize areas reachable within specific time or distance constraints
- **Live, interactive map rendering** (`render_map_tool`) to display routes, search results, and your own custom GeoJSON on a real Mapbox GL JS map directly inside the chat
- **Static map images** to create visual representations of locations, routes, and geographic data
- **Offline geospatial calculations** for distance, area, bearing, buffers, and spatial analysis without requiring API calls

Whether you're building an AI travel assistant, logistics optimizer, location-based recommender, or any application that needs to understand "where", the Mapbox MCP Server provides the spatial intelligence to make it possible. You can also enable it on popular clients like Claude Desktop and VS Code. See below for details

![Mapbox MCP Server Demo](./assets/mapbox_mcp_server.gif)

# Usage

**A Mapbox access token is required to use this MCP server.**

## Hosted MCP Endpoint

For quick access, you can use our hosted MCP endpoint:

**Endpoint**: https://mcp.mapbox.com/mcp

For detailed setup instructions for different clients and API usage, see the [Hosted MCP Server Guide](./docs/hosted-mcp-guide.md).

To get a Mapbox access token:

1. Sign up for a free Mapbox account at [mapbox.com/signup](https://www.mapbox.com/signup/)
2. Navigate to your [Account page](https://account.mapbox.com/)
3. Create a new token or use the default public token

For more information about Mapbox access tokens, see the [Mapbox documentation on access tokens](https://docs.mapbox.com/help/dive-deeper/access-tokens/).

## Integration Guides

For detailed setup instructions for different integrations, refer to the following guides:

- [Claude Desktop Setup](./docs/claude-desktop-setup.md) - Instructions for configuring Claude Desktop to work with this MCP server
- [Goose Setup](./docs/goose-setup.md) - Setting up Goose AI agent framework
- [VS Code Setup](./docs/vscode-setup.md) - Setting up a development environment in Visual Studio Code
- [Cursor AI IDE Setup](./docs/cursor-setup.md) - Setting up a development environment in Cursor AI IDE
- [Smolagents Integration](./docs/using-mcp-with-smolagents/README.md) - Example showing how to connect Smolagents AI agents to Mapbox's tools
- **[Importing Tools Directly](./docs/importing-tools.md)** - Use Mapbox tools in your own applications without running the MCP server
- **[`render_map_tool` Guide](./docs/render-map-tool.md)** - The map visualization primitive: full payload schema and how to render your own data standalone, without any other Mapbox tool
- **[Elicitations](./docs/elicitations.md)** - How `search_and_geocode_tool` and `directions_tool` ask the user to disambiguate results or pick a route, and how they fall back gracefully when the client doesn't support it

## Example Prompts

Try these prompts with Claude Desktop or other MCP clients after setup:

### Location Grounding

For coordinate-first queries — _"what's near me"_, _"what neighborhood is this"_, _"what's reachable in N minutes"_ — use `ground_location_tool`. It composes reverse geocoding, category search, and isochrone in a single call, adaptively choosing the right strategy based on the query, and returns typed records (names, addresses, coordinates, distances, reachability polygons) with citations.

Each of the four prompts below exercises a different strategy in one tool call:

- **Neighborhood** — _"What neighborhood is 47.6097, -122.3408, and what's around me?"_
- **POI** — _"Coffee shops within a 10-minute walk of 40.7580, -73.9855"_
- **Region** — _"What can I reach in a 15-minute walk from 37.7749, -122.4194?"_
- **Routing** — _"Closest routable point to drop someone off at 34.0522, -118.2437"_

### Location Discovery

- "Find coffee shops within walking distance of the Empire State Building"
- "I want to go from Seattle to Portland, is there a Starbucks along the way?"
- "Show me gas stations along the route from Boston to New York"
- "What restaurants are near Times Square?"

### Navigation & Travel

- "Get driving directions from LAX to Hollywood with current traffic"
- "How long would it take to walk from Central Park to Times Square?"
- "How much climbing is on a bike ride from the Ferry Building to Twin Peaks?"
- "Calculate travel time from my hotel (Four Seasons) to JFK Airport by taxi during rush hour"

### Visualization & Maps

- "Using the Mapbox map render tool, show me directions from the Golden Gate Bridge to Union Square in San Francisco" — renders a live, interactive route on a real Mapbox map
- "Create a map image showing the route from Golden Gate Bridge to Fisherman's Wharf with markers at both locations"
- "Show me a satellite view of Manhattan with key landmarks marked"
- "Generate a map highlighting all Starbucks locations within a mile of downtown Seattle"
- "Show a fill polygon over these coordinates: [...], with a marker labeled 'Warehouse' at [...]" — renders your own GeoJSON directly via `render_map_tool`, no other Mapbox tool needed

### Analysis & Planning

- "Show me areas reachable within 30 minutes of downtown Portland by car"
- "Calculate a travel time matrix between these 3 hotel locations (Marriott, Sheraton and Hilton) and the convention center in Denver"
- "Find the optimal route visiting these 3 tourist attractions (Golden Gate, Musical Stairs and Fisherman's Wharf) in San Francisco"
- "Optimize a delivery route for these 8 addresses: [list of addresses]"

### GPS & Route Matching

- "Clean up this GPS trace and show the actual route on roads: [list of coordinates with timestamps]"
- "Snap this recorded bicycle ride to the cycling network: [GPS coordinates]"
- "Match this driving route to the road network and show traffic congestion levels"

### Offline Geospatial Calculations

- "What's the distance in miles between these two coordinates?"
- "Calculate the area of this polygon in square kilometers"
- "Is the point at 37.7749°N, 122.4194°W inside this service area polygon?"
- "What's the bearing from San Francisco to New York?"
- "Find the midpoint between London and Paris"
- "Create a 5-mile buffer zone around this location"
- "Calculate the centroid of this neighborhood boundary"
- "What's the bounding box for these route coordinates?"
- "Simplify this complex polygon to reduce the number of points"

### Tips for Better Results

- Be specific about locations (use full addresses or landmark names)
- Specify your preferred travel method (driving, walking, cycling)
- Include time constraints when relevant ("during rush hour", "at 3 PM")
- Ask for specific output formats when needed ("as a map image", "in JSON format")

> **Detailed examples:** See [examples/search-along-route.md](./examples/search-along-route.md) for comprehensive examples of the search-along-route prompt with different use cases and MCP Inspector testing instructions.

## Resources

The MCP server exposes static reference data as **MCP resources**. Resources provide read-only access to data that clients can reference directly without making tool calls.

### Available Resources

#### Mapbox Categories Resource

**URI Pattern**: `mapbox://categories` or `mapbox://categories/{language}`

Access the complete list of available category IDs for use with the category search tool. Categories can be used to filter search results by type (e.g., "restaurant", "hotel", "gas_station").

**Examples**:

- `mapbox://categories` - Default (English) category list
- `mapbox://categories/ja` - Japanese category names
- `mapbox://categories/es` - Spanish category names

**Accessing Resources**:

- **Clients with native MCP resource support**: Use the `resources/read` MCP protocol method
- **Clients without resource support**: Use the `resource_reader_tool` with the resource URI

## Skills

The server also serves **skills**: workflow instructions a client can load when a task calls for them, over the [MCP Skills extension](https://modelcontextprotocol.io/extensions/skills/overview) (`io.modelcontextprotocol/skills`). Each one is a `SKILL.md` at `skill://<name>/SKILL.md`, listed by `skills/list`.

- **`mapbox-map-display`**: showing tool results with `render_map_tool`, combining several results on one map, hand-placed markers, and when a static image is right instead.
- **`mapbox-reachability-analysis`**: finding places within a travel time or distance (coffee within a 10 minute walk) and mapping them with the reachable area.
- **`mapbox-location-grounding`**: answering location questions from live Mapbox data with citations, instead of from training data.
- **`mapbox-search-patterns`**: choosing the right search tool and parameters for geocoding and POI search.

The skills come from [mapbox/mapbox-agent-skills](https://github.com/mapbox/mapbox-agent-skills), the same skills you can install in Claude Code, Cursor and other assistants. `agent-skills.json` pins the commit and lists which skills this server serves; they're bundled into the package at build time, so nothing is fetched at runtime.

A skill is only served when all the tools it uses are enabled. Client support is still early: ChatGPT imports skills when an app is submitted, and fast-agent and MCP Inspector can read them. Clients without support can still read the `skill://` files as ordinary resources.

To turn skills off, for example when a plugin already ships its own copies of the same skills, start the server with `--disable-skills` or set `DISABLE_SKILLS=true`.

## Rich Map Previews (`render_map_tool`)

Every geospatial tool in this server (directions, isochrone, search, and more) can display its result as a live, interactive Mapbox GL JS map via **`render_map_tool`** — the server's single visualization primitive. It renders through the **MCP Apps** protocol (`@modelcontextprotocol/ext-apps`) as a self-contained HTML panel directly inside the chat, with a Fullscreen toggle, in supported clients:

- **Claude Desktop** ✅
- **VS Code with GitHub Copilot** ✅
- **Claude Code** ✅
- **[Goose](https://github.com/block/goose)** ✅

**You don't need any of this server's other tools to use it.** `render_map_tool` also accepts hand-composed GeoJSON directly — your own polygons, markers, and routes — with no dependency on `directions_tool`, `isochrone_tool`, or any other Mapbox API call. See **[the full `render_map_tool` guide](./docs/render-map-tool.md)** for the payload schema and a complete standalone example.

If you need a guaranteed static image in clients without MCP Apps support, use `static_map_image_tool` instead — it returns a base64-encoded PNG/JPEG that every client can display.

#### A map next to the chat in ChatGPT

In ChatGPT, `render_map_tool` maps open as a tab next to the chat and stay open. You can also open an empty map from "+" → "More tools" → **Mapbox Map**. The map shares its view and the selected place (a pin, a search result, or a base map label such as a shop or a neighborhood) with the conversation, and in ChatGPT Desktop it registers WebMCP tools (`redraw_map`, `search_map`, `add_places`, `move_map`, `read_map`) so the model draws on the open map instead of opening another. On the web, a follow-up opens another map. Hosts without the [OpenAI MCP Extensions](https://developers.openai.com/plugins/build/extensions) ignore all of this.

#### CLIENT_NEEDS_RESOURCE_FALLBACK

**Resource Fallback Tools (Opt-In for Non-Compliant Clients)**

Resources are a core MCP feature supported by most clients (Claude Desktop, VS Code, MCP Inspector, etc.). However, some clients (like smolagents) don't support resources at all. For these clients, the server can provide "resource fallback tools" that deliver the same content as resources but via tool calls.

**Fallback Tools:**

- `resource_reader_tool` - Generic fallback for reading any resource by URI
- `category_list_tool` - Provides access to category list (mapbox://categories)

**By default, these tools are NOT included** (assumes your client supports resources). If your client doesn't support resources, enable the fallback tools:

```bash
export CLIENT_NEEDS_RESOURCE_FALLBACK=true
```

**When to set this:**

- ✅ Set to `true` if using smolagents or other clients without resource support
- ❌ Leave unset (default) if using Claude Desktop, VS Code, MCP Inspector, or any resource-capable client
- ❌ Leave unset if unsure (most clients support resources)

## Tools

### Utility Tools

#### Resource Reader Tool

Provides access to MCP resources for clients that don't support the native MCP resource API. Use this tool to read resources like the category list.

**Parameters**:

- `uri`: The resource URI to read (e.g., `mapbox://categories`, `mapbox://categories/ja`)

**Example Usage**:

- Read default categories: `{"uri": "mapbox://categories"}`
- Read Japanese categories: `{"uri": "mapbox://categories/ja"}`

**Note**: If your MCP client supports native resources, prefer using the resource API directly for better performance.

### Offline Geospatial Tools

These tools perform geospatial calculations completely offline without requiring Mapbox API calls. They use [Turf.js](https://turfjs.org/) for accurate geographic computations and work anywhere, even without internet connectivity.

#### Distance Tool

Calculate the distance between two geographic coordinates using the Haversine formula.

**Features**:

- Supports multiple units: kilometers, miles, meters, feet, nautical miles
- Accurate great-circle distance calculation
- No API calls required

**Example Usage**: "What's the distance between San Francisco (37.7749°N, 122.4194°W) and New York (40.7128°N, 74.0060°W)?"

#### Points Within Polygon Tool

Test one or more points against a polygon or multipolygon, returning only those inside. Handles a single point or a batch in one call.

**Features**:

- Works with complex polygons including holes
- Supports multipolygons
- Batch-tests any number of points in one call
- Useful for geofencing, delivery zone validation, and customer segmentation

**Example Usage**: "Which of these delivery addresses are inside our service area?"

#### Destination Tool

Calculate a destination point given a starting point, bearing, and distance using geodesic (great-circle) offset.

**Features**:

- Straight-line offset, not a routed path
- Useful for "find a point 5km north of X" or constructing search offsets
- No API calls required

**Example Usage**: "What's the point 10km northeast of the Space Needle?"

#### Bearing Tool

Calculate the compass direction (bearing) from one coordinate to another.

**Features**:

- Returns bearing in degrees (0-360°)
- Provides cardinal direction (N, NE, E, SE, S, SW, W, NW)
- Useful for navigation and directional queries

**Example Usage**: "What direction should I head to go from here to the airport?"

#### Midpoint Tool

Find the geographic midpoint between two coordinates along the great circle path.

**Features**:

- Calculates true midpoint on Earth's curved surface
- Useful for meeting point suggestions
- Handles long-distance calculations correctly

**Example Usage**: "What's halfway between San Francisco and New York?"

#### Centroid Tool

Calculate the geometric center (centroid) of a polygon or multipolygon.

**Features**:

- Works with complex shapes
- Returns arithmetic mean of all points
- Useful for placing labels or markers

**Example Usage**: "Where should I place a marker for this neighborhood boundary?"

#### Area Tool

Calculate the area of a polygon.

**Features**:

- Supports multiple units: square meters, square kilometers, acres, hectares, square miles, square feet
- Accurate area calculation on Earth's surface
- Works with polygons of any size

**Example Usage**: "What's the area of this park in acres?"

#### Bounding Box Tool

Calculate the minimum bounding box (bbox) that contains a geometry.

**Features**:

- Works with points, lines, polygons, and multipolygons
- Returns [minLongitude, minLatitude, maxLongitude, maxLatitude]
- Useful for viewport calculations and spatial indexing

**Example Usage**: "What's the bounding box for this route?"

#### Buffer Tool

Create a buffer zone (polygon) around a point, line, or polygon.

**Features**:

- Supports multiple distance units
- Creates circular buffers around points
- Useful for proximity analysis and creating zones of influence

**Example Usage**: "Show me a 5km buffer zone around this location"

#### Simplify Tool

Reduce the number of vertices in a line or polygon using the Douglas-Peucker algorithm.

**Features**:

- Configurable tolerance for detail level
- Preserves overall shape while reducing complexity
- Useful for reducing file sizes and improving rendering performance
- Option to maintain topology (prevent self-intersections)

**Example Usage**: "Simplify this complex boundary to reduce the number of points"

#### Length Tool

Measure the total length of a line defined by a series of coordinates.

**Features**:

- Supports kilometers, miles, meters, and feet
- Useful for measuring a drawn route, path, or boundary without a routing API call

**Example Usage**: "How long is this hiking trail?"

#### Convex Tool

Compute the convex hull of a set of points — the smallest convex polygon containing all of them.

**Features**:

- Useful for bounding-area analysis or estimating coverage area
- Works offline without API calls

**Example Usage**: "What's the smallest polygon that contains all of these store locations?"

#### Nearest Point Tool

Find the nearest point in a collection to a given target point.

**Features**:

- More efficient than calling `distance_tool` for each candidate and sorting
- Useful for finding the closest store, stop, or landmark to a location

**Example Usage**: "Which of these stores is closest to my current location?"

#### Nearest Point on Line Tool

Snap a point to the nearest position on a line or route, returning that point and the distance to it.

**Features**:

- Useful for "which point on this route is closest to my location?" or map-matching without an API call

**Example Usage**: "Where on this hiking trail am I closest to right now?"

#### Union, Intersect, and Difference Tools

Combine or compare two or more polygons — `union_tool` merges them into one geometry, `intersect_tool` finds the area they share, and `difference_tool` subtracts one from another.

**Features**:

- Useful for combining service areas, finding coverage overlap, or computing exclusion zones (e.g. "what's covered by zone A but not zone B?")
- Works entirely offline — no API calls required
- Each returns a `render_map_tool` reference so the result can be visualized directly

**Example Usage**: "Combine these two delivery zones into one coverage area" / "Where do these two isochrones overlap?" / "What part of this service area isn't covered by our 15-minute isochrone?"

### Mapbox API Tools

#### Category List Tool (Deprecated)

**⚠️ Deprecated**: Use the `resource_reader_tool` with URI `mapbox://categories` instead, or access the `mapbox://categories` resource directly if your client supports MCP resources.

This tool is maintained for backward compatibility with clients that don't support MCP resources or the resource_reader_tool.

#### Matrix Tool

Calculates travel times and distances between multiple points using [Mapbox Matrix API](https://www.mapbox.com/matrix-api). Features include:

- Efficient one-to-many, many-to-one or many-to-many routing calculations
- Support for different travel profiles (driving-traffic, driving, walking, cycling)
- Departure time specification for traffic-aware calculations
- Route summarization with distance and duration metrics
- Control approach (curb/unrestricted) and range of allowed departure bearings

#### Static image tool

Generates static map images using the [Mapbox static image API](https://docs.mapbox.com/api/maps/static-images/). Features include:

- Custom map styles (streets, outdoors, satellite, etc.)
- Adjustable image dimensions and zoom levels
- Support for multiple markers with custom colors and labels
- Overlay options including polylines and polygons
- Auto-fitting to specified coordinates

#### Category search tool

Performs a category search using the [Mapbox Search Box category search API](https://docs.mapbox.com/api/search/search-box/#category-search). Features include:

- Search for points of interest by category (restaurants, hotels, gas stations, etc.)
- Filtering by geographic proximity
- Customizable result limits
- Rich metadata for each result
- Support for multiple languages

#### Reverse geocoding tool

Performs reverse geocoding using the [Mapbox geocoding V6 API](https://docs.mapbox.com/api/search/geocoding/#reverse-geocoding). Features include:

- Convert geographic coordinates to human-readable addresses
- Customizable levels of detail (street, neighborhood, city, etc.)
- Results filtering by type (address, poi, neighborhood, etc.)
- Support for multiple languages
- Rich location context information

#### Ground location tool

Answers "what's near this coordinate" questions in a single call — place name, nearby points of interest, and travel-time reachability — sourced from live Mapbox data with citations. Use this instead of chaining `reverse_geocode_tool` with a web search.

**Features**:

- Classifies the query (routing, neighborhood context, POI search, or region/reachability) and fetches only the relevant data
- Nearby POI search by category, when requested
- Travel-time reachability summary (isochrone-based)
- Returns a `render_map_tool` reference with the grounded location and nearby POIs plotted

**Example Usage**: "What neighborhood is this coordinate in, and are there any coffee shops nearby?"

#### Place details tool

Retrieves detailed information about a specific place using its Mapbox ID — photos, opening hours, ratings, phone numbers, and website URLs. Use after `search_and_geocode_tool`, `category_search_tool`, or `reverse_geocode_tool` to get more detail on a specific result.

**Example Usage**: "Tell me more about that first coffee shop result — hours, phone number, and website"

#### Directions tool

Fetches routing directions using the [Mapbox Directions API](https://docs.mapbox.com/api/navigation/directions/). Features include:

- Support for different routing profiles: driving (with live traffic or typical), walking, and cycling
- Route from multiple waypoints (2-25 coordinate pairs)
- Alternative routes option
- Route annotations (distance, duration, speed, congestion)
- Scheduling options:
  - Future departure time (`depart_at`) for driving and driving-traffic profiles
  - Desired arrival time (`arrive_by`) for driving profile only
- Profile-specific optimizations:
  - Driving: vehicle dimension constraints (height, width, weight)
- Exclusion options for routing:
  - Common exclusions: ferry routes, cash-only tolls
  - Driving-specific exclusions: tolls, motorways, unpaved roads, tunnels, country borders, state borders
  - Custom point exclusions (up to 50 geographic points to avoid)
- GeoJSON geometry output format

#### Isochrone tool

Computes areas that are reachable within a specified amount of times from a location using [Mapbox Isochrone API](https://docs.mapbox.com/api/navigation/isochrone/). Features include:

- Support for different travel profiles (driving, walking, cycling)
- Customizable travel times or distances
- Multiple contour generation (e.g., 15, 30, 45 minute ranges)
- Optional departure or arrival time specification
- Color customization for visualization

#### Search and geocode tool

Uses the [Mapbox Search Box Text Search API](https://docs.mapbox.com/api/search/search-box/#search-request) endpoint to power searching for and geocoding POIs, addresses, places, and any other types supported by that API.
This tool consolidates the functionality that was previously provided by the ForwardGeocodeTool and PoiSearchTool (from earlier versions of this MCP server) into a single tool.

#### Map matching tool

Snaps GPS traces to the road network using the [Mapbox Map Matching API](https://docs.mapbox.com/api/navigation/map-matching/). Features include:

- Convert noisy GPS traces to clean routes on the road network
- Support for different travel profiles (driving, driving-traffic, walking, cycling)
- Handle up to 100 coordinate pairs per request
- Optional timestamps for improved accuracy based on speed
- Configurable snap radiuses for different GPS quality levels
- Route annotations (speed limits, distance, duration, traffic congestion)
- Multiple geometry output formats (GeoJSON, polyline)

**Example Usage**: "Clean up this GPS trace and snap it to roads: [coordinates with timestamps]"

#### Optimization tool

Finds the optimal route through multiple locations using the [Mapbox Optimization API](https://docs.mapbox.com/api/navigation/optimization/). Features include:

- Solve traveling salesman problem (TSP) for 2-12 locations
- Support for different travel profiles (driving, driving-traffic, walking, cycling)
- Flexible start and end point configuration
- Roundtrip or one-way trip optimization
- Turn-by-turn navigation instructions (optional)
- Route annotations (distance, duration, speed)
- Multiple geometry output formats (GeoJSON, polyline)

**Example Usage**: "Find the optimal route to visit these 5 stops: [list of addresses or coordinates]"

**Note**: A V2 API with advanced features (time windows, capacity constraints, multiple vehicles) is available but requires beta access. The V2 implementation is included in the codebase but not registered by default.

#### Elevation tool

Gets ground elevation from Mapbox's terrain data ([Mapbox Terrain-DEM v1](https://docs.mapbox.com/data/tilesets/reference/mapbox-terrain-dem-v1/)). Give it up to 25 places for the height above sea level of each, or a line for:

- Total climb and descent
- The highest and lowest points, and how far along the line they are
- An elevation profile of up to 50 points

The line can be a `path` of coordinates, or the `route_ref` from a `directions_tool` or `map_matching_tool` result, which the tool turns back into the full route itself. The server reads the terrain tiles and decodes each pixel's height, so values aren't rounded to contour steps the way Tilequery's Terrain v2 contours are. Points along a line share tiles, and long lines are read at a coarser zoom so a call stays under 50 tile requests; `resolution_m` in the result says how coarse. Swings under 2 m don't count toward climb or descent, so DEM noise on flat ground doesn't add up. Heights are of the ground, not of buildings or bridges. The result includes a map ref with the line and its high and low points.

**Example Usage**: "How hilly is the bike route from the Ferry Building to Twin Peaks?" or "How high is Longs Peak?"

#### Feedback tool

Sends a user's feedback about the app or agent to its developer, through the [Mapbox Feedback API](https://docs.mapbox.com/api/feedback/) (Public Preview). It's filed under the account that owns the access token, so when you build an app or agent on this server with your own token, your users' feedback lands in the same feed as your apps' Feedback Agent reports, and you review it in Feedback Explorer. It does not report problems to Mapbox. Like [Feedback Agent](https://docs.mapbox.com/android/navigation/guides/feedback-agent/), it's for anything about your product that helps you understand what users need, for example:

- A place that has closed, has wrong details, or sits on the wrong spot
- A place or address that can't be found
- A closed road, a wrong speed limit, or traffic shown wrong
- A route with an illegal turn or entrance, or no route at all
- Something about the app itself, such as a bug or a suggestion (`application_issue`)

It sends the feedback text, a category and the location, and returns the item's id and status. The location is optional, for feedback that isn't about a place; the API requires one, so the tool sends 0, 0, as the Feedback API team recommends for now. Nothing is sent without the user's go-ahead: clients that support elicitation show a confirmation prompt first, and the tool description asks the model to confirm in chat everywhere else.

The Feedback API is free during Public Preview. At General Availability, Feedback Agent charges $0.02 per feedback item. To avoid filing the same problem twice, before sending the tool checks the account's own reports from the last 30 days. If one in the same category within 50 m is still awaiting review (feedback without a location isn't checked), it returns that report instead of sending a new one. The Feedback API only lists the account's own reports, so this can't catch reports from other accounts. `send_anyway: true` skips the check when the user says theirs is a different problem.

**Requirements**: the access token needs the `user-feedback:write` scope to send, and `user-feedback:read` for the duplicate check. Without the write scope the tool returns an error saying so. Without the read scope it sends without checking and says so in its result. To leave the tool out, start the server with `--disable-tools feedback_tool`.

**Example Usage**: "Blue Bottle on Mint St closed last year, can you send that as feedback?"

#### Report tool

Sends feedback about the Mapbox MCP server itself to the Mapbox team that builds it: a bug, a tool that gave a wrong or confusing result, a missing capability or a suggestion. It's filed under Mapbox's own account, not yours, so it needs no extra token scope, and it can't be read back or withdrawn afterward. It isn't for reporting wrong map, place or routing data.

The server adds its version, the client's name and version, and the tool the feedback is about to the end of the text. Nothing is sent without the user's go-ahead: clients that support elicitation show a confirmation prompt first, and the tool description asks the model to confirm in chat everywhere else.

It uses the endpoint the Feedback API team added for the [Mapbox CLI](https://github.com/mapbox/mapbox-cli)'s `mapbox report` command. To leave the tool out, start the server with `--disable-tools report_tool`.

**Example Usage**: "The map didn't draw any of my isochrones. Can you let the Mapbox MCP team know?"

#### List public tokens tool

Lists the account's public (`pk.`) access tokens, for an agent building a web page or app outside the chat that loads Mapbox GL JS or calls Mapbox APIs from the browser. In the chat, `render_map_tool` needs no token. Each token comes with its name, whether it's the default, its URL restrictions and its scopes.

Pass `site_url` (where the page will run) and the tool recommends a token restricted to that URL when the account has one. Otherwise it recommends the default public token and says that a published site should use a URL-restricted token instead, with a link to create one. Anyone who copies an unrestricted public token can use it, and the usage bills to the account.

It never returns secret or temporary tokens, and it can't create tokens (that needs `tokens:write`; the [DevKit server](https://github.com/mapbox/mcp-devkit-server)'s `create_token_tool` does it).

**Requirements**: listing needs the `tokens:read` scope, the same one the in-chat map already uses to find the default public token. With a `pk.` access token, or when listing fails on the server's own `MAPBOX_ACCESS_TOKEN` and `MAPBOX_PUBLIC_TOKEN` is set, it returns that token instead. A caller with its own bearer token (the hosted server) never gets `MAPBOX_PUBLIC_TOKEN`, and a token restricted to other URLs is never recommended. To leave the tool out, start the server with `--disable-tools list_public_tokens_tool`.

**Example Usage**: "Build me a single-page site that shows our three store locations on a Mapbox map."

#### Datasource tools

Query the user's own data, uploaded to Mapbox as datasources (for example through Data Workbench), with the [Spatial Query API](https://docs.mapbox.com/api/maps/spatial-query/):

- `list_datasources_tool` lists the account's datasources with their names, a page at a time.
- `get_datasource_tool` describes one: its feature count, bounding box, geometry types, and each property's type, range and most common values, so a filter uses real property names and values.
- `query_datasource_tool` finds the features in a bounding box or geometry, or closest to one, optionally filtered on their properties. By default it returns a summary sized for a model's context: how many matched, stats over them, and a sample of up to 50 with a representative location each. With `raw: true` it returns the GeoJSON itself, up to 100 KB. It returns the API's errors whole, since they name the valid properties.

**Requirements**: `get_datasource_tool` and `query_datasource_tool` need the `datasources:read` scope, which default public tokens have. `list_datasources_tool` needs `datasources:list` and `datasources:read`; only secret tokens can have `datasources:list`.

**Example Usage**: "Which of my store locations are within 5 km of downtown Denver?"

#### Datasource upload tools

Upload the user's data to Mapbox as a datasource with the Datasources API:

- `upload_datasource_tool` creates a datasource (`mode: "create"`), adds features to one (`"append"`), or replaces its features (`"overwrite"`). It takes the data as an inline GeoJSON FeatureCollection, or, only when the server runs locally over stdio on its own access token, as the path to a local file: GeoJSON, line-delimited or gzip-compressed GeoJSON, KML, GPX, FlatGeobuf and other common formats, up to 300 MB. Sending counts against the call's 45 seconds; if a file doesn't finish sending in time, the tool says nothing was uploaded. Ingestion runs in the background, so the tool waits for it until `wait_seconds` (default 20, at most 45) after the call started, sending time included, and returns the upload's status, the version it produced, and any features that were dropped or changed on the way in.
- `get_datasource_upload_tool` checks on an upload that was still being ingested when `upload_datasource_tool` returned.
- `restore_datasource_version_tool` makes a datasource serve an earlier version again. It takes the version to restore: one the user names, or one an earlier result reported. A completed upload reports the version it was built on as `parent_version`, and a restore reports the version it replaced, so either can be reversed. No tool steps back through a datasource's history, which takes one request per version.

**Requirements**: `upload_datasource_tool` needs the `datasources:write` and `datasources:read` scopes, as does `restore_datasource_version_tool`. `get_datasource_upload_tool` needs `datasources:read`.

**Example Usage**: "Save these five store locations as a datasource called stores." / "Undo that last upload."

#### Tileset tools

Turn the user's datasources into vector tilesets that maps and styles draw, with the Tilesets API v2:

- `list_tilesets_tool` lists the account's tilesets, with the version maps show and whether a tileset has unpublished changes.
- `get_tileset_tool` shows the recipe, the version maps show and the latest publish job. It checks the ten most recent jobs and reports the oldest unfinished one as `running_job_id`. If the jobs request fails, the tool still returns the tileset and recipe. It sets `running_job_unknown` when the check fails or an older publish may still be running. In either case, check the job history before publishing again.
- `create_tileset_tool` creates a tileset from datasources, one layer each with optional zoom range (default 0–12, as in Data Workbench), or from a full MTS recipe. Its layers follow the datasources' `main` branch, so a later publish picks up their changes, including edits made in Data Workbench. If the outcome is unclear or the ID already exists, check that ID with `get_tileset_tool` before trying again or choosing another ID.
- `update_tileset_recipe_tool` replaces a tileset's recipe by default. Use `add: true` to add datasources as new layers and keep the rest. Each server process rejects overlapping updates to the same tileset. Retry after the current update finishes. If the write outcome is unknown, check the recipe with `get_tileset_tool` before retrying.
- `publish_tileset_tool` quotes compute usage in processing units (CU) and asks the user to approve the cost. Actual charges depend on the account's [pricing plan](https://www.mapbox.com/pricing#data) and [usage](https://console.mapbox.com/account/statistics/). The quote warns about running publishes. If the user approves in the app, the tool starts the publish and returns the job status. If the form is unavailable, fails or times out, the tool returns a `quote_id` and publishes nothing. After the user approves in chat, call again with that ID. The API checks the quote still matches the recipe and data. This second call waits up to `wait_seconds` (default 20, maximum 45) for the job.
- `get_tileset_job_tool` checks a publish job by ID. Use the `job_id` from a publish or the `running_job_id` from a quote or `get_tileset_tool`.
- `delete_tileset_tool` deletes a tileset only after confirmation, stopping its hosting charge. If the server can't determine the client's capabilities, it stops without issuing or accepting a confirmation ID. Clients with form support must approve in the app. A failed or timed-out form stops the request without issuing a confirmation ID. Only clients without form support receive a single-use `confirmation_id`. Name the tileset in chat and ask the user to confirm. Only after approval, call again with that ID within five minutes using the same access token. Both calls must reach the same process unless the server [shares confirmations across instances](https://github.com/mapbox/mcp-server/blob/main/servers/mcp-server/docs/importing-tools.md#sharing-delete-confirmations-across-instances). Declining or cancelling ends the request without a chat prompt. If the delete outcome is unknown, check the tileset with `get_tileset_tool` before retrying.

In-app approval and the request to publish or delete share a 45-second limit from the start of the tool call. Time spent getting a publish quote counts toward that limit. A late approval cannot start a publish or delete.

For vector tilesets in production, results can link to [Data Workbench](https://docs.mapbox.com/console-tools/data-workbench/) to preview changes, edit features or the recipe, and check the Jobs tab. If the outcome of a publish request is unclear, use `get_tileset_tool` to check the latest job and any running publish before trying again.

**Requirements**: listing needs `tilesets:list`. Reading a tileset or job, and quoting, need `tilesets:read` and `datasources:read`. Creating, changing the recipe, publishing and deleting need `tilesets:write` and `datasources:read`; adding layers to a recipe also needs `tilesets:read`.

**Example Usage**: "Make a tileset from my stores datasource and publish it."

# Development

The repo is a [pnpm](https://pnpm.io) workspace, and this server is the package in `servers/mcp-server/`. Run `pnpm install` from the repo root, then the commands below from `servers/mcp-server/`.

## Inspecting server

### Using Node.js

```sh
# Run the built image
pnpm run inspect:build
```

### Using Docker

```sh
# Build the Docker image (from the repo root)
docker build -t mapbox-mcp-server .

# Run and inspect the server
npx @modelcontextprotocol/inspector docker run -i --rm --env MAPBOX_ACCESS_TOKEN="YOUR_TOKEN" mapbox-mcp-server
```

## Create new tool

```sh
pnpm exec plop create-tool
# provide tool name without suffix (e.g. Search)
```

## Releasing a New Version

Releases go through the `mcp-server-publisher` workflow with `package_path` set to `servers/mcp-server`, which runs these steps. By hand, from `servers/mcp-server/`:

```sh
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

**Important**: The publisher workflow validates that `package.json` and `server.json` versions match the release version. Skipping the version bump or manifest sync will cause publish failures.

## OpenTelemetry Tracing

This MCP server includes comprehensive OpenTelemetry tracing for production observability:

### Quick Demo

```sh
# 1. Copy the example configuration
cp .env.example .env

# 2. Edit .env to add your MAPBOX_ACCESS_TOKEN and configure tracing

# 3. Start Jaeger for local development
npm run tracing:jaeger:start

# 4. Run the server (it will automatically use .env configuration)
npm run inspect:build

# 5. View traces at http://localhost:16686

# 6. Stop Jaeger when done
npm run tracing:jaeger:stop
```

**Note:** The server automatically loads configuration from your `.env` file at startup. The `.env.example` file includes configuration examples for multiple observability platforms.

### Supported Observability Platforms

Configuration examples included in `.env.example` for:

**Cloud Providers:**

- ☁️ AWS X-Ray
- ☁️ Azure Monitor (Application Insights)
- ☁️ Google Cloud Trace

**SaaS Platforms:**

- 📊 Datadog
- 📊 New Relic
- 📊 Honeycomb
- 📊 Any OTLP-compatible backend

### Production Configuration

See [docs/tracing.md](./docs/tracing.md) for complete setup instructions including:

- 🔧 Platform-specific configuration guides
- 📊 Authentication and endpoint setup
- 🎯 Custom trace attributes and context
- 🚀 Performance optimization (minimal overhead)
- 🔍 Troubleshooting and debugging

**Tracing Features:**

- ✅ Configuration loading tracing (.env file loading)
- ✅ Automatic tool execution tracing
- ✅ HTTP request instrumentation with CloudFront correlation IDs
- ✅ Configurable exporters (console, OTLP)
- ✅ Security-conscious (data protection, JWT validation)
- ✅ Production-ready (<1% CPU overhead)

## Contributing

We welcome contributions to the Mapbox MCP Server! Please read [CONTRIBUTING.md](https://github.com/mapbox/mcp-server/blob/main/CONTRIBUTING.md) before submitting a pull request.

Full standards and guidelines:

- **[CONTRIBUTING.md](https://github.com/mapbox/mcp-server/blob/main/CONTRIBUTING.md)** - Getting started, PR process, quick reference
- **[Engineering Standards (docs/engineering_standards.md)](./docs/engineering_standards.md)** - Complete code quality, testing, documentation, and collaboration standards
- **[Claude Code Guide (CLAUDE.md)](https://github.com/mapbox/mcp-server/blob/main/CLAUDE.md)** - Standards and patterns for contributors using Claude Code
- **[AI Agent Instructions (AGENTS.md)](https://github.com/mapbox/mcp-server/blob/main/AGENTS.md)** - Guide for other AI coding assistants (Cursor, Continue, Aider, etc.)
- **[GitHub Copilot Guidelines](https://github.com/mapbox/mcp-server/blob/main/.github/copilot-instructions.md)** - Best practices for using GitHub Copilot responsibly

### Quick Start for Contributors

1. Fork the repository and clone your fork
2. Install dependencies: `npm install`
3. Make your changes following our coding standards
4. Run tests and linting: `npm test && npm run lint`
5. Add tests for any new functionality
6. Submit a pull request with a clear description

All contributions must pass our CI checks and code review process. See [docs/engineering_standards.md](./docs/engineering_standards.md) for detailed requirements.

## Data Usage & Privacy

### What data is sent to Mapbox APIs

When you use the MCP server tools, the following data is sent directly from your environment to Mapbox APIs:

- **Geocoding tools**: Address/location text, coordinates, country/region filters
- **Search tools**: Search queries, location coordinates for proximity, category filters
- **Directions tool**: Start/end coordinates, waypoints, routing preferences, vehicle constraints
- **Matrix tool**: Multiple coordinate pairs, travel profile, departure times
- **Static map tool**: Coordinates, zoom level, styling preferences, marker information
- **Isochrone tool**: Origin coordinates, time/distance parameters, travel profile

### Your privacy

- **Local execution**: All API calls are made directly from your environment to Mapbox APIs
- **Token security**: Your Mapbox API token remains on your local machine and is never transmitted to or stored by this MCP server
- **No data storage**: This MCP server does not store, log, or collect any of your data or API requests
- **Direct communication**: There is no intermediary server between you and Mapbox APIs

### Third-party data usage

- **Mapbox's privacy policy** governs data sent to their APIs: https://www.mapbox.com/legal/privacy/
- **API usage**: Standard Mapbox API terms apply to all requests made through these tools
- **Data retention**: Refer to Mapbox's documentation for their data retention policies

## Support & Contact

### For MCP Server Issues

- **Email**: mcp-feedback@mapbox.com
- **GitHub Issues**: [Report bugs and feature requests](https://github.com/mapbox/mcp-server/issues)

### For Mapbox API Questions

- **Mapbox Support**: https://support.mapbox.com/
- **Documentation**: https://docs.mapbox.com/
- **API Status**: https://status.mapbox.com/

### Maintenance Commitment

This MCP server is officially maintained by Mapbox, Inc. We provide:

- Regular updates for new Mapbox API features
- Bug fixes and security updates
- Compatibility with latest MCP protocol versions
- Community support through GitHub issues

---

[MIT License](LICENSE.md)
