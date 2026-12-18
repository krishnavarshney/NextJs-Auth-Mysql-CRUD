const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  validateName,
  validateEmail,
  validatePassword,
  validateSignupInput,
  validateUpdateUserInput,
} = require('../lib/validation');

test('validateName accepts valid names and trims whitespace', () => {
  const result = validateName('  Jane Doe  ');
  assert.equal(result.valid, true);
  assert.equal(result.value, 'Jane Doe');
});

test('validateName rejects empty, whitespace-only, non-string, invalid chars, and >100 chars', () => {
  for (const invalid of ['', '   ', null, undefined, 123, {}, [], 'Jane123', 'Jane@Doe', 'a'.repeat(101)]) {
    const result = validateName(invalid);
    assert.equal(result.valid, false, `Expected invalid name for ${JSON.stringify(invalid)}`);
  }
  assert.equal(validateName('a'.repeat(100)).valid, true);
});

test('validateEmail normalizes with trim and lowercase and enforces format & 50-char limit', () => {
  const result = validateEmail('  Race.User+1@Example.COM  ');
  assert.equal(result.valid, true);
  assert.equal(result.value, 'race.user+1@example.com');

  const maxValid = `${'a'.repeat(38)}@example.com`; // 50 chars
  assert.equal(maxValid.length, 50);
  assert.equal(validateEmail(maxValid).valid, true);

  const tooLong = `${'a'.repeat(39)}@example.com`; // 51 chars
  assert.equal(validateEmail(tooLong).valid, false);

  for (const invalid of ['', '   ', null, undefined, 42, {}, 'not-an-email', 'a@b', 'a@b.c']) {
    assert.equal(validateEmail(invalid).valid, false, `Expected invalid email for ${JSON.stringify(invalid)}`);
  }
});

test('validatePassword enforces complexity, non-empty string, and bcrypt 72-byte limit', () => {
  assert.equal(validatePassword('Password1').valid, true);
  assert.equal(validatePassword('A1' + 'a'.repeat(70)).valid, true); // 72 ASCII bytes
  assert.equal(validatePassword('A1' + 'a'.repeat(71)).valid, false); // 73 ASCII bytes
  // 24 x 3-byte UTF-8 chars = 72 bytes, plus 'A1' = 74 bytes (>72)
  assert.equal(validatePassword('A1' + '€'.repeat(24)).valid, false);

  for (const invalid of ['', '   ', null, undefined, 123456, {}, 'a', 'short1', 'Password', 'password1', 'Pass1']) {
    assert.equal(validatePassword(invalid).valid, false, `Expected invalid password for ${JSON.stringify(invalid)}`);
  }
});

test('validateSignupInput rejects missing/non-object bodies and invalid fields', () => {
  for (const badBody of [undefined, null, 'string', 123, []]) {
    assert.equal(validateSignupInput(badBody).valid, false);
  }

  assert.equal(
    validateSignupInput({ name: 'x', email: 'not-an-email', password: 'a' }).valid,
    false
  );

  const ok = validateSignupInput({
    name: '  Race User ',
    email: '  RACE@Example.com ',
    password: 'Password1',
  });
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.data, {
    name: 'Race User',
    email: 'race@example.com',
    password: 'Password1',
  });
});

test('validateUpdateUserInput rejects empty/weak passwords, mismatches, and non-object bodies', () => {
  for (const badBody of [undefined, null, 'string', 123, []]) {
    assert.equal(validateUpdateUserInput(badBody).valid, false);
  }

  assert.equal(
    validateUpdateUserInput({ name: 'x', password: '', confirmPassword: '' }).valid,
    false
  );
  assert.equal(
    validateUpdateUserInput({ name: 'x', password: 'weak', confirmPassword: 'weak' }).valid,
    false
  );
  assert.equal(
    validateUpdateUserInput({ name: 'x', password: 'Password1', confirmPassword: 'Password2' }).valid,
    false
  );
  assert.equal(
    validateUpdateUserInput({ name: 'x', password: 'Password1', confirmPassword: null }).valid,
    false
  );

  const ok = validateUpdateUserInput({
    name: '  Jane Doe ',
    password: 'Password1',
    confirmPassword: 'Password1',
  });
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.data, {
    name: 'Jane Doe',
    password: 'Password1',
  });
});

test('db/tables.sql defines NOT NULL and UNIQUE email constraint on users table', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'db', 'tables.sql'), 'utf8');
  assert.match(sql, /name\s+varchar\(100\)\s+not\s+null/i);
  assert.match(sql, /email\s+varchar\(50\)\s+not\s+null\s+unique/i);
  assert.match(sql, /password\s+varchar\(255\)\s+not\s+null/i);
});
