// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

// The API estimates compute usage in CU even for accounts billed by tiled area.
export const BILLING = [
  "Actual charges depend on the account's pricing plan and usage. Daily hosting charges may apply until the tileset is deleted.",
  'Pricing: https://www.mapbox.com/pricing#data',
  "This month's usage, up to a day behind: https://console.mapbox.com/account/statistics/",
  'Usage alerts: https://console.mapbox.com/account/settings/usage-thresholds'
].join('\n');

export const COST_NOTE = `Show the quoted estimate in CU without converting it to a price. Include any billing note from the API.\n${BILLING}\n`;
