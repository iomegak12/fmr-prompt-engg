// @ts-check
/**
 * Security master and price reference data.
 *
 * `security_master` is overwritten in place on update, not versioned by
 * effective date (HLD 6.5) — a mistyped sector therefore silently reclassifies
 * PAST allocation views, which is why the update arrives as a validated,
 * archived, logged file rather than as DBA SQL (LLD 10.5).
 *
 * `security_price` is retained BY DATE rather than replaced. That retention is
 * what makes a rebuild of any past As-Of date possible (HLD 6.3).
 *
 * @module modules/securitymaster
 */

/** @typedef {import('pg').PoolClient} Tx */

/**
 * Upsert securities on ISIN.
 *
 * @param {Tx} tx
 * @param {{ isin: string, securityName: string, tradingSymbol: string, assetClass: string, sector: string|null }[]} securities
 * @returns {Promise<number>}
 */
export async function upsertSecurities(tx, securities) {
  if (securities.length === 0) return 0;

  /** @type {string[]} */
  const values = [];
  /** @type {any[]} */
  const params = [];
  securities.forEach((s, i) => {
    const b = i * 5;
    values.push(`($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5})`);
    // An empty sector field in the file means ABSENT and must become NULL, not
    // the empty string. BRD FR-27 needs the distinction between "genuinely
    // unclassified" and "not filled in yet" to survive into the database.
    params.push(s.isin, s.securityName, s.tradingSymbol, s.assetClass, s.sector || null);
  });

  const { rowCount } = await tx.query(
    `INSERT INTO security_master (isin, security_name, trading_symbol, asset_class, sector)
     VALUES ${values.join(', ')}
     ON CONFLICT (isin) DO UPDATE
        SET security_name  = EXCLUDED.security_name,
            trading_symbol = EXCLUDED.trading_symbol,
            asset_class    = EXCLUDED.asset_class,
            sector         = EXCLUDED.sector,
            updated_at     = now()`,
    params,
  );
  return rowCount ?? 0;
}

/**
 * Insert previous-close prices, retaining prior dates.
 *
 * @param {Tx} tx
 * @param {{ isin: string, priceDate: string, closePrice: string }[]} prices
 * @returns {Promise<number>}
 */
export async function upsertPrices(tx, prices) {
  if (prices.length === 0) return 0;

  /** @type {string[]} */
  const values = [];
  /** @type {any[]} */
  const params = [];
  prices.forEach((p, i) => {
    const b = i * 3;
    values.push(`($${b + 1}, $${b + 2}, $${b + 3})`);
    params.push(p.isin, p.priceDate, p.closePrice);
  });

  const { rowCount } = await tx.query(
    `INSERT INTO security_price (isin, price_date, close_price)
     VALUES ${values.join(', ')}
     ON CONFLICT (isin, price_date) DO UPDATE
        SET close_price = EXCLUDED.close_price, loaded_at = now()`,
    params,
  );
  return rowCount ?? 0;
}

/**
 * Prices for one date, as an ISIN-keyed map of raw NUMERIC strings.
 *
 * Returned as strings, never numbers — MC-02. `Money.fromNumeric` throws if
 * that is ever violated.
 *
 * @param {Tx} tx
 * @param {string} priceDate ISO
 * @returns {Promise<Map<string, string>>}
 */
export async function loadPricesForDate(tx, priceDate) {
  const { rows } = await tx.query(
    'SELECT isin, close_price FROM security_price WHERE price_date = $1',
    [priceDate],
  );
  return new Map(rows.map((r) => [r.isin, r.close_price]));
}

/**
 * Reference attributes for allocation grouping.
 *
 * @param {Tx} tx
 * @returns {Promise<Map<string, { assetClass: string, sector: string|null }>>}
 */
export async function loadSecurityRefs(tx) {
  const { rows } = await tx.query('SELECT isin, asset_class, sector FROM security_master');
  return new Map(rows.map((r) => [r.isin, { assetClass: r.asset_class, sector: r.sector }]));
}
