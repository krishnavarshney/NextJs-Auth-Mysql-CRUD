-- Migration: Add unique index on users.email to prevent full-table scans on login/signup
-- Prerequisite: Before running on an existing database, check for and deduplicate duplicate emails:
--   SELECT email, COUNT(*) FROM users GROUP BY email HAVING COUNT(*) > 1;

ALTER TABLE users ADD UNIQUE INDEX idx_users_email (email);
