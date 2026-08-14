-- ============================================================================
-- 0005 — Pilot seed data (LLD 9.4)
--
-- BRD AS-07 places customer onboarding out of scope and HLD 9.3 forbids an
-- admin write path, so SEEDING IS THE ONLY ROUTE by which identity data can
-- enter this system. That is why this is a migration rather than a script.
--
-- All data here is synthetic (BRD DR-05, AS-05).
--
-- Password for every pilot user: Portgate@123
-- Hashes are Argon2id (m=65536, t=3, p=4), each with its own salt. They are
-- pre-computed because a SQL migration cannot call the hashing library — but
-- they ARE real hashes, verified against the library before being embedded.
--
-- DEVIATION FROM LLD 9.5, recorded deliberately:
-- The LLD places the ~60-day UAT snapshot backfill in this migration, switched
-- by environment. A SQL migration cannot read the environment, and branching on
-- a session GUC would make the schema state depend on how migrate was invoked —
-- which is exactly the kind of non-determinism HLD 13.4 rejects elsewhere.
-- The backfill therefore lives in `scripts/generate-sample-data.js` and is run
-- explicitly for UAT. Dev is left with NO snapshots, so BRD FR-26's empty-state
-- is genuinely exercised during development rather than assumed.
-- ============================================================================

-- Up Migration

-- ---------------------------------------------------------------------------
-- Customers
-- ---------------------------------------------------------------------------
INSERT INTO customer (customer_ref, full_name) VALUES
    ('CUST-PILOT-0001', 'Rohan Mehta'),
    ('CUST-PILOT-0002', 'Ananya Iyer'),
    ('CUST-PILOT-0003', 'Vikram Shah');

-- ---------------------------------------------------------------------------
-- Logins — one per customer (uq_app_user_customer enforces this in R1)
-- ---------------------------------------------------------------------------
INSERT INTO app_user (customer_id, username, password_hash)
SELECT c.id, u.username, u.password_hash
FROM (VALUES
    ('CUST-PILOT-0001', 'rohan.mehta', '$argon2id$v=19$m=65536,t=3,p=4$2H+mudp3ZE4DLd6g1gX8mA$Ny+M3czfbXn/FqedqqtnXsYJaZHqxYUucB9Fx1dYYe8'),
    ('CUST-PILOT-0002', 'ananya.iyer', '$argon2id$v=19$m=65536,t=3,p=4$dcBiPuyMALGR99Pw11SITg$HYPpWQdAqB3rYYJ7K/RG1I0+Pxj6c2IP6wLb2WjbZ9I'),
    ('CUST-PILOT-0003', 'vikram.shah', '$argon2id$v=19$m=65536,t=3,p=4$/UgZNYLdxLaBHcJ1jnubwQ$6dpSIYJlfKLyPXND7f7m0GMQvRfNNns2yH2tw6HcTck')
) AS u(customer_ref, username, password_hash)
JOIN customer c ON c.customer_ref = u.customer_ref;

-- ---------------------------------------------------------------------------
-- Demat accounts — 1:1 with customer in R1 (LLD LA-05)
-- ---------------------------------------------------------------------------
INSERT INTO demat_account (customer_id, bo_account_number, depository, opened_date)
SELECT c.id, d.bo_account_number, d.depository, d.opened_date
FROM (VALUES
    ('CUST-PILOT-0001', '1208160012345678', 'CDSL', DATE '2019-06-14'),
    ('CUST-PILOT-0002', '1208160087654321', 'CDSL', DATE '2020-11-02'),
    ('CUST-PILOT-0003', 'IN30012345678901', 'NSDL', DATE '2018-02-27')
) AS d(customer_ref, bo_account_number, depository, opened_date)
JOIN customer c ON c.customer_ref = d.customer_ref;

-- ---------------------------------------------------------------------------
-- Security master — initial reference set.
--
-- Thereafter maintained by the Operations file feed (LLD 10.5). It is delivered
-- as a FILE and not an admin screen because HLD 9.3 makes the system read-only
-- end to end; a file gets the same validation, archival and data-quality-log
-- treatment every other feed receives.
--
-- The two ETFs carry a NULL sector on purpose. BRD FR-27 requires them to be
-- grouped under "Unclassified" rather than omitted, and Dev needs a real case
-- to exercise it.
-- ---------------------------------------------------------------------------
INSERT INTO security_master (isin, security_name, trading_symbol, asset_class, sector) VALUES
    ('INE002A01018', 'Reliance Industries Ltd',        'RELIANCE',   'EQUITY', 'Energy'),
    ('INE467B01029', 'Tata Consultancy Services Ltd',  'TCS',        'EQUITY', 'Information Technology'),
    ('INE009A01021', 'Infosys Ltd',                    'INFY',       'EQUITY', 'Information Technology'),
    ('INE040A01034', 'HDFC Bank Ltd',                  'HDFCBANK',   'EQUITY', 'Financial Services'),
    ('INE090A01021', 'ICICI Bank Ltd',                 'ICICIBANK',  'EQUITY', 'Financial Services'),
    ('INE237A01028', 'Kotak Mahindra Bank Ltd',        'KOTAKBANK',  'EQUITY', 'Financial Services'),
    ('INE030A01027', 'Hindustan Unilever Ltd',         'HINDUNILVR', 'EQUITY', 'Consumer Goods'),
    ('INE154A01025', 'ITC Ltd',                        'ITC',        'EQUITY', 'Consumer Goods'),
    ('INE021A01026', 'Asian Paints Ltd',               'ASIANPAINT', 'EQUITY', 'Consumer Goods'),
    ('INE585B01010', 'Maruti Suzuki India Ltd',        'MARUTI',     'EQUITY', 'Automobile'),
    ('INE733E01010', 'NTPC Ltd',                       'NTPC',       'EQUITY', 'Energy'),
    ('INE397D01024', 'Bharti Airtel Ltd',              'BHARTIARTL', 'EQUITY', 'Telecommunication'),
    ('INF204KB14I2', 'Nippon India ETF Nifty 50 BeES', 'NIFTYBEES',  'ETF',    NULL),
    ('INF204KB17I5', 'Nippon India ETF Gold BeES',     'GOLDBEES',   'ETF',    NULL);

-- ---------------------------------------------------------------------------
-- system_state — the honest cold-start row.
--
-- published_as_of_date is NULL and freshness is STALE because no batch has run.
-- Seeding this as CURRENT would assert data the system does not have, which is
-- exactly the failure BRD FR-35 forbids.
-- ---------------------------------------------------------------------------
INSERT INTO system_state (id, published_as_of_date, freshness, last_successful_run_id)
VALUES (1, NULL, 'STALE', NULL);

-- Down Migration
DELETE FROM system_state WHERE id = 1;
DELETE FROM security_master;
DELETE FROM demat_account;
DELETE FROM app_user;
DELETE FROM customer;
