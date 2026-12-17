-- Least-privilege application role used by Vercel (DATABASE_URL).
-- Create with a strong generated password; never commit it.
-- CREATE ROLE nk_app WITH LOGIN PASSWORD '<generated>';
GRANT USAGE ON SCHEMA public TO nk_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON users, sessions, login_attempts TO nk_app;
GRANT SELECT, INSERT, UPDATE ON parts, withdrawal_requests TO nk_app;   -- no DELETE
GRANT SELECT, INSERT ON stock_movements TO nk_app;                      -- append-only (BR-10)
GRANT SELECT ON branches, stock_locations, stock_balance TO nk_app;
