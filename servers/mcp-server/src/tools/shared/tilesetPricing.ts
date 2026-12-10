// Copyright (c) Mapbox, Inc.
// Licensed under the MIT License.

// List prices from the pricing page as of December 2026. The API quotes CU only, so the tool
// does the arithmetic the user asks for; it can't see how much of the allowance is used.
export const PRICING_URL = 'https://www.mapbox.com/pricing#data';
const FREE_CU_PER_MONTH = 20;
const FREE_MB_PER_MONTH = 10_000;
const MAX_USD_PER_CU = 0.9;
const FREE_HOSTING_DAYS_PER_MONTH = 750;
const MAX_USD_PER_HOSTING_DAY = 0.0137;

export const COST_NOTE =
  'A publish is billed per CU and per MB of data processed, beyond free monthly allowances, and a published ' +
  `tileset is also billed for each day it is hosted, until it is deleted. Rates: ${PRICING_URL}`;

const usd = (amount: number) => `$${amount.toFixed(2)}`;

/** What a publish of `cu` costs against the free monthly allowances, at list prices. */
export function publishCost(cu: number): string {
  const processing =
    cu <= FREE_CU_PER_MONTH
      ? `The first ${FREE_CU_PER_MONTH} CU and ${FREE_MB_PER_MONTH.toLocaleString('en-US')} MB processed each month ` +
        `are free, so this publish costs nothing unless the account has already used more than ` +
        `${+(FREE_CU_PER_MONTH - cu).toFixed(2)} CU this month; past that, it is at most ${usd(cu * MAX_USD_PER_CU)}.`
      : `That is more than the ${FREE_CU_PER_MONTH} CU free each month, so it costs at most ` +
        `${usd(cu * MAX_USD_PER_CU)} (up to ${usd(MAX_USD_PER_CU)} a CU), less any allowance left this month.`;
  return (
    `${processing} Once published, hosting is free for the first ${FREE_HOSTING_DAYS_PER_MONTH} tileset-days ` +
    `a month across the account (about ${FREE_HOSTING_DAYS_PER_MONTH / 30} tilesets hosted all month), then up to ` +
    `${usd(MAX_USD_PER_HOSTING_DAY * 30)} a month per tileset, until it is deleted. The tool can't see this ` +
    `month's usage; the account's statistics page in Mapbox shows it. List prices: ${PRICING_URL}`
  );
}
