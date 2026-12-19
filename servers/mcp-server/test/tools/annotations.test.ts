// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { describe, it, expect } from 'vitest';
import { getAllTools } from '../../src/tools/toolRegistry.js';
import { McpServer } from '@modelcontextprotocol/server';

describe('Tool Annotations', () => {
  it.each(['delete_tileset_tool', 'update_tileset_recipe_tool'])(
    'does not advertise %s as safe to repeat',
    (name) => {
      const tool = getAllTools().find((tool) => tool.name === name);
      expect(tool?.annotations.idempotentHint).toBe(false);
    }
  );

  it('should have annotations for all tools', () => {
    const tools = getAllTools();

    tools.forEach((tool) => {
      expect(tool.annotations).toBeDefined();
      expect(typeof tool.annotations.title).toBe('string');
      expect(tool.annotations.title).toBeTruthy();
      expect(typeof tool.annotations.readOnlyHint).toBe('boolean');
      expect(typeof tool.annotations.destructiveHint).toBe('boolean');
      expect(typeof tool.annotations.idempotentHint).toBe('boolean');
      expect(typeof tool.annotations.openWorldHint).toBe('boolean');
    });
  });

  it('should properly install tools with annotations to server', () => {
    const server = new McpServer(
      { name: 'test-server', version: '1.0.0' },
      { capabilities: { tools: {} } }
    );

    const tools = getAllTools();
    const registeredTools = tools.map((tool) => tool.installTo(server as any));

    // All tools should be registered successfully
    expect(registeredTools).toHaveLength(tools.length);
    registeredTools.forEach((registeredTool) => {
      expect(registeredTool).toBeDefined();
    });
  });

  it('should have appropriate read-only hints for search tools', () => {
    const tools = getAllTools();

    // Search tools should be read-only
    const searchTools = tools.filter(
      (tool) =>
        tool.name.includes('search') ||
        tool.name.includes('geocode') ||
        tool.name.includes('category') ||
        tool.name.includes('matrix') ||
        tool.name.includes('directions') ||
        tool.name.includes('isochrone') ||
        tool.name.includes('static_map')
    );

    searchTools.forEach((tool) => {
      expect(tool.annotations.readOnlyHint).toBe(true);
      expect(tool.annotations.destructiveHint).toBe(false);
    });
  });

  it('should have open world hints for external API tools', () => {
    const tools = getAllTools();

    // Most Mapbox API tools interact with external services (open world)
    // Exclude offline/local tools that don't make external API calls
    const offlineTools = [
      'distance_tool',
      'points_within_polygon_tool',
      'bearing_tool',
      'midpoint_tool',
      'centroid_tool',
      'area_tool',
      'bbox_tool',
      'buffer_tool',
      'simplify_tool',
      'union_tool',
      'nearest_point_tool',
      'intersect_tool',
      'difference_tool',
      'destination_tool',
      'length_tool',
      'nearest_point_on_line_tool',
      'convex_tool',
      'render_map_tool'
    ];
    const apiTools = tools.filter((tool) => !offlineTools.includes(tool.name));

    apiTools.forEach((tool) => {
      expect(tool.annotations.openWorldHint).toBe(true);
    });
  });

  it('should have closed world hint for offline tools', () => {
    const tools = getAllTools();
    const offlineTools = tools.filter((tool) =>
      [
        'distance_tool',
        'points_within_polygon_tool',
        'bearing_tool',
        'midpoint_tool',
        'centroid_tool',
        'area_tool',
        'bbox_tool',
        'buffer_tool',
        'simplify_tool',
        'union_tool',
        'nearest_point_tool',
        'intersect_tool',
        'difference_tool',
        'destination_tool',
        'length_tool',
        'nearest_point_on_line_tool',
        'convex_tool',
        'render_map_tool'
      ].includes(tool.name)
    );

    offlineTools.forEach((tool) => {
      expect(tool.annotations.openWorldHint).toBe(false);
    });
  });
});
