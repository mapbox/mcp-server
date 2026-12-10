// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

import { describe, it, expect } from 'vitest';
import { publishCost } from '../../../src/tools/shared/tilesetPricing.js';

describe('publishCost', () => {
  it('says a publish within the monthly allowance costs nothing unless it is used up', () => {
    expect(publishCost(0.61)).toContain(
      'this publish costs nothing unless the account has already used more than 19.39 CU this month; past that, it is at most $0.55.'
    );
  });

  it('gives the most a publish past the allowance can cost', () => {
    expect(publishCost(30)).toContain(
      'costs at most $27.00 (up to $0.90 a CU)'
    );
  });

  it('includes the recurring hosting charge', () => {
    expect(publishCost(1)).toContain(
      'hosting is free for the first 750 tileset-days a month across the account (about 25 tilesets hosted all month), then up to $0.41 a month per tileset'
    );
  });
});
