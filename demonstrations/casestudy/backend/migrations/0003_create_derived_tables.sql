-- ============================================================================
-- 0003 — Derived tables (LLD 6.8 to 6.13)
--
-- Every figure the dashboard displays is a STORED COLUMN here. Nothing is
-- calculated at read time (HLD ADR-04, LLD 20.3). These tables are deleted and
-- recomputed on every batch run — with one exception, called out below.
--
-- Money is stored at 4dp even though the API returns 2dp. Intermediate FIFO
-- sums are computed and stored at 4dp so rounding happens exactly once, at the
-- presentation boundary (LLD 25). Rounding each lot to 2dp before summing would
-- accumulate error across a 200-lot security.
-- ============================================================================

-- Up Migration

-- ---------------------------------------------------------------------------
-- fifo_lot (LLD 6.8) — derived, rebuilt in full every run (HLD ADR-05)
-- ---------------------------------------------------------------------------
CREATE TABLE fifo_lot (
    id               BIGINT        GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    demat_account_id BIGINT        NOT NULL,
    isin             CHAR(12)      NOT NULL,
    as_of_date       DATE          NOT NULL,
    lot_sequence     INTEGER       NOT NULL,
    buy_date         DATE          NOT NULL,
    quantity         NUMERIC(18,4) NOT NULL,
    buy_price        NUMERIC(19,4) NOT NULL,
    invested_cost    NUMERIC(19,4) NOT NULL,

    CONSTRAINT fk_lot_account  FOREIGN KEY (demat_account_id) REFERENCES demat_account (id),
    CONSTRAINT fk_lot_security FOREIGN KEY (isin)             REFERENCES security_master (isin),
    CONSTRAINT uq_lot_natural  UNIQUE (demat_account_id, isin, as_of_date, lot_sequence),
    CONSTRAINT ck_lot_qty      CHECK (quantity > 0),
    CONSTRAINT ck_lot_price    CHECK (buy_price > 0)
);

COMMENT ON COLUMN fifo_lot.lot_sequence  IS '1-based, oldest first. This IS the FIFO order, and the modal renders lots by it.';
COMMENT ON COLUMN fifo_lot.invested_cost IS 'quantity x buy_price (BRD BR-02), stored at 4dp.';

-- ---------------------------------------------------------------------------
-- holding_valuation (LLD 6.9) — derived
--
-- One row per held security per As-Of date. Every figure the dashboard shows
-- for a holding is a column here.
-- ---------------------------------------------------------------------------
CREATE TABLE holding_valuation (
    id                       BIGINT        GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    demat_account_id         BIGINT        NOT NULL,
    isin                     CHAR(12)      NOT NULL,
    as_of_date               DATE          NOT NULL,
    quantity                 NUMERIC(18,4) NOT NULL,
    invested_cost            NUMERIC(19,4) NOT NULL,
    average_cost             NUMERIC(19,4) NOT NULL,
    price_available          BOOLEAN       NOT NULL,
    current_price            NUMERIC(19,4),
    current_value            NUMERIC(19,4),
    unrealised_pnl_amount    NUMERIC(19,4),
    unrealised_pnl_percent   NUMERIC(9,4),
    portfolio_weight_percent NUMERIC(9,4),
    excluded_from_ranking    BOOLEAN       NOT NULL DEFAULT false,

    CONSTRAINT fk_holding_val_account  FOREIGN KEY (demat_account_id) REFERENCES demat_account (id),
    CONSTRAINT fk_holding_val_security FOREIGN KEY (isin)             REFERENCES security_master (isin),
    CONSTRAINT uq_holding_val_natural  UNIQUE (demat_account_id, isin, as_of_date),

    -- This constraint makes the BR-12 state machine impossible to violate from
    -- application code: a row cannot claim a price is available while carrying
    -- a null price.
    CONSTRAINT ck_holding_val_price_state CHECK (
        price_available = false
        OR (current_price IS NOT NULL AND current_value IS NOT NULL)
    )
);

CREATE INDEX idx_holding_val_account_date ON holding_valuation (demat_account_id, as_of_date);

COMMENT ON COLUMN holding_valuation.price_available       IS 'false where no previous close exists for the As-Of date (BRD BR-12).';
COMMENT ON COLUMN holding_valuation.excluded_from_ranking IS 'true where invested cost is zero or price is unavailable (LLD 24.6, VR-23).';

-- ---------------------------------------------------------------------------
-- portfolio_summary (LLD 6.10) — derived
--
-- This table encodes a decision the BRD did not make. BR-12 excludes a
-- price-unavailable holding from "valuation totals" but is silent on its
-- invested cost. Retaining the cost while removing the value would understate
-- total unrealised P&L by exactly that holding's invested cost — enough, on a
-- large holding, to show a loss on a gaining portfolio.
--
-- ALL THREE TOTALS THEREFORE EXCLUDE THE SAME SET.
-- ---------------------------------------------------------------------------
CREATE TABLE portfolio_summary (
    id                          BIGINT        GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    demat_account_id            BIGINT        NOT NULL,
    as_of_date                  DATE          NOT NULL,
    total_current_value         NUMERIC(19,4) NOT NULL,
    total_invested_cost         NUMERIC(19,4) NOT NULL,
    total_unrealised_pnl_amount NUMERIC(19,4) NOT NULL,
    holding_count               INTEGER       NOT NULL,
    excluded_holding_count      INTEGER       NOT NULL DEFAULT 0,

    CONSTRAINT fk_summary_account FOREIGN KEY (demat_account_id) REFERENCES demat_account (id),
    CONSTRAINT uq_summary_natural UNIQUE (demat_account_id, as_of_date),
    CONSTRAINT ck_summary_counts  CHECK (holding_count >= 0 AND excluded_holding_count >= 0)
);

