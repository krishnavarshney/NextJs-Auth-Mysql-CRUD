require('dotenv').config();
const mysql = require('mysql');

function checkUsersEmailIndex() {
  const connection = mysql.createConnection({
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
  });

  connection.connect((connectErr) => {
    if (connectErr) {
      console.error('Failed to connect to MySQL:', connectErr.message);
      process.exit(1);
    }

    connection.query('SHOW INDEX FROM users', (queryErr, results) => {
      connection.end();

      if (queryErr) {
        console.error('Failed to inspect indexes on users:', queryErr.message);
        process.exit(1);
      }

      const emailIndex = results.find(
        (row) =>
          row.Key_name === 'idx_users_email' &&
          row.Column_name === 'email' &&
          row.Non_unique === 0
      );

      if (!emailIndex) {
        console.error(
          'Regression check failed: UNIQUE index idx_users_email on users(email) is missing.'
        );
        process.exit(1);
      }

      console.log(
        `OK: Found UNIQUE index ${emailIndex.Key_name} on users(${emailIndex.Column_name}).`
      );
      process.exit(0);
    });
  });
}

checkUsersEmailIndex();
