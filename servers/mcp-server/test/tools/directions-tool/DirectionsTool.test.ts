// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

process.env.MAPBOX_ACCESS_TOKEN = 'test.token.signature';

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  setupHttpRequest,
  assertHeadersSent
} from '../../utils/httpPipelineUtils.js';
import { DirectionsTool } from '../../../src/tools/directions-tool/DirectionsTool.js';
import * as cleanResponseModule from '../../../src/tools/directions-tool/cleanResponseData.js';
import { temporaryResourceManager } from '../../../src/utils/temporaryResourceManager.js';
import { tokenFor } from '../../utils/tokenTestUtils.js';
import { resolveResponseRef } from '../../../src/utils/responseRef.js';
import type { HttpRequest } from '../../../src/utils/types.js';

describe('DirectionsTool', () => {
  beforeEach(() => {
    // Mock the cleanResponseData function to return data unchanged, this make testing much easier
    // There should be separate test suits for `cleanResponseData`
    vi.spyOn(cleanResponseModule, 'cleanResponseData').mockImplementation(
      (_, data) => data
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends custom header', async () => {
    const { httpRequest, mockHttpRequest } = setupHttpRequest();

    await new DirectionsTool({ httpRequest }).run({
      coordinates: [
        { longitude: -74.102094, latitude: 40.692815 },
        { longitude: -74.1022094, latitude: 40.792815 }
      ]
    });

    assertHeadersSent(mockHttpRequest, { expectedCalls: 1 });
  });

  it('constructs correct URL with required parameters', async () => {
    const { httpRequest, mockHttpRequest } = setupHttpRequest();

    await new DirectionsTool({ httpRequest }).run({
      coordinates: [
        { longitude: -73.989, latitude: 40.733 },
        { longitude: -73.979, latitude: 40.743 }
      ]
    });

    const calledUrl = mockHttpRequest.mock.calls[0][0];
    expect(calledUrl).toContain('directions/v5/mapbox/driving-traffic');
    expect(calledUrl).toContain('-73.989%2C40.733%3B-73.979%2C40.743');
    expect(calledUrl).toContain('access_token=');
    assertHeadersSent(mockHttpRequest, { expectedCalls: 1 });
  });

  it('includes all optional parameters in URL', async () => {
    const { httpRequest, mockHttpRequest } = setupHttpRequest();

    await new DirectionsTool({ httpRequest }).run({
      coordinates: [
        { longitude: -122.42, latitude: 37.78 },
        { longitude: -122.4, latitude: 37.79 },
        { longitude: -122.39, latitude: 37.77 }
      ],
      routing_profile: 'mapbox/walking',
      geometries: 'geojson',
      alternatives: true,
      exclude: 'ferry'
    });

    const calledUrl = mockHttpRequest.mock.calls[0][0];
    expect(calledUrl).toContain('directions/v5/mapbox/walking');
    expect(calledUrl).toContain(
      '-122.42%2C37.78%3B-122.4%2C37.79%3B-122.39%2C37.77'
    );
    expect(calledUrl).toContain('geometries=geojson');
    expect(calledUrl).toContain('alternatives=true');
    expect(calledUrl).toContain('annotations=distance%2Cspeed');
    // Defaults to simplified for geometries=geojson -- see the
    // "always returns coordinates directly, regardless of trip length"
    // tests below for why.
    expect(calledUrl).toContain('overview=simplified');
    expect(calledUrl).toContain('exclude=ferry');
    assertHeadersSent(mockHttpRequest);
  });

  it('uses default parameters when not specified', async () => {
    const { httpRequest, mockHttpRequest } = setupHttpRequest();

    await new DirectionsTool({ httpRequest }).run({
      coordinates: [
        { longitude: -118.24, latitude: 34.05 },
        { longitude: -118.3, latitude: 34.02 }
      ]
    });

    const calledUrl = mockHttpRequest.mock.calls[0][0];
    expect(calledUrl).toContain('directions/v5/mapbox/driving-traffic');
    expect(calledUrl).not.toContain('geometries=');
    expect(calledUrl).toContain('alternatives=false');
    expect(calledUrl).toContain('annotations=distance%2Ccongestion%2Cspeed');
    expect(calledUrl).not.toContain('exclude=');
    assertHeadersSent(mockHttpRequest, { expectedCalls: 1 });
  });

  it('handles geometries=none', async () => {
    const { httpRequest, mockHttpRequest } = setupHttpRequest();

    await new DirectionsTool({ httpRequest }).run({
      coordinates: [
        { longitude: -118.24, latitude: 34.05 },
        { longitude: -118.3, latitude: 34.02 }
      ],
      geometries: 'none'
    });

    const calledUrl = mockHttpRequest.mock.calls[0][0];
    expect(calledUrl).toContain('directions/v5/mapbox/driving-traffic');
    expect(calledUrl).not.toContain('geometries=');
    expect(calledUrl).toContain('alternatives=false');
    expect(calledUrl).toContain('annotations=distance%2Ccongestion%2Cspeed');
    expect(calledUrl).not.toContain('exclude=');
    assertHeadersSent(mockHttpRequest, { expectedCalls: 1 });
  });

  it('handles exclude parameter with point format', async () => {
    const { httpRequest, mockHttpRequest } = setupHttpRequest();

    await new DirectionsTool({ httpRequest }).run({
      coordinates: [
        { longitude: -74.0, latitude: 40.7 },
        { longitude: -73.9, latitude: 40.8 }
      ],
      exclude: 'toll,point(-73.95 40.75)'
    });

    const calledUrl = mockHttpRequest.mock.calls[0][0];
    const comma = '%2C';
    const space = '+'; // URLSearchParams encodes a literal space as '+'
    const openPar = '%28';
    const closePar = '%29';
    expect(calledUrl).toContain(
      `exclude=toll${comma}point${openPar}-73.95${space}40.75${closePar}`
    );
    assertHeadersSent(mockHttpRequest, { expectedCalls: 1 });
  });

  it('rejects a point() exclude entry with a trailing third token instead of silently dropping it', async () => {
    const { httpRequest } = setupHttpRequest();

    const result = await new DirectionsTool({ httpRequest }).run({
      coordinates: [
        { longitude: -74.0, latitude: 40.7 },
        { longitude: -73.9, latitude: 40.8 }
      ],
      exclude: 'point(0 0 &injected=evil)'
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]).toMatchObject({
      type: 'text'
    });
    expect((result.content[0] as { text: string }).text).toContain(
      'Invalid point format in exclude parameter'
    );
  });

  it('never lets exclude inject or duplicate other query parameters, even if a malformed value slipped past validation', async () => {
    // Bypasses the schema directly to exercise the URL builder's own
    // defense independent of the validator fix above.
    const { buildDirectionsRequestUrl } =
      await import('../../../src/tools/directions-tool/buildDirectionsRequestUrl.js');
    const url = buildDirectionsRequestUrl({
      input: {
        coordinates: [
          { longitude: -74.0, latitude: 40.7 },
          { longitude: -73.9, latitude: 40.8 }
        ],
        routing_profile: 'mapbox/driving',
        geometries: 'none',
        alternatives: false,
        exclude: 'point(0 0 &injected=evil)'
      },
      accessToken: 'pk.test-token',
      apiEndpoint: 'https://api.mapbox.com/'
    });

    const params = new URLSearchParams(url.split('?')[1]);
    expect(params.get('injected')).toBeNull();
    expect(params.getAll('alternatives')).toEqual(['false']);
    expect(params.get('exclude')).toBe('point(0 0 &injected=evil)');
  });

  it('handles fetch errors gracefully', async () => {
    const { httpRequest, mockHttpRequest } = setupHttpRequest({
      ok: false,
      status: 404,
      statusText: 'Not Found'
    });

    const result = await new DirectionsTool({ httpRequest }).run({
      coordinates: [
        { longitude: -73.989, latitude: 40.733 },
        { longitude: -73.979, latitude: 40.743 }
      ]
    });

    expect(result.isError).toBe(true);
    expect(result.content[0]).toMatchObject({
      type: 'text',
      text: 'Directions API error: 404: Not Found'
    });
    assertHeadersSent(mockHttpRequest);
  });

  it('validates coordinates constraints - minimum required', async () => {
    const { httpRequest } = setupHttpRequest();
    const tool = new DirectionsTool({ httpRequest });

    // Test with only one coordinate (invalid)
    await expect(
      tool.run({
        coordinates: [{ longitude: -73.989, latitude: 40.733 }]
      })
    ).resolves.toMatchObject({
      isError: true
    });

    // Test with zero coordinates (invalid)
    await expect(
      tool.run({
        coordinates: []
      })
    ).resolves.toMatchObject({
      isError: true
    });
  });

  it('validates coordinates constraints - maximum allowed', async () => {
    const { httpRequest } = setupHttpRequest();
    const tool = new DirectionsTool({ httpRequest });

    // Create an array of 26 coordinates (one more than allowed)
    const tooManyCoords = Array(26).fill({
      longitude: -73.989,
      latitude: 40.733
    });

    await expect(
      tool.run({
        coordinates: tooManyCoords
      })
    ).resolves.toMatchObject({
      isError: true
    });
  });

  it('successfully processes exactly 2 coordinates (minimum allowed)', async () => {
    const { httpRequest, mockHttpRequest } = setupHttpRequest();

    await new DirectionsTool({ httpRequest }).run({
      coordinates: [
        { longitude: -73.989, latitude: 40.733 },
        { longitude: -73.979, latitude: 40.743 }
      ]
    });

    const calledUrl = mockHttpRequest.mock.calls[0][0];
    expect(calledUrl).toContain('-73.989%2C40.733%3B-73.979%2C40.743');
    assertHeadersSent(mockHttpRequest, { expectedCalls: 1 });
  });

  it('successfully processes exactly 25 coordinates (maximum allowed)', async () => {
    const { httpRequest, mockHttpRequest } = setupHttpRequest();

    // Create an array of exactly 25 coordinates (maximum allowed)
    const maxCoords = Array(25)
      .fill(0)
      .map((_, i) => ({ longitude: -74 + i * 0.01, latitude: 40 + i * 0.01 }));

    await new DirectionsTool({ httpRequest }).run({
      coordinates: maxCoords
    });

    const calledUrl = mockHttpRequest.mock.calls[0][0];

    // Check that all coordinates are properly encoded
    for (let i = 0; i < maxCoords.length; i++) {
      const { longitude: lng, latitude: lat } = maxCoords[i];
      const semicolon = i < 24 ? '%3B' : '';
      const expectedCoord = `${lng}%2C${lat}` + semicolon;
      expect(calledUrl).toContain(expectedCoord);
    }

    assertHeadersSent(mockHttpRequest, { expectedCalls: 1 });
  });

  describe('exclude parameter and routing profile validations', () => {
    it('accepts driving-specific exclusions with driving profiles', async () => {
      const { httpRequest } = setupHttpRequest();
      const tool = new DirectionsTool({ httpRequest });

      // Test with driving profile
      await expect(
        tool.run({
          coordinates: [
            { longitude: -73.989, latitude: 40.733 },
            { longitude: -73.979, latitude: 40.743 }
          ],
          routing_profile: 'mapbox/driving',
          exclude: 'toll,motorway,unpaved'
        })
      ).resolves.not.toMatchObject({
        isError: true
      });

      // Test with driving-traffic profile
      await expect(
        tool.run({
          coordinates: [
            { longitude: -73.989, latitude: 40.733 },
            { longitude: -73.979, latitude: 40.743 }
          ],
          routing_profile: 'mapbox/driving-traffic',
          exclude: 'tunnel,country_border,state_border'
        })
      ).resolves.not.toMatchObject({
        isError: true
      });
    });

    it('rejects driving-specific exclusions with non-driving profiles', async () => {
      const { httpRequest } = setupHttpRequest();
      const tool = new DirectionsTool({ httpRequest });

      // Test with walking profile
      await expect(
        tool.run({
          coordinates: [
            { longitude: -73.989, latitude: 40.733 },
            { longitude: -73.979, latitude: 40.743 }
          ],
          routing_profile: 'mapbox/walking',
          exclude: 'toll'
        })
      ).resolves.toMatchObject({
        isError: true
      });

      // Test with cycling profile
      await expect(
        tool.run({
          coordinates: [
            { longitude: -73.989, latitude: 40.733 },
            { longitude: -73.979, latitude: 40.743 }
          ],
          routing_profile: 'mapbox/cycling',
          exclude: 'motorway'
        })
      ).resolves.toMatchObject({
        isError: true
      });
    });

    it('accepts common exclusions with all routing profiles', async () => {
      const { httpRequest } = setupHttpRequest();
      const tool = new DirectionsTool({ httpRequest });

      // Test with driving profile
      await expect(
        tool.run({
          coordinates: [
            { longitude: -73.989, latitude: 40.733 },
            { longitude: -73.979, latitude: 40.743 }
          ],
          routing_profile: 'mapbox/driving',
          exclude: 'ferry'
        })
      ).resolves.not.toMatchObject({
        isError: true
      });

      // Test with walking profile
      await expect(
        tool.run({
          coordinates: [
            { longitude: -73.989, latitude: 40.733 },
            { longitude: -73.979, latitude: 40.743 }
          ],
          routing_profile: 'mapbox/walking',
          exclude: 'ferry'
        })
      ).resolves.not.toMatchObject({
        isError: true
      });

      // Test with cycling profile
      await expect(
        tool.run({
          coordinates: [
            { longitude: -73.989, latitude: 40.733 },
            { longitude: -73.979, latitude: 40.743 }
          ],
          routing_profile: 'mapbox/cycling',
          exclude: 'cash_only_tolls'
        })
      ).resolves.not.toMatchObject({
        isError: true
      });
    });

    it('accepts point exclusions with driving profiles and rejects with non-driving profiles', async () => {
      const { httpRequest } = setupHttpRequest();
      const tool = new DirectionsTool({ httpRequest });

      // Test with driving profile - should work
      await expect(
        tool.run({
          coordinates: [
            { longitude: -73.989, latitude: 40.733 },
            { longitude: -73.979, latitude: 40.743 }
          ],
          routing_profile: 'mapbox/driving',
          exclude: 'point(-73.95 40.75)'
        })
      ).resolves.not.toMatchObject({
        isError: true
      });

      // Test with walking profile - should fail
      await expect(
        tool.run({
          coordinates: [
            { longitude: -73.989, latitude: 40.733 },
            { longitude: -73.979, latitude: 40.743 }
          ],
          routing_profile: 'mapbox/walking',
          exclude: 'point(-73.95 40.75)'
        })
      ).resolves.toMatchObject({
        isError: true
      });

      // Test with cycling profile - should fail
      await expect(
        tool.run({
          coordinates: [
            { longitude: -73.989, latitude: 40.733 },
            { longitude: -73.979, latitude: 40.743 }
          ],
          routing_profile: 'mapbox/cycling',
          exclude: 'point(-73.95 40.75)'
        })
      ).resolves.toMatchObject({
        isError: true
      });
    });

    it('handles multiple exclusions in a single request correctly', async () => {
      const { httpRequest } = setupHttpRequest();
      const tool = new DirectionsTool({ httpRequest });

      // All valid exclusions for driving profile
      await expect(
        tool.run({
          coordinates: [
            { longitude: -73.989, latitude: 40.733 },
            { longitude: -73.979, latitude: 40.743 }
          ],
          routing_profile: 'mapbox/driving',
          exclude: 'toll,motorway,ferry,cash_only_tolls,point(-73.95 40.75)'
        })
      ).resolves.not.toMatchObject({
        isError: true
      });

      // Mixed valid and invalid exclusions (ferry is valid for walking, toll is not)
      await expect(
        tool.run({
          coordinates: [
            { longitude: -73.989, latitude: 40.733 },
            { longitude: -73.979, latitude: 40.743 }
          ],
          routing_profile: 'mapbox/walking',
          exclude: 'ferry,toll'
        })
      ).resolves.toMatchObject({
        isError: true
      });

      // All valid exclusions for cycling profile
      await expect(
        tool.run({
          coordinates: [
            { longitude: -73.989, latitude: 40.733 },
            { longitude: -73.979, latitude: 40.743 }
          ],
          routing_profile: 'mapbox/cycling',
          exclude: 'ferry,cash_only_tolls'
        })
      ).resolves.not.toMatchObject({
        isError: true
      });
    });
  });

  describe('depart_at parameter validations', () => {
    it('accepts depart_at with driving profiles', async () => {
      const { httpRequest, mockHttpRequest } = setupHttpRequest();
      const tool = new DirectionsTool({ httpRequest });
      const validDateTime = '2025-06-05T10:30:00Z';

      // Test with driving profile
      await expect(
        tool.run({
          coordinates: [
            { longitude: -73.989, latitude: 40.733 },
            { longitude: -73.979, latitude: 40.743 }
          ],
          routing_profile: 'mapbox/driving',
          depart_at: validDateTime
        })
      ).resolves.not.toMatchObject({
        isError: true
      });

      const calledUrlDriving = mockHttpRequest.mock.calls[0][0];
      expect(calledUrlDriving).toContain(
        `depart_at=${encodeURIComponent(validDateTime)}`
      );

      // Test with driving-traffic profile
      await expect(
        tool.run({
          coordinates: [
            { longitude: -73.989, latitude: 40.733 },
            { longitude: -73.979, latitude: 40.743 }
          ],
          routing_profile: 'mapbox/driving-traffic',
          depart_at: validDateTime
        })
      ).resolves.not.toMatchObject({
        isError: true
      });

      const calledUrlTraffic = mockHttpRequest.mock.calls[1][0];
      expect(calledUrlTraffic).toContain(
        `depart_at=${encodeURIComponent(validDateTime)}`
      );
    });

    describe('vehicle dimension parameters validations', () => {
      it('accepts vehicle dimensions with driving profiles', async () => {
        const { httpRequest, mockHttpRequest } = setupHttpRequest();
        const tool = new DirectionsTool({ httpRequest });

        // Test with driving profile
        await expect(
          tool.run({
            coordinates: [
              { longitude: -73.989, latitude: 40.733 },
              { longitude: -73.979, latitude: 40.743 }
            ],
            routing_profile: 'mapbox/driving',
            max_height: 4.5,
            max_width: 2.5,
            max_weight: 7.8
          })
        ).resolves.not.toMatchObject({
          isError: true
        });

        const calledUrlDriving = mockHttpRequest.mock.calls[0][0];
        expect(calledUrlDriving).toContain('max_height=4.5');
        expect(calledUrlDriving).toContain('max_width=2.5');
        expect(calledUrlDriving).toContain('max_weight=7.8');

        // Test with driving-traffic profile
        await expect(
          tool.run({
            coordinates: [
              { longitude: -73.989, latitude: 40.733 },
              { longitude: -73.979, latitude: 40.743 }
            ],
            routing_profile: 'mapbox/driving-traffic',
            max_height: 3.2
          })
        ).resolves.not.toMatchObject({
          isError: true
        });

        const calledUrlTraffic = mockHttpRequest.mock.calls[1][0];
        expect(calledUrlTraffic).toContain('max_height=3.2');
      });

      it('rejects vehicle dimensions with non-driving profiles', async () => {
        const { httpRequest } = setupHttpRequest();
        const tool = new DirectionsTool({ httpRequest });

        // Test with walking profile
        await expect(
          tool.run({
            coordinates: [
              { longitude: -73.989, latitude: 40.733 },
              { longitude: -73.979, latitude: 40.743 }
            ],
            routing_profile: 'mapbox/walking',
            max_height: 4.5
          })
        ).resolves.toMatchObject({
          isError: true
        });

        // Test with cycling profile
        await expect(
          tool.run({
            coordinates: [
              { longitude: -73.989, latitude: 40.733 },
              { longitude: -73.979, latitude: 40.743 }
            ],
            routing_profile: 'mapbox/cycling',
            max_width: 2.0
          })
        ).resolves.toMatchObject({
          isError: true
        });
      });

      it('validates dimension value ranges', async () => {
        const { httpRequest } = setupHttpRequest();
        const tool = new DirectionsTool({ httpRequest });

        // Test invalid height (too high)
        await expect(
          tool.run({
            coordinates: [
              { longitude: -73.989, latitude: 40.733 },
              { longitude: -73.979, latitude: 40.743 }
            ],
            routing_profile: 'mapbox/driving',
            max_height: 15.0
          })
        ).resolves.toMatchObject({
          isError: true
        });

        // Test invalid width (negative)
        await expect(
          tool.run({
            coordinates: [
              { longitude: -73.989, latitude: 40.733 },
              { longitude: -73.979, latitude: 40.743 }
            ],
            routing_profile: 'mapbox/driving',
            max_width: -1.0
          })
        ).resolves.toMatchObject({
          isError: true
        });

        // Test invalid weight (too heavy)
        await expect(
          tool.run({
            coordinates: [
              { longitude: -73.989, latitude: 40.733 },
              { longitude: -73.979, latitude: 40.743 }
            ],
            routing_profile: 'mapbox/driving',
            max_weight: 150.0
          })
        ).resolves.toMatchObject({
          isError: true
        });
      });
    });

    it('rejects depart_at with non-driving profiles', async () => {
      const { httpRequest } = setupHttpRequest();
      const tool = new DirectionsTool({ httpRequest });
      const validDateTime = '2025-06-05T10:30:00Z';

      // Test with walking profile
      await expect(
        tool.run({
          coordinates: [
            { longitude: -73.989, latitude: 40.733 },
            { longitude: -73.979, latitude: 40.743 }
          ],
          routing_profile: 'mapbox/walking',
          depart_at: validDateTime
        })
      ).resolves.toMatchObject({
        isError: true
      });

      // Test with cycling profile
      await expect(
        tool.run({
          coordinates: [
            { longitude: -73.989, latitude: 40.733 },
            { longitude: -73.979, latitude: 40.743 }
          ],
          routing_profile: 'mapbox/cycling',
          depart_at: validDateTime
        })
      ).resolves.toMatchObject({
        isError: true
      });
    });

    it('accepts valid date-time formats', async () => {
      const { httpRequest } = setupHttpRequest();
      const tool = new DirectionsTool({ httpRequest });
      const baseCoordinates = [
        { longitude: -73.989, latitude: 40.733 },
        { longitude: -73.979, latitude: 40.743 }
      ];

      // Format 1: YYYY-MM-DDThh:mm:ssZ
      await expect(
        tool.run({
          coordinates: baseCoordinates,
          depart_at: '2025-06-05T10:30:00Z'
        })
      ).resolves.not.toMatchObject({
        isError: true
      });

      // Format 2: YYYY-MM-DDThh:mmss±hh:mm
      await expect(
        tool.run({
          coordinates: baseCoordinates,
          depart_at: '2025-06-05T10:30:00+02:00'
        })
      ).resolves.not.toMatchObject({
        isError: true
      });

      // Format 3: YYYY-MM-DDThh:mm
      await expect(
        tool.run({
          coordinates: baseCoordinates,
          depart_at: '2025-06-05T10:30'
        })
      ).resolves.not.toMatchObject({
        isError: true
      });
    });

    it('rejects invalid date-time formats', async () => {
      const { httpRequest } = setupHttpRequest();
      const tool = new DirectionsTool({ httpRequest });
      const baseCoordinates = [
        { longitude: -73.989, latitude: 40.733 },
        { longitude: -73.979, latitude: 40.743 }
      ];

      // Invalid format examples
      const invalidFormats = [
        '2025/06/05 10:30:00', // Wrong delimiter
        '25-6-5T10:30:00Z', // Incorrect date format
        '2025-06-05T10:30:00ZZ', // Double timezone
        '2025-06-05', // Missing time
        '10:30:00' // Missing date
      ];

      // Test each format separately
      for (let i = 0; i < invalidFormats.length; i++) {
        const format = invalidFormats[i];

        // Test each invalid format individually for better error reporting
        const result = await tool.run({
          coordinates: baseCoordinates,
          depart_at: format
        });

        expect(result.isError).toBe(true);
      }
    });

    it.each([
      ['2025-06-05T10:30:00.000Z', '2025-06-05T10:30:00Z'],
      ['2025-06-05T10:30Z', '2025-06-05T10:30:00Z'],
      ['2025-06-05T10:30+02:00', '2025-06-05T10:30:00+02:00'],
      ['2025-06-05T10:30:00+0200', '2025-06-05T10:30:00+02:00'],
      ['2025-06-05 10:30:00', '2025-06-05T10:30']
    ])('sends depart_at %s to the API as %s', async (departAt, expected) => {
      const { httpRequest, mockHttpRequest } = setupHttpRequest();
      const result = await new DirectionsTool({ httpRequest }).run({
        coordinates: [
          { longitude: -73.989, latitude: 40.733 },
          { longitude: -73.979, latitude: 40.743 }
        ],
        depart_at: departAt
      });

      expect(result.isError).toBeFalsy();
      expect(mockHttpRequest.mock.calls[0][0]).toContain(
        `depart_at=${encodeURIComponent(expected)}`
      );
    });

    it('names the rejected depart_at value and shows examples', async () => {
      const { httpRequest, mockHttpRequest } = setupHttpRequest();
      const result = await new DirectionsTool({ httpRequest }).run({
        coordinates: [
          { longitude: -73.989, latitude: 40.733 },
          { longitude: -73.979, latitude: 40.743 }
        ],
        depart_at: 'tomorrow at 9'
      });

      expect(result.isError).toBe(true);
      const text = (result.content[0] as { text: string }).text;
      expect(text).toContain("'tomorrow at 9'");
      expect(text).toContain('2026-07-20T09:30:00Z');
      expect(mockHttpRequest).not.toHaveBeenCalled();
    });

    it('rejects dates with invalid components', async () => {
      const { httpRequest } = setupHttpRequest();
      const tool = new DirectionsTool({ httpRequest });
      const baseCoordinates = [
        { longitude: -73.989, latitude: 40.733 },
        { longitude: -73.979, latitude: 40.743 }
      ];

      // Invalid time components
      const invalidDates = [
        '2025-13-05T10:30:00Z', // Invalid month (13)
        '2025-06-32T10:30:00Z', // Invalid day (32)
        '2025-06-05T24:30:00Z', // Invalid hour (24)
        '2025-06-05T10:60:00Z', // Invalid minute (60)
        '2025-06-05T10:30:60Z' // Invalid second (60)
      ];

      for (const date of invalidDates) {
        await expect(
          tool.run({
            coordinates: baseCoordinates,
            depart_at: date
          })
        ).resolves.toMatchObject({
          isError: true
        });
      }
    });

    it('depart_at accepts and converts YYYY-MM-DDThh:mm:ss format (seconds but no timezone)', async () => {
      const { httpRequest, mockHttpRequest } = setupHttpRequest();
      const tool = new DirectionsTool({ httpRequest });

      const dateTimeWithSeconds = '2025-06-05T10:30:45';
      const expectedConvertedDateTime = '2025-06-05T10:30'; // Without seconds

      await expect(
        tool.run({
          coordinates: [
            { longitude: -73.989, latitude: 40.733 },
            { longitude: -73.979, latitude: 40.743 }
          ],
          depart_at: dateTimeWithSeconds
        })
      ).resolves.not.toMatchObject({
        isError: true
      });

      // Verify the seconds were stripped in the API call
      const calledUrl = mockHttpRequest.mock.calls[0][0];
      expect(calledUrl).toContain(
        `depart_at=${encodeURIComponent(expectedConvertedDateTime)}`
      );
      expect(calledUrl).not.toContain(
        `depart_at=${encodeURIComponent(dateTimeWithSeconds)}`
      );
    });

    it('arrive_by accepts and converts YYYY-MM-DDThh:mm:ss format (seconds but no timezone)', async () => {
      const { httpRequest, mockHttpRequest } = setupHttpRequest();
      const tool = new DirectionsTool({ httpRequest });

      const dateTimeWithSeconds = '2025-06-05T10:30:45';
      const expectedConvertedDateTime = '2025-06-05T10:30'; // Without seconds

      await expect(
        tool.run({
          coordinates: [
            { longitude: -73.989, latitude: 40.733 },
            { longitude: -73.979, latitude: 40.743 }
          ],
          routing_profile: 'mapbox/driving',
          arrive_by: dateTimeWithSeconds
        })
      ).resolves.not.toMatchObject({
        isError: true
      });

      // Verify the seconds were stripped in the API call
      const calledUrl = mockHttpRequest.mock.calls[0][0];
      expect(calledUrl).toContain(
        `arrive_by=${encodeURIComponent(expectedConvertedDateTime)}`
      );
      expect(calledUrl).not.toContain(
        `arrive_by=${encodeURIComponent(dateTimeWithSeconds)}`
      );
    });
  });

  describe('arrive_by parameter validations', () => {
    it('accepts arrive_by with driving profile only', async () => {
      const validDateTime = '2025-06-05T10:30:00Z';
      const { httpRequest, mockHttpRequest } = setupHttpRequest();

      // Test with driving profile - should work
      await new DirectionsTool({ httpRequest }).run({
        coordinates: [
          { longitude: -74.1, latitude: 40.7 },
          { longitude: -74.2, latitude: 40.8 }
        ],
        routing_profile: 'mapbox/driving',
        arrive_by: validDateTime
      });

      expect(mockHttpRequest).toHaveBeenCalledTimes(1);
      const calledUrl = mockHttpRequest.mock.calls[0][0] as string;
      expect(calledUrl).toContain(
        `arrive_by=${encodeURIComponent(validDateTime)}`
      );
    });

    it('rejects arrive_by with non-driving profiles', async () => {
      const validDateTime = '2025-06-05T10:30:00Z';

      const { httpRequest } = setupHttpRequest();

      // Test with driving-traffic profile
      const result1 = await new DirectionsTool({ httpRequest }).run({
        coordinates: [
          { longitude: -74.1, latitude: 40.7 },
          { longitude: -74.2, latitude: 40.8 }
        ],
        routing_profile: 'mapbox/driving-traffic',
        arrive_by: validDateTime
      });

      expect(result1.isError).toBe(true);

      // Test with walking profile
      const result2 = await new DirectionsTool({ httpRequest }).run({
        coordinates: [
          { longitude: -74.1, latitude: 40.7 },
          { longitude: -74.2, latitude: 40.8 }
        ],
        routing_profile: 'mapbox/walking',
        arrive_by: validDateTime
      });

      expect(result2.isError).toBe(true);

      // Test with cycling profile
      const result3 = await new DirectionsTool({ httpRequest }).run({
        coordinates: [
          { longitude: -74.1, latitude: 40.7 },
          { longitude: -74.2, latitude: 40.8 }
        ],
        routing_profile: 'mapbox/cycling',
        arrive_by: validDateTime
      });

      expect(result3.isError).toBe(true);
    });

    it('rejects when both arrive_by and depart_at are provided', async () => {
      const { httpRequest } = setupHttpRequest();
      const result = await new DirectionsTool({ httpRequest }).run({
        coordinates: [
          { longitude: -74.1, latitude: 40.7 },
          { longitude: -74.2, latitude: 40.8 }
        ],
        routing_profile: 'mapbox/driving',
        depart_at: '2025-06-05T09:30:00Z',
        arrive_by: '2025-06-05T10:30:00Z'
      });

      expect(result.isError).toBe(true);
    });

    it('accepts valid ISO 8601 formats for arrive_by', async () => {
      const { httpRequest, mockHttpRequest } = setupHttpRequest();

      await new DirectionsTool({ httpRequest }).run({
        coordinates: [
          { longitude: -74.1, latitude: 40.7 },
          { longitude: -74.2, latitude: 40.8 }
        ],
        routing_profile: 'mapbox/driving',
        arrive_by: '2025-06-05T10:30:00Z'
      });

      expect(mockHttpRequest).toHaveBeenCalledTimes(1);
      mockHttpRequest.mockClear();

      // Test with timezone offset format
      await new DirectionsTool({ httpRequest }).run({
        coordinates: [
          { longitude: -74.1, latitude: 40.7 },
          { longitude: -74.2, latitude: 40.8 }
        ],
        routing_profile: 'mapbox/driving',
        arrive_by: '2025-06-05T10:30:00+02:00'
      });

      expect(mockHttpRequest).toHaveBeenCalledTimes(1);
      mockHttpRequest.mockClear();

      // Test with simple time format (no seconds, no timezone)
      await new DirectionsTool({ httpRequest }).run({
        coordinates: [
          { longitude: -74.1, latitude: 40.7 },
          { longitude: -74.2, latitude: 40.8 }
        ],
        routing_profile: 'mapbox/driving',
        arrive_by: '2025-06-05T10:30'
      });

      expect(mockHttpRequest).toHaveBeenCalledTimes(1);
    });

    it('rejects invalid formats for arrive_by', async () => {
      const invalidFormats = [
        // Invalid date formats
        '2025/06/05T10:30:00Z',
        '5-6-2025T10:30:00Z',
        '2025-6-5T10:30:00Z',

        // Invalid time formats
        '2025-06-05T1:30:00Z',
        '2025-06-05T10-30-00Z',

        // Completely wrong formats
        '10:30 June 5, 2025',
        'June 5, 2025 10:30 AM',
        'Tomorrow at 10:30'
      ];

      for (const format of invalidFormats) {
        const { httpRequest } = setupHttpRequest();
        const result = await new DirectionsTool({ httpRequest }).run({
          coordinates: [
            { longitude: -74.1, latitude: 40.7 },
            { longitude: -74.2, latitude: 40.8 }
          ],
          routing_profile: 'mapbox/driving',
          arrive_by: format
        });

        expect(result.isError).toBe(true);
      }
    });

    it('validates date and time component ranges for arrive_by', async () => {
      const invalidDates = [
        '2025-13-05T10:30:00Z', // Invalid month (13)
        '2025-06-32T10:30:00Z', // Invalid day (32)
        '2025-02-30T10:30:00Z', // Invalid day in February
        '2025-06-05T24:30:00Z', // Invalid hour (24)
        '2025-06-05T10:60:00Z', // Invalid minute (60)
        '2025-06-05T10:30:60Z' // Invalid second (60)
      ];

      for (const date of invalidDates) {
        const { httpRequest } = setupHttpRequest();
        const result = await new DirectionsTool({ httpRequest }).run({
          coordinates: [
            { longitude: -74.1, latitude: 40.7 },
            { longitude: -74.2, latitude: 40.8 }
          ],
          routing_profile: 'mapbox/driving',
          arrive_by: date
        });

        expect(result.isError).toBe(true);
      }
    });
  });

  it('validates geometries enum values', async () => {
    const { httpRequest } = setupHttpRequest({
      ok: true,
      json: async () => ({ routes: [], waypoints: [] })
    });
    const tool = new DirectionsTool({ httpRequest });

    // Valid values: 'none' and 'geojson'
    await expect(
      tool.run({
        coordinates: [
          { longitude: -73.989, latitude: 40.733 },
          { longitude: -73.979, latitude: 40.743 }
        ],
        geometries: 'none'
      })
    ).resolves.not.toMatchObject({
      isError: true
    });

    await expect(
      tool.run({
        coordinates: [
          { longitude: -73.989, latitude: 40.733 },
          { longitude: -73.979, latitude: 40.743 }
        ],
        geometries: 'geojson'
      })
    ).resolves.not.toMatchObject({
      isError: true
    });

    // Invalid values: 'polyline' and 'polyline6' were removed
    // Test with invalid string values (runtime validation)
    await expect(
      tool.run({
        coordinates: [
          { longitude: -73.989, latitude: 40.733 },
          { longitude: -73.979, latitude: 40.743 }
        ],
        /* eslint-disable-next-line @typescript-eslint/ban-ts-comment */
        // @ts-ignore - Testing with invalid value for runtime validation
        geometries: 'polyline'
      })
    ).resolves.toMatchObject({
      isError: true
    });

    await expect(
      tool.run({
        coordinates: [
          { longitude: -73.989, latitude: 40.733 },
          { longitude: -73.979, latitude: 40.743 }
        ],
        /* eslint-disable-next-line @typescript-eslint/ban-ts-comment */
        // @ts-ignore - Testing with invalid value for runtime validation
        geometries: 'polyline6'
      })
    ).resolves.toMatchObject({
      isError: true
    });
  });

  describe('Map payload integration', () => {
    it('does not declare meta.ui.resourceUri (rendering goes through render_map_tool)', () => {
      const { httpRequest } = setupHttpRequest();
      const tool = new DirectionsTool({ httpRequest });
      expect(
        (tool as { meta?: { ui?: { resourceUri?: string } } }).meta
      ).toBeUndefined();
    });

    function mockHttpRequestForGeometry(
      responseOverride?: Record<string, unknown>
    ) {
      const withGeometry = responseOverride ?? {
        routes: [
          {
            geometry: {
              type: 'LineString',
              coordinates: [
                [-74.0, 40.7],
                [-74.01, 40.71]
              ]
            },
            distance: 1500,
            duration: 180,
            legs: []
          }
        ],
        waypoints: [
          { location: [-74.0, 40.7], name: '' },
          { location: [-74.01, 40.71], name: '' }
        ],
        code: 'Ok'
      };
      // The real API omits geometry from its response when geometries=none
      // is requested — mirror that so the "geometries=none" test's own
      // response (and thus the tool's text output) stays realistic.
      const withoutGeometry = {
        ...withGeometry,
        routes: (withGeometry.routes as Array<Record<string, unknown>>).map(
          (route) => ({ ...route, geometry: undefined })
        )
      };

      return vi.fn<HttpRequest>(async (input) => {
        const response = String(input).includes('geometries=geojson')
          ? withGeometry
          : withoutGeometry;
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => response,
          text: async () => JSON.stringify(response)
        } as Response;
      });
    }

    it.each([
      ['depart_at', '2025-06-05 10:30:00', '2025-06-05T10:30'],
      ['arrive_by', '2025-06-05T10:30:00.000+0200', '2025-06-05T10:30:00+02:00']
    ])(
      'puts the normalized %s in the self-fetch ref, so the map asks for the same route',
      async (field, given, expected) => {
        const result = await new DirectionsTool({
          httpRequest: mockHttpRequestForGeometry()
        }).run(
          {
            coordinates: [
              { longitude: -74.0, latitude: 40.7 },
              { longitude: -74.01, latitude: 40.71 }
            ],
            routing_profile: 'mapbox/driving',
            [field]: given
          },
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          {
            http: { authInfo: { token: tokenFor('account-test-directions') } }
          } as any
        );

        expect(result.isError).toBe(false);
        const ref = (
          result.structuredContent as { mapboxRender?: { ref?: string } }
        ).mapboxRender?.ref;
        const { resolveSelfFetchRef } =
          await import('../../../src/utils/selfFetchRef.js');
        const params = resolveSelfFetchRef(ref!)?.selfFetch?.[0]?.params as
          | Record<string, unknown>
          | undefined;
        expect(params?.[field]).toBe(expected);
      }
    );

    it("attaches a self-fetch mapboxRender ref that carries the call's own params (not server-computed geometry)", async () => {
      const httpRequestFn = mockHttpRequestForGeometry();
      const token = tokenFor('account-test-directions');
      const result = await new DirectionsTool({
        httpRequest: httpRequestFn
      }).run(
        {
          coordinates: [
            { longitude: -74.0, latitude: 40.7 },
            { longitude: -74.01, latitude: 40.71 }
          ],
          geometries: 'geojson'
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { http: { authInfo: { token } } } as any
      );

      expect(result.isError).toBe(false);
      // No inline UI block — content is text-only; rendering is the LLM's
      // job via render_map_tool with the mapboxRender ref passed through.
      expect(result.content.length).toBe(1);
      expect((result.content[0] as { type: string }).type).toBe('text');

      // Only ONE Directions API call is made — the map preview no longer
      // needs its own separate geometry re-fetch server-side.
      expect(httpRequestFn).toHaveBeenCalledTimes(1);

      // The ref is self-describing (no server-side store, no owner needed)
      // — resolving it doesn't depend on this test's `token`/account at all.
      const sc = result.structuredContent as
        | { mapboxRender?: { ref?: string } }
        | undefined;
      const ref = sc?.mapboxRender?.ref;
      expect(typeof ref).toBe('string');
      expect(ref).toMatch(/^mapbox:\/\/selffetch\/directions\?data=/);

      const { resolveSelfFetchRef } =
        await import('../../../src/utils/selfFetchRef.js');
      const payload = resolveSelfFetchRef(ref!);
      expect(payload?.selfFetch).toEqual([
        {
          tool: 'directions',
          params: expect.objectContaining({
            coordinates: [
              { longitude: -74.0, latitude: 40.7 },
              { longitude: -74.01, latitude: 40.71 }
            ]
          })
        }
      ]);
    });

    it('attaches the same kind of self-fetch ref when geometries="none" (map preview never depends on it)', async () => {
      const httpRequestFn = mockHttpRequestForGeometry();
      const token = tokenFor('account-test-directions-none');
      const result = await new DirectionsTool({
        httpRequest: httpRequestFn
      }).run(
        {
          coordinates: [
            { longitude: -74.0, latitude: 40.7 },
            { longitude: -74.01, latitude: 40.71 }
          ],
          geometries: 'none'
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { http: { authInfo: { token } } } as any
      );

      expect(result.isError).toBe(false);
      // The tool's own response stays compact - no geometry echoed back.
      expect(result.content[0]).toMatchObject({ type: 'text' });
      expect((result.content[0] as { text: string }).text).not.toContain(
        'LineString'
      );
      // Still exactly one Directions API call — no second map-only fetch.
      expect(httpRequestFn).toHaveBeenCalledTimes(1);

      const sc = result.structuredContent as
        | { mapboxRender?: { ref?: string } }
        | undefined;
      expect(sc?.mapboxRender?.ref).toMatch(
        /^mapbox:\/\/selffetch\/directions\?data=/
      );
    });

    it('still attaches a self-fetch mapboxRender ref when the response is large enough to trigger the summary path', async () => {
      // A geojson response large enough (>50KB) to take the summary path.
      const bigGeometry = {
        type: 'LineString',
        coordinates: Array.from({ length: 4000 }, (_, i) => [
          i * 0.001,
          i * 0.001
        ])
      };
      const largeResponse = {
        routes: [{ distance: 1500, duration: 180, geometry: bigGeometry }],
        waypoints: [
          { location: [-74.0, 40.7], name: '' },
          { location: [-74.01, 40.71], name: '' }
        ],
        code: 'Ok'
      };
      const httpRequestFn = mockHttpRequestForGeometry(largeResponse);
      const token = tokenFor('account-test-directions-large');

      const result = await new DirectionsTool({
        httpRequest: httpRequestFn
      }).run(
        {
          coordinates: [
            { longitude: -74.0, latitude: 40.7 },
            { longitude: -74.01, latitude: 40.71 }
          ],
          geometries: 'geojson'
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        { http: { authInfo: { token } } } as any
      );

      expect(result.isError).toBe(false);

      // Confirm we actually exercised the large-response summary path...
      const textBlock = result.content.find(
        (c) => (c as { type?: string }).type === 'text'
      ) as { text?: string } | undefined;
      expect(textBlock?.text).toContain('exceeds context limit');
      expect(textBlock?.text).toMatch(/mapbox:\/\/response\/directions\?data=/);

      // ...and that a self-fetch mapboxRender ref is still attached
      // alongside it (distinct from the mapbox://response/ ref above,
      // which reads back the full JSON, not the map).
      const sc = result.structuredContent as
        | { mapboxRender?: { ref?: string } }
        | undefined;
      expect(sc?.mapboxRender?.ref).toMatch(
        /^mapbox:\/\/selffetch\/directions\?data=/
      );
    });

    describe('geometries="geojson" returns coordinates directly for both short and long trips', () => {
      // A realistic *cleaned* shape for a long trip fetched with the new
      // default overview=simplified: still just a few dozen coordinate
      // pairs (confirmed live against the real Directions API for a real
      // London->Edinburgh route: 46 points, ~4.7KB total), unlike overview
      // =full's tens of thousands. cleanResponseData is identity-mocked in
      // this file's beforeEach, so this fixture stands in for its own
      // output directly.
      function longRouteResponse() {
        const geometry = {
          type: 'LineString',
          coordinates: Array.from({ length: 46 }, (_, i) => [
            -0.1278 + i * 0.065,
            51.5074 + i * 0.0967
          ])
        };
        return {
          code: 'Ok',
          routes: [
            {
              distance: 671000,
              duration: 26400,
              geometry,
              leg_summaries: ['A1, M1, A68'],
              intersecting_admins: ['GBR'],
              notifications_summary: [],
              incidents_summary: [
                {
                  type: 'construction',
                  impact: 'major',
                  affected_road_names: ['A1']
                }
              ],
              num_legs: 1,
              average_speed_kph: 91
              // No congestion_information -- overview=simplified can't
              // request the congestion annotation (see
              // buildDirectionsRequestUrl.ts).
            }
          ],
          waypoints: [
            { location: [-0.1278, 51.5074], name: '' },
            { location: [-3.1883, 55.9533], name: '' }
          ]
        };
      }

      function shortRouteResponse() {
        return {
          code: 'Ok',
          routes: [
            {
              distance: 1500,
              duration: 180,
              geometry: {
                type: 'LineString',
                coordinates: [
                  [-74.0, 40.7],
                  [-74.005, 40.705],
                  [-74.01, 40.71]
                ]
              },
              leg_summaries: ['Main St'],
              num_legs: 1,
              average_speed_kph: 30
            }
          ],
          waypoints: [
            { location: [-74.0, 40.7], name: '' },
            { location: [-74.01, 40.71], name: '' }
          ]
        };
      }

      it('returns geometry directly, with no mapbox://temp/ fallback, for a long trip', async () => {
        const httpRequestFn = mockHttpRequestForGeometry(longRouteResponse());
        const result = await new DirectionsTool({
          httpRequest: httpRequestFn
        }).run({
          coordinates: [
            { longitude: -0.1278, latitude: 51.5074 },
            { longitude: -3.1883, latitude: 55.9533 }
          ],
          geometries: 'geojson'
        });

        expect(result.isError).toBe(false);
        const text = (result.content[0] as { text: string }).text;
        expect(text).not.toContain('mapbox://temp/');
        expect(text).not.toContain('exceeds context limit');
        expect(Buffer.byteLength(text, 'utf8')).toBeLessThan(50 * 1024);

        const sc = result.structuredContent as {
          routes?: Array<{ geometry?: { coordinates?: unknown[] } }>;
        };
        expect(sc.routes?.[0]?.geometry?.coordinates?.length).toBe(46);
      });

      it('returns geometry directly, in the same response shape, for a short trip', async () => {
        const httpRequestFn = mockHttpRequestForGeometry(shortRouteResponse());
        const result = await new DirectionsTool({
          httpRequest: httpRequestFn
        }).run({
          coordinates: [
            { longitude: -74.0, latitude: 40.7 },
            { longitude: -74.01, latitude: 40.71 }
          ],
          geometries: 'geojson'
        });

        expect(result.isError).toBe(false);
        const text = (result.content[0] as { text: string }).text;
        expect(text).not.toContain('mapbox://temp/');

        const sc = result.structuredContent as {
          routes?: Array<{ geometry?: { coordinates?: unknown[] } }>;
        };
        expect(sc.routes?.[0]?.geometry?.coordinates?.length).toBe(3);
      });

      it('requests overview=simplified by default for the long trip (the actual fix)', async () => {
        const httpRequestFn = mockHttpRequestForGeometry(longRouteResponse());
        await new DirectionsTool({ httpRequest: httpRequestFn }).run({
          coordinates: [
            { longitude: -0.1278, latitude: 51.5074 },
            { longitude: -3.1883, latitude: 55.9533 }
          ],
          geometries: 'geojson'
        });

        const calledUrl = httpRequestFn.mock.calls[0][0] as string;
        expect(calledUrl).toContain('overview=simplified');
      });
    });
  });

  describe('Route selection elicitation', () => {
    const twoCoords = [
      { longitude: -74.006, latitude: 40.7128 },
      { longitude: -71.0589, latitude: 42.3601 }
    ];

    function multiRouteResponse(count: number) {
      return {
        code: 'Ok',
        routes: Array.from({ length: count }, (_, i) => ({
          distance: 100000 + i * 1000,
          duration: 3600 + i * 60,
          legs: []
        })),
        waypoints: [
          { location: [-74.006, 40.7128], name: '' },
          { location: [-71.0589, 42.3601], name: '' }
        ]
      };
    }

    function createMockServer(elicitResponse?: {
      action: 'accept' | 'decline';
      content?: Record<string, unknown>;
    }) {
      return {
        server: {
          elicitInput: vi.fn().mockResolvedValue(
            elicitResponse ?? {
              action: 'accept',
              content: { selectedIndex: '0' }
            }
          ),
          sendLoggingMessage: vi.fn()
        },
        registerTool: vi.fn()
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any;
    }

    it('triggers elicitation when 2+ routes are returned', async () => {
      const { httpRequest } = setupHttpRequest({
        json: async () => multiRouteResponse(3)
      });
      const tool = new DirectionsTool({ httpRequest });
      const mockServer = createMockServer();
      tool.installTo(mockServer);

      await tool.run({ coordinates: twoCoords });

      expect(mockServer.server.elicitInput).toHaveBeenCalledOnce();
      const call = mockServer.server.elicitInput.mock.calls[0][0];
      expect(call.mode).toBe('form');
      expect(call.requestedSchema.properties.selectedIndex.enum).toEqual([
        '0',
        '1',
        '2'
      ]);
    });

    it('does not trigger elicitation when only one route is returned', async () => {
      const { httpRequest } = setupHttpRequest({
        json: async () => multiRouteResponse(1)
      });
      const tool = new DirectionsTool({ httpRequest });
      const mockServer = createMockServer();
      tool.installTo(mockServer);

      const result = await tool.run({ coordinates: twoCoords });

      expect(mockServer.server.elicitInput).not.toHaveBeenCalled();
      const sc = result.structuredContent as { routes?: unknown[] };
      expect(sc.routes).toHaveLength(1);
    });

    it('filters to the selected route and threads selectedRouteIndex into the self-fetch ref', async () => {
      const { httpRequest } = setupHttpRequest({
        json: async () => multiRouteResponse(3)
      });
      const tool = new DirectionsTool({ httpRequest });
      const mockServer = createMockServer({
        action: 'accept',
        content: { selectedIndex: '2' }
      });
      tool.installTo(mockServer);

      const result = await tool.run({ coordinates: twoCoords });

      expect(result.isError).toBe(false);
      const sc = result.structuredContent as {
        routes?: Array<{ distance: number }>;
        mapboxRender?: { ref?: string };
      };
      expect(sc.routes).toHaveLength(1);
      expect(sc.routes?.[0].distance).toBe(102000); // routes[2]

      const { resolveSelfFetchRef } =
        await import('../../../src/utils/selfFetchRef.js');
      const payload = resolveSelfFetchRef(sc.mapboxRender!.ref!);
      expect(payload?.selfFetch?.[0]).toMatchObject({
        tool: 'directions',
        params: expect.objectContaining({ selectedRouteIndex: 2 })
      });
    });

    it('returns all routes and no selectedRouteIndex when the user declines', async () => {
      const { httpRequest } = setupHttpRequest({
        json: async () => multiRouteResponse(3)
      });
      const tool = new DirectionsTool({ httpRequest });
      const mockServer = createMockServer({ action: 'decline' });
      tool.installTo(mockServer);

      const result = await tool.run({ coordinates: twoCoords });

      const sc = result.structuredContent as {
        routes?: unknown[];
        mapboxRender?: { ref?: string };
      };
      expect(sc.routes).toHaveLength(3);

      const { resolveSelfFetchRef } =
        await import('../../../src/utils/selfFetchRef.js');
      const payload = resolveSelfFetchRef(sc.mapboxRender!.ref!);
      expect(payload?.selfFetch?.[0]?.params).not.toHaveProperty(
        'selectedRouteIndex'
      );
    });

    it('falls back to all routes when elicitation is unsupported or errors', async () => {
      const { httpRequest } = setupHttpRequest({
        json: async () => multiRouteResponse(3)
      });
      const tool = new DirectionsTool({ httpRequest });
      const mockServer = {
        server: {
          elicitInput: vi
            .fn()
            .mockRejectedValue(new Error('Elicitation not supported')),
          sendLoggingMessage: vi.fn()
        },
        registerTool: vi.fn()
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any;
      tool.installTo(mockServer);

      const result = await tool.run({ coordinates: twoCoords });

      expect(result.isError).toBe(false);
      const sc = result.structuredContent as { routes?: unknown[] };
      expect(sc.routes).toHaveLength(3);
    });

    it('skips elicitation entirely when no server is installed', async () => {
      const { httpRequest } = setupHttpRequest({
        json: async () => multiRouteResponse(3)
      });
      const tool = new DirectionsTool({ httpRequest });
      // Not installed to any server — tool.server is undefined.

      const result = await tool.run({ coordinates: twoCoords });

      expect(result.isError).toBe(false);
      const sc = result.structuredContent as { routes?: unknown[] };
      expect(sc.routes).toHaveLength(3);
    });
  });
});

describe('DirectionsTool — large response ref', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('gives the model a short ref carrying the inputs, never the route itself', async () => {
    // A geojson response well over the 50KB threshold.
    const bigGeometry = {
      type: 'LineString',
      coordinates: Array.from({ length: 8000 }, (_, i) => [
        i * 0.001,
        i * 0.001
      ])
    };
    const largeResponse = {
      code: 'Ok',
      routes: [{ distance: 1, duration: 1, geometry: bigGeometry }],
      waypoints: []
    };
    const { httpRequest } = setupHttpRequest({
      json: async () => largeResponse
    });

    const input = {
      coordinates: [
        { longitude: -73.989, latitude: 40.733 },
        { longitude: -73.979, latitude: 40.743 }
      ],
      geometries: 'geojson' as const,
      exclude: 'toll'
    };
    const result = await new DirectionsTool({ httpRequest }).run(input);

    const text = (result.content ?? [])
      .map((c) => (c as { text?: string }).text ?? '')
      .join('\n');
    expect(text).not.toContain('mapbox://temp/');
    // The whole text the model sees stays small, unlike the response.
    expect(text.length).toBeLessThan(4 * 1024);
    const uri = text.match(/mapbox:\/\/response\/directions\?data=\S+/)?.[0];
    expect(uri).toBeTruthy();

    const spec = resolveResponseRef(uri as string);
    expect(spec?.tool).toBe('directions');
    expect(spec?.input).toMatchObject(input);
    // No server-side store is involved.
    expect(temporaryResourceManager.count()).toBe(0);
  });
});