COMMENT ON COLUMN portfolio_summary.total_invested_cost IS 'Summed over THE SAME valued holdings as total_current_value. See the table note in LLD 6.10.';

-- ---------------------------------------------------------------------------
-- allocation_aggregate (LLD 6.11) — derived
-- Serves both the asset allocation donut (FR-22) and the sector chart (FR-23).
-- ---------------------------------------------------------------------------
CREATE TABLE allocation_aggregate (
    id               BIGINT        GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    demat_account_id BIGINT        NOT NULL,
    as_of_date       DATE          NOT NULL,
    allocation_type  VARCHAR(12)   NOT NULL,
    label            VARCHAR(64)   NOT NULL,
    current_value    NUMERIC(19,4) NOT NULL,
    percent          NUMERIC(9,4)  NOT NULL,
    holding_count    INTEGER       NOT NULL,

    CONSTRAINT fk_allocation_account FOREIGN KEY (demat_account_id) REFERENCES demat_account (id),
    CONSTRAINT uq_allocation_natural UNIQUE (demat_account_id, as_of_date, allocation_type, label),
    CONSTRAINT ck_allocation_type    CHECK (allocation_type IN ('ASSET_CLASS', 'SECTOR'))
);

COMMENT ON COLUMN allocation_aggregate.label IS 'Asset class or sector name; "Unclassified" where the security sector is null (BRD FR-27).';

-- ---------------------------------------------------------------------------
-- mover_ranking (LLD 6.12) — derived
--
-- Pre-ranked by the batch so the ordering cannot vary between requests.
-- ---------------------------------------------------------------------------
CREATE TABLE mover_ranking (
    id                     BIGINT        GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    demat_account_id       BIGINT        NOT NULL,
    as_of_date             DATE          NOT NULL,
    direction              VARCHAR(8)    NOT NULL,
    rank                   SMALLINT      NOT NULL,
    isin                   CHAR(12)      NOT NULL,
    unrealised_pnl_percent NUMERIC(9,4)  NOT NULL,
    unrealised_pnl_amount  NUMERIC(19,4) NOT NULL,

    CONSTRAINT fk_mover_account  FOREIGN KEY (demat_account_id) REFERENCES demat_account (id),
    CONSTRAINT fk_mover_security FOREIGN KEY (isin)             REFERENCES security_master (isin),
    CONSTRAINT uq_mover_natural  UNIQUE (demat_account_id, as_of_date, direction, rank),
    CONSTRAINT ck_mover_direction CHECK (direction IN ('GAINER', 'LOSER')),
    CONSTRAINT ck_mover_rank      CHECK (rank BETWEEN 1 AND 5)
);

-- The same ISIN may legitimately appear as GAINER rank n AND LOSER rank m when
-- the portfolio holds fewer than ten securities. The unique constraint is on
-- (direction, rank) and NOT on isin, precisely to permit this (BRD BR-14/BR-15).
COMMENT ON TABLE mover_ranking IS 'Top 5 gainers and bottom 5 losers. An ISIN may appear in both lists below 10 holdings — that is correct, not a bug.';

-- ---------------------------------------------------------------------------
-- portfolio_valuation_snapshot (LLD 6.13) — ACCUMULATING
--
-- The only unbounded table. Feeds the portfolio value trend (BRD FR-24, DR-19).
--
-- THE UNIQUE CONSTRAINT IS THE CORRECTNESS CONTROL. HLD 8.3 and 14.5 both flag
-- batch re-run idempotency as the highest-probability correctness defect in the
-- design, and one invisible to inspection: if a re-run appends rather than
-- replaces, the trend chart double-counts silently. The batch deletes by
-- (demat_account_id, as_of_date) before inserting (LLD 23.4); this constraint
-- means that if it ever fails to, the run aborts LOUDLY instead of corrupting
-- the series.
-- ---------------------------------------------------------------------------
CREATE TABLE portfolio_valuation_snapshot (
    id                  BIGINT        GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    demat_account_id    BIGINT        NOT NULL,
    as_of_date          DATE          NOT NULL,
    total_current_value NUMERIC(19,4) NOT NULL,
    created_at          TIMESTAMPTZ   NOT NULL DEFAULT now(),

    CONSTRAINT fk_snapshot_account FOREIGN KEY (demat_account_id) REFERENCES demat_account (id),
    CONSTRAINT uq_snapshot_natural UNIQUE (demat_account_id, as_of_date)
);

-- The 90-day trend window reads this in descending date order (LLD 14).
CREATE INDEX idx_snapshot_range ON portfolio_valuation_snapshot (demat_account_id, as_of_date DESC);

COMMENT ON CONSTRAINT uq_snapshot_natural ON portfolio_valuation_snapshot
    IS 'Idempotency backstop. If the batch ever fails to DELETE before INSERT, this aborts the run instead of doubling the trend chart.';

-- Down Migration
DROP TABLE IF EXISTS portfolio_valuation_snapshot;
DROP TABLE IF EXISTS mover_ranking;
DROP TABLE IF EXISTS allocation_aggregate;
DROP TABLE IF EXISTS portfolio_summary;
DROP TABLE IF EXISTS holding_valuation;
DROP TABLE IF EXISTS fifo_lot;
