create table users(id int AUTO_INCREMENT PRIMARY KEY, name varchar(100), email varchar(50), password varchar(255), UNIQUE KEY idx_users_email (email));
