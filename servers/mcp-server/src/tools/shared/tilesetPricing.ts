// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

// The API quotes CU only, and what a CU costs depends on the account's free allowance left,
// monthly volume discounts and any custom rate, none of which the tool can see.
export const BILLING = [
  'A publish is billed per CU and per MB of data processed, and a published tileset for each day it is ' +
    "hosted, until it is deleted. Each month starts with a free allowance, and the price per CU depends on the account's monthly volume and plan.",
  'Pricing: https://www.mapbox.com/pricing#data',
  "This month's usage, up to a day behind: https://console.mapbox.com/account/statistics/",
  'Usage alerts: https://console.mapbox.com/account/settings/usage-thresholds'
].join('\n');

export const COST_NOTE = `Give the cost in CU as quoted, not in money.\n${BILLING}\n`;
