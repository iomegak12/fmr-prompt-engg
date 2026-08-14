-- ============================================================================
-- 0001 — Reference tables (LLD 6.1 to 6.4)
--
-- Identity and static reference data. These are seeded, never written by the
-- batch (LLD 8), and BRD AS-07 places customer onboarding out of scope — so
-- `customer_ref` is an identifier this system CONSUMES rather than owns.
--
-- Conventions applied throughout every migration:
--   snake_case identifiers
--   surrogate PK `id BIGINT GENERATED ALWAYS AS IDENTITY` on every table
--   a UNIQUE constraint on the natural key
--   TIMESTAMPTZ for instants, DATE for business dates
--   money and price NUMERIC(19,4), quantity NUMERIC(18,4), percent NUMERIC(9,4)
-- ============================================================================

-- Up Migration

-- ---------------------------------------------------------------------------
-- customer (LLD 6.1)
-- ---------------------------------------------------------------------------
CREATE TABLE customer (
    id            BIGINT       GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer_ref  VARCHAR(32)  NOT NULL,
    full_name     VARCHAR(120) NOT NULL,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),

    CONSTRAINT uq_customer_ref UNIQUE (customer_ref)
);

COMMENT ON TABLE  customer IS 'Customer identity. Onboarding is out of scope (BRD AS-07); customer_ref is externally supplied.';
COMMENT ON COLUMN customer.full_name IS 'Displayed unmasked in R1 (BRD NFR-09, gated by GATE-02).';

-- ---------------------------------------------------------------------------
-- app_user (LLD 6.2)
--
-- Deliberately separate from `customer`. The separation costs one table and
-- buys two things: BRD AS-07's premise that identity is managed elsewhere stays
-- structurally true, and GATE-01 (two-factor) extends this table without
-- touching the customer record.
-- ---------------------------------------------------------------------------
CREATE TABLE app_user (
    id             BIGINT       GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer_id    BIGINT       NOT NULL,
    username       VARCHAR(64)  NOT NULL,
    password_hash  VARCHAR(255) NOT NULL,
    is_active      BOOLEAN      NOT NULL DEFAULT true,
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),

    CONSTRAINT fk_app_user_customer  FOREIGN KEY (customer_id) REFERENCES customer (id),
    CONSTRAINT uq_app_user_customer  UNIQUE (customer_id)
);

-- Case-insensitive uniqueness via a functional index (LLD 7). A customer typing
-- `Rohan.Mehta` must not be able to create or collide with `rohan.mehta`.
CREATE UNIQUE INDEX uq_app_user_username ON app_user (lower(username));

COMMENT ON COLUMN app_user.customer_id   IS 'UNIQUE — exactly one login per customer in R1.';
COMMENT ON COLUMN app_user.password_hash IS 'Argon2id. Never plaintext, even for synthetic credentials.';

-- ---------------------------------------------------------------------------
-- demat_account (LLD 6.3)
--
-- R2 note: dropping uq_demat_customer is the ONLY change needed to support
-- multiple demat accounts per customer. No table needs re-parenting, because
-- every holding-scoped table hangs off demat_account_id, not customer_id.
-- ---------------------------------------------------------------------------
CREATE TABLE demat_account (
    id                 BIGINT      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    customer_id        BIGINT      NOT NULL,
    bo_account_number  VARCHAR(16) NOT NULL,
    depository         VARCHAR(8)  NOT NULL,
    opened_date        DATE,

    CONSTRAINT fk_demat_customer   FOREIGN KEY (customer_id) REFERENCES customer (id),
    CONSTRAINT uq_demat_customer   UNIQUE (customer_id),
    CONSTRAINT uq_demat_bo_number  UNIQUE (bo_account_number),
    CONSTRAINT ck_demat_depository CHECK (depository IN ('NSDL', 'CDSL'))
);

COMMENT ON COLUMN demat_account.customer_id       IS 'UNIQUE — enforces the 1:1 relationship stated in LLD LA-05 for R1.';
COMMENT ON COLUMN demat_account.bo_account_number IS 'Depository BO account number. The field GATE-02 will mask.';

-- ---------------------------------------------------------------------------
-- security_master (LLD 6.4)
--
-- Required because the depository file carries ISIN and quantity only
-- (BRD DR-08). Overwritten in place on update, not versioned by effective date
-- (HLD 6.5).
-- ---------------------------------------------------------------------------
CREATE TABLE security_master (
    id             BIGINT       GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    isin           CHAR(12)     NOT NULL,
    security_name  VARCHAR(160) NOT NULL,
    trading_symbol VARCHAR(32)  NOT NULL,
    asset_class    VARCHAR(8)   NOT NULL,
    sector         VARCHAR(64),
    is_active      BOOLEAN      NOT NULL DEFAULT true,
    updated_at     TIMESTAMPTZ  NOT NULL DEFAULT now(),

    CONSTRAINT uq_security_isin      UNIQUE (isin),
    CONSTRAINT ck_security_isin      CHECK (isin ~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$'),
    CONSTRAINT ck_security_asset_cls CHECK (asset_class IN ('EQUITY', 'ETF'))
);

CREATE INDEX idx_security_asset_class ON security_master (asset_class);

-- `sector` is nullable BY DESIGN. BRD FR-27 requires securities without a
-- sector to be grouped under "Unclassified" rather than omitted, so a
-- NOT NULL DEFAULT 'Unclassified' would destroy the distinction between
-- "genuinely unclassified" and "Operations has not filled this in yet" — which
-- RSK-05's mitigation depends on being able to see.
COMMENT ON COLUMN security_master.sector IS 'NULL is legitimate; presented as "Unclassified" (BRD FR-27). Do NOT add a default.';

-- Down Migration
DROP TABLE IF EXISTS security_master;
DROP TABLE IF EXISTS demat_account;
DROP TABLE IF EXISTS app_user;
DROP TABLE IF EXISTS customer;
