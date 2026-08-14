-- ============================================================================
-- 0004 — Operational tables (LLD 6.14 to 6.18)
--
-- Batch outcome, data quality, freshness state, auth audit, and the session
-- store. These are what Operations and the external watchdog read.
-- ============================================================================

-- Up Migration

-- ---------------------------------------------------------------------------
-- batch_run (LLD 6.14)
-- This is what the external watchdog inspects (HLD 8.5, 12).
-- ---------------------------------------------------------------------------
CREATE TABLE batch_run (
    id                BIGINT      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    run_started_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    run_completed_at  TIMESTAMPTZ,
    as_of_date        DATE,
    status            VARCHAR(10) NOT NULL,
    failure_stage     VARCHAR(32),
    failure_reason    TEXT,
    positions_loaded  INTEGER,
    lots_built        INTEGER,
    trace_id          UUID        NOT NULL,

    CONSTRAINT ck_batch_run_status CHECK (status IN ('RUNNING', 'SUCCESS', 'FAILED'))
);

-- The watchdog query (LLD 26.4) filters on both columns.
CREATE INDEX idx_batch_run_date ON batch_run (as_of_date, status);

COMMENT ON COLUMN batch_run.as_of_date       IS 'NULL if the run failed before reading a file header.';
COMMENT ON COLUMN batch_run.run_completed_at IS 'NULL while running. A row stuck at NULL is what the watchdog reports.';
COMMENT ON COLUMN batch_run.trace_id         IS 'Correlates to the structured log for this run (LLD 29).';

-- ---------------------------------------------------------------------------
-- data_quality_log (LLD 6.15)
--
-- REGENERATED PER RUN, not accumulated (HLD 12). Operations must read this as a
-- current-state snapshot, not a ledger — a WARN that disappears next run means
-- the underlying issue was RESOLVED, not that it was missed.
-- ---------------------------------------------------------------------------
CREATE TABLE data_quality_log (
    id                 BIGINT      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    batch_run_id       BIGINT      NOT NULL,
    severity           VARCHAR(8)  NOT NULL,
    category           VARCHAR(40) NOT NULL,
    isin               CHAR(12),
    source_line_number INTEGER,
    message            TEXT        NOT NULL,

    CONSTRAINT fk_dq_log_run   FOREIGN KEY (batch_run_id) REFERENCES batch_run (id) ON DELETE CASCADE,
    CONSTRAINT ck_dq_severity  CHECK (severity IN ('INFO', 'WARN', 'ERROR'))
);

CREATE INDEX idx_dq_log_run ON data_quality_log (batch_run_id);

-- Deliberately NOT a CHECK constraint: the category list will grow as new
-- validation rules are added, and a CHECK would turn every new rule into a
-- schema migration. The catalogue is in LLD 11.3.
COMMENT ON COLUMN data_quality_log.category IS 'CORPORATE_ACTION_EXCLUSION, ISIN_NOT_IN_MASTER, PRICE_UNAVAILABLE, SECTOR_MISSING, ZERO_INVESTED_COST, FILE_REJECTED (LLD 11.3).';

-- ---------------------------------------------------------------------------
-- system_state (LLD 6.16)
--
-- Single row. The freshness state consumed by EVERY read (HLD 8.4).
--
-- CHECK (id = 1) is not decoration. Freshness is the single most safety-critical
-- piece of state in the system — BRD FR-35 forbids stale data being presented
-- silently. A second row would make "the current freshness" ambiguous, and that
-- ambiguity surfaces as a customer seeing stale figures labelled current.
-- ---------------------------------------------------------------------------
CREATE TABLE system_state (
    id                     SMALLINT    NOT NULL PRIMARY KEY,
    published_as_of_date   DATE,
    freshness              VARCHAR(8)  NOT NULL,
    last_successful_run_id BIGINT,
    updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT ck_system_state_singleton CHECK (id = 1),
    CONSTRAINT ck_system_state_freshness CHECK (freshness IN ('CURRENT', 'STALE')),
    CONSTRAINT fk_system_state_run       FOREIGN KEY (last_successful_run_id) REFERENCES batch_run (id)
);

COMMENT ON COLUMN system_state.published_as_of_date IS 'NULL before the first successful run — the cold-start condition.';
COMMENT ON CONSTRAINT ck_system_state_singleton ON system_state
    IS 'Enforces exactly one row. Two rows would make "the current freshness" ambiguous (BRD FR-35).';

-- ---------------------------------------------------------------------------
-- auth_audit (LLD 6.17)
--
-- Login and logout ONLY. Dashboard views, CSV exports, search executions and
-- ingestion runs are explicitly out of scope for R1 (BRD NFR-14) — export audit
-- logging is GATE-03 / TODO-01.
-- ---------------------------------------------------------------------------
CREATE TABLE auth_audit (
    id                BIGINT      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    app_user_id       BIGINT,
    username_attempted VARCHAR(64) NOT NULL,
    event_type        VARCHAR(16) NOT NULL,
    event_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    source_ip         INET,
    trace_id          UUID        NOT NULL,

    CONSTRAINT fk_auth_audit_user FOREIGN KEY (app_user_id) REFERENCES app_user (id),
    CONSTRAINT ck_auth_event_type CHECK (event_type IN ('LOGIN_SUCCESS', 'LOGIN_FAILURE', 'LOGOUT'))
);

CREATE INDEX idx_auth_audit_user ON auth_audit (app_user_id, event_at DESC);

COMMENT ON COLUMN auth_audit.app_user_id        IS 'NULL on a failed login with an unknown username.';
COMMENT ON COLUMN auth_audit.username_attempted IS 'Recorded even when the user does not exist — that is the signal worth having.';

-- ---------------------------------------------------------------------------
-- session (LLD 6.18) — owned by connect-pg-simple
--
-- Created here rather than by the library's own bootstrap SQL so the schema has
-- exactly one owner and `migrate` remains the single gate before startup.
-- The column names and types are fixed by connect-pg-simple and must not change.
-- ---------------------------------------------------------------------------
CREATE TABLE session (
    sid    VARCHAR      NOT NULL COLLATE "default",
    sess   JSON         NOT NULL,
    expire TIMESTAMP(6) NOT NULL,

    CONSTRAINT session_pkey PRIMARY KEY (sid) NOT DEFERRABLE INITIALLY IMMEDIATE
);

-- Used by connect-pg-simple's periodic expired-session sweep.
CREATE INDEX idx_session_expire ON session (expire);

COMMENT ON TABLE session IS 'Server-side sessions surviving an application restart (BRD NFR-08). Schema fixed by connect-pg-simple — do not alter.';

-- Down Migration
DROP TABLE IF EXISTS session;
DROP TABLE IF EXISTS auth_audit;
DROP TABLE IF EXISTS system_state;
DROP TABLE IF EXISTS data_quality_log;
DROP TABLE IF EXISTS batch_run;
