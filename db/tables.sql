-- Note: Existing deployments with duplicate emails must deduplicate rows
-- before running: ALTER TABLE users ADD UNIQUE (email);
CREATE TABLE users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(50) NOT NULL UNIQUE,
  password VARCHAR(255) NOT NULL
);
