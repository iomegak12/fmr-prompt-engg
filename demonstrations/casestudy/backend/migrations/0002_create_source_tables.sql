-- ============================================================================
-- 0002 — Source-fed tables (LLD 6.5 to 6.7)
--
-- Populated from the inbound files in LLD 10. Three different lifecycles live
-- here and the difference drives LLD 8:
--
--   security_price          retained by price_date, never replaced
--   historical_transaction  loaded once, immutable thereafter
--   daily_position          DELETE-then-INSERT on every successful run
-- ============================================================================

-- Up Migration

-- ---------------------------------------------------------------------------
-- security_price (LLD 6.5)
--
-- Retained by date rather than replaced. That retention is precisely what makes
-- a rebuild of any past As-Of date possible (HLD 6.3) — drop it and the rebuild
-- model in the HLD stops working.
-- ---------------------------------------------------------------------------
CREATE TABLE security_price (
    id          BIGINT        GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    isin        CHAR(12)      NOT NULL,
    price_date  DATE          NOT NULL,
    close_price NUMERIC(19,4) NOT NULL,
    loaded_at   TIMESTAMPTZ   NOT NULL DEFAULT now(),

    CONSTRAINT fk_price_security   FOREIGN KEY (isin) REFERENCES security_master (isin),
    CONSTRAINT uq_price_isin_date  UNIQUE (isin, price_date),
    CONSTRAINT ck_price_positive   CHECK (close_price > 0)
);

CREATE INDEX idx_price_date ON security_price (price_date);

COMMENT ON TABLE security_price IS 'Previous-close prices, retained by date so any past As-Of date can be rebuilt (HLD 6.3).';

-- ---------------------------------------------------------------------------
-- historical_transaction (LLD 6.6)
--
-- One-time load establishing FIFO lots (BRD DR-10). Immutable after load
-- (HLD 6.2). Ongoing transaction capture is out of scope (BRD DR-13), so this
-- table receives no further writes in R1.
-- ---------------------------------------------------------------------------
CREATE TABLE historical_transaction (
    id                 BIGINT        GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    demat_account_id   BIGINT        NOT NULL,
    isin               CHAR(12)      NOT NULL,
    transaction_type   VARCHAR(4)    NOT NULL,
    transaction_date   DATE          NOT NULL,
    quantity           NUMERIC(18,4) NOT NULL,
    price              NUMERIC(19,4) NOT NULL,
    source_line_number INTEGER       NOT NULL,
    loaded_at          TIMESTAMPTZ   NOT NULL DEFAULT now(),

    CONSTRAINT fk_hist_txn_account  FOREIGN KEY (demat_account_id) REFERENCES demat_account (id),
    CONSTRAINT fk_hist_txn_security FOREIGN KEY (isin)             REFERENCES security_master (isin),
    CONSTRAINT ck_hist_txn_type     CHECK (transaction_type = 'BUY'),
    CONSTRAINT ck_hist_txn_qty      CHECK (quantity > 0),
    CONSTRAINT ck_hist_txn_price    CHECK (price > 0),
    CONSTRAINT uq_hist_txn_natural  UNIQUE (demat_account_id, isin, transaction_date, quantity, price, source_line_number)
);

-- The scan order the FIFO rebuild walks (LLD 24.2).
CREATE INDEX idx_hist_txn_lookup ON historical_transaction (demat_account_id, isin, transaction_date);

-- Why the CHECK permits only BUY: BRD BR-01 computes cost basis against
-- "buy-side transaction history", BR-06 excludes realised P&L, and DR-13
-- excludes ongoing transaction capture. There is no sell feed in R1.
-- Constraining the column makes that explicit rather than leaving a SELL value
-- silently unhandled by the FIFO engine. Widening it is the first migration
-- R2 will need.
COMMENT ON COLUMN historical_transaction.transaction_type IS 'BUY only in R1. No sell feed exists (BRD DR-13). Widening this is the first R2 migration.';
COMMENT ON COLUMN historical_transaction.source_line_number IS 'Line in the source file. Traceability for data quality, and the FIFO tie-breaker for same-date buys.';

-- ---------------------------------------------------------------------------
-- daily_position (LLD 6.7)
--
-- Start-of-day holding quantities from the depository file. The AUTHORITATIVE
-- source for quantity (BRD DR-01, DR-14) — the FIFO lots are reconciled to this
-- number, never the other way round.
-- ---------------------------------------------------------------------------
CREATE TABLE daily_position (
    id               BIGINT        GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    demat_account_id BIGINT        NOT NULL,
    isin             CHAR(12)      NOT NULL,
    as_of_date       DATE          NOT NULL,
    quantity         NUMERIC(18,4) NOT NULL,

    CONSTRAINT fk_position_account  FOREIGN KEY (demat_account_id) REFERENCES demat_account (id),
    CONSTRAINT fk_position_security FOREIGN KEY (isin)             REFERENCES security_master (isin),
    CONSTRAINT uq_position_natural  UNIQUE (demat_account_id, isin, as_of_date),
    CONSTRAINT ck_position_qty      CHECK (quantity > 0)
);

COMMENT ON TABLE daily_position IS 'Authoritative quantity source (BRD DR-01, DR-14). Replaced on every successful run.';

-- Down Migration
DROP TABLE IF EXISTS daily_position;
DROP TABLE IF EXISTS historical_transaction;
DROP TABLE IF EXISTS security_price;
