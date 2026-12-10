// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { z } from 'zod';
import { coordinateSchema, profileSchema } from '../../schemas/shared.js';
import {
  invalidDateTimeMessage,
  normalizeIsoDateTime
} from '../../utils/dateUtils.js';

/**
 * Accepts any ISO 8601 date-time with a time of day for depart_at and arrive_by.
 * The tool sends it in a form the Directions API takes (normalizeIsoDateTime).
 */
const validateIsoDateTime = (
  val: string | undefined,
  ctx: z.RefinementCtx
): void => {
  if (!val) return; // Optional, so empty is fine
  if (normalizeIsoDateTime(val) === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: invalidDateTimeMessage(val),
      path: []
    });
  }
};

export const DirectionsInputSchema = z.object({
  coordinates: z
    .array(coordinateSchema)
    .min(2, 'At least two coordinate pairs are required.')
    .max(25, 'Up to 25 coordinate pairs are supported.')
    .describe(
      'Array of coordinate objects with longitude and latitude properties to visit in order. ' +
        'Must include at least 2 coordinate pairs (starting and ending points). ' +
        'Up to 25 coordinates total are supported.'
    ),
  routing_profile: profileSchema
    .optional()
    .default('mapbox/driving-traffic')
    .describe(
      'Routing profile for different modes of transport. Options: \n' +
        '- mapbox/driving-traffic (default): automotive with current traffic conditions\n' +
        '- mapbox/driving: automotive based on typical traffic\n' +
        '- mapbox/walking: pedestrian/hiking\n' +
        '- mapbox/cycling: bicycle'
    ),
  geometries: z
    .enum(['none', 'geojson'])
    .optional()
    .default('none')
    .describe(
      'The format of the returned geometry. Options: \n' +
        '- none (default): no geometry object is returned in the response. The mapboxRender.ref ' +
        'works with render_map_tool either way; use this whenever you do not need the raw ' +
        'coordinates yourself.\n' +
        '- geojson: as a GeoJSON LineString, always returned directly in this response — the ' +
        'coordinate count depends on `overview` (see below), not on trip length, so this works ' +
        'the same way for a 2-mile trip and a 400-mile one. Use this whenever you (the caller) ' +
        'need the coordinates yourself, e.g. to draw the route in your own app; not required ' +
        'for render_map_tool.'
    ),
  overview: z
    .enum(['full', 'simplified'])
    .optional()
    .describe(
      'Detail level of the geometry named above (has no effect when geometries="none", since no ' +
        'geometry is returned either way). Defaults to "simplified" when geometries="geojson" ' +
        '(a route across an entire country is typically well under 100 coordinate pairs — ' +
        'enough to draw an accurate shape, not enough to bloat the response) and to "full" ' +
        'otherwise. Pass "full" explicitly for the maximum-precision geometry (every road ' +
        'segment vertex) if you need it, e.g. for a map people zoom in on; on a long trip this can be tens of ' +
        'thousands of coordinate pairs, at which point the response no longer fits in this ' +
        'reply and this tool returns a summary and a `mapbox://response/` ref instead (see the ' +
        'tool description). Note: the Directions API cannot return per-segment congestion data ' +
        '(`congestion_information` in the response) together with anything other than ' +
        '"full" — congestion is only included when the effective overview is "full".'
    ),
  max_height: z
    .number()
    .min(0, 'Vehicle height must be between 0 and 10 meters')
    .max(10, 'Vehicle height must be between 0 and 10 meters')
    .optional()
    .describe(
      'The max vehicle height, in meters. The Directions API will compute a route that includes only roads ' +
        'with a height limit greater than or equal to the max vehicle height. ' +
        'Must be between 0 and 10 meters. The default value is 1.6 meters. ' +
        'Only available for driving and driving-traffic profiles.'
    ),
  max_width: z
    .number()
    .min(0, 'Vehicle width must be between 0 and 10 meters')
    .max(10, 'Vehicle width must be between 0 and 10 meters')
    .optional()
    .describe(
      'The max vehicle width, in meters. The Directions API will compute a route that includes only roads ' +
        'with a width limit greater than or equal to the max vehicle width. ' +
        'Must be between 0 and 10 meters. The default value is 1.9 meters. ' +
        'Only available for driving and driving-traffic profiles.'
    ),
  max_weight: z
    .number()
    .min(0, 'Vehicle weight must be between 0 and 100 metric tons')
    .max(100, 'Vehicle weight must be between 0 and 100 metric tons')
    .optional()
    .describe(
      'The max vehicle weight, in metric tons (1000 kg). The Directions API will compute a route that includes only roads ' +
        'with a weight limit greater than or equal to the max vehicle weight. ' +
        'Must be between 0 and 100 metric tons. The default value is 2.5 metric tons. ' +
        'Only available for driving and driving-traffic profiles.'
    ),
  alternatives: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      'Whether to try to return alternative routes (true) or not (false, default). ' +
        'Up to two alternatives may be returned.'
    ),
  depart_at: z
    .string()
    .optional()
    .superRefine(validateIsoDateTime)
    .describe(
      'The departure time in ISO 8601: YYYY-MM-DDThh:mm for local time at the start, or with a zone, ' +
        'such as YYYY-MM-DDThh:mm:ssZ or YYYY-MM-DDThh:mm:ss±hh:mm. ' +
        'This parameter is only available for the driving and driving-traffic profiles. ' +
        'The travel time will be calculated based on historical and real-time traffic data.'
    ),
  arrive_by: z
    .string()
    .optional()
    .superRefine(validateIsoDateTime)
    .describe(
      'The desired arrival time in ISO 8601: YYYY-MM-DDThh:mm for local time at the destination, or with a zone, ' +
        'such as YYYY-MM-DDThh:mm:ssZ or YYYY-MM-DDThh:mm:ss±hh:mm. ' +
        'This parameter is only available for the driving profile and is not supported by other profiles, not even driving-traffic. ' +
        'The travel time will be calculated based on historical and real-time traffic data.'
    ),
  exclude: z
    .string()
    .optional()
    .superRefine((val, ctx) => {
      if (!val) return; // Optional, so empty is fine

      const items = val.split(',').map((item) => item.trim());

      for (const item of items) {
        // Check if it's a point exclusion
        if (item.startsWith('point(') && item.endsWith(')')) {
          const coordStr = item.substring(6, item.length - 1).trim();
          // Require exactly two space-separated numbers and nothing else.
          // Destructuring `coordStr.split(' ')` previously read only the
          // first two tokens and silently dropped anything past them, so a
          // third token (e.g. an "&param=value" fragment) was never
          // inspected and rode along unvalidated into the exclude value.
          const pointMatch = /^(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)$/.exec(
            coordStr
          );

          if (!pointMatch) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Invalid point format in exclude parameter: '${item}'. Format should be point(<lng> <lat>) with exactly one number for longitude and one for latitude`,
              path: []
            });
            continue;
          }

          const [, lngStr, latStr] = pointMatch;

          // Parse and validate longitude
          const lng = Number(lngStr);
          if (isNaN(lng) || lng < -180 || lng > 180) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Invalid longitude in exclude parameter: '${lngStr}'. Must be a number between -180 and 180`,
              path: []
            });
          }

          // Parse and validate latitude
          const lat = Number(latStr);
          if (isNaN(lat) || lat < -90 || lat > 90) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Invalid latitude in exclude parameter: '${latStr}'. Must be a number between -90 and 90`,
              path: []
            });
          }
        }
        // Check if it's one of the enum values
        else if (
          ![
            'toll',
            'cash_only_tolls',
            'motorway',
            'ferry',
            'unpaved',
            'tunnel',
            'country_border',
            'state_border'
          ].includes(item)
        ) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Invalid exclude option: '${item}'. Available options are: toll, motorway, ferry, unpaved, tunnel, country_border, state_border, or point(<lng> <lat>)`,
            path: []
          });
        }
      }
    })
    .describe(
      'Whether to exclude certain road types and custom locations from routing. ' +
        'Multiple values can be specified as a comma-separated list. ' +
        'Available options:\n' +
        '- All profiles:  ferry, cash_only_tolls\n' +
        '- Driving/Driving-traffic profiles only: motorway, toll, unpaved, tunnel, country_border, state_border or point(<lng> <lat>)\n' +
        'For custom locations you can use Point exclusions (note lng and lat are space separated and at most 50 points are allowed)\n' +
        'Note: country_border excludes all controlled country borders; borders within the Schengen Area are not excluded.'
    )
});
