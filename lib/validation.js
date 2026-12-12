const NAME_MAX_LENGTH = 100;
const EMAIL_MAX_LENGTH = 50;
const PASSWORD_MIN_LENGTH = 6;
const PASSWORD_MAX_BYTES = 72;

const NAME_REGEX = /^[a-zA-Z\s]+$/;
const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateName(name) {
  if (typeof name !== 'string') {
    return { valid: false, error: 'Please provide a valid name' };
  }

  const trimmed = name.trim();
  if (trimmed.length === 0) {
    return { valid: false, error: 'Please enter your name' };
  }

  if (trimmed.length > NAME_MAX_LENGTH) {
    return {
      valid: false,
      error: `Name must be at most ${NAME_MAX_LENGTH} characters long`,
    };
  }

  if (!NAME_REGEX.test(trimmed)) {
    return {
      valid: false,
      error: 'Name can only contain letters and spaces',
    };
  }

  return { valid: true, value: trimmed };
}

function validateEmail(email) {
  if (typeof email !== 'string') {
    return { valid: false, error: 'Please enter a valid email address' };
  }

  const normalized = email.trim().toLowerCase();
  if (normalized.length === 0) {
    return { valid: false, error: 'Please enter a valid email address' };
  }

  if (normalized.length > EMAIL_MAX_LENGTH) {
    return {
      valid: false,
      error: `Email must be at most ${EMAIL_MAX_LENGTH} characters long`,
    };
  }

  if (!EMAIL_REGEX.test(normalized)) {
    return { valid: false, error: 'Please enter a valid email address' };
  }

  return { valid: true, value: normalized };
}

function validatePassword(password) {
  if (typeof password !== 'string' || password.length === 0) {
    return { valid: false, error: 'Please enter a password' };
  }

  if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) {
    return {
      valid: false,
      error: `Password must be at most ${PASSWORD_MAX_BYTES} bytes long`,
    };
  }

  if (
    password.length < PASSWORD_MIN_LENGTH ||
    !/[A-Z]/.test(password) ||
    !/\d/.test(password)
  ) {
    return {
      valid: false,
      error:
        'Password must be at least 6 characters long and contain at least one capital letter and one number',
    };
  }

  return { valid: true, value: password };
}

function validateSignupInput(body) {
  if (!isPlainObject(body)) {
    return { valid: false, error: 'Invalid request body' };
  }

  const nameResult = validateName(body.name);
  if (!nameResult.valid) {
    return nameResult;
  }

  const emailResult = validateEmail(body.email);
  if (!emailResult.valid) {
    return emailResult;
  }

  const passwordResult = validatePassword(body.password);
  if (!passwordResult.valid) {
    return passwordResult;
  }

  return {
    valid: true,
    data: {
      name: nameResult.value,
      email: emailResult.value,
      password: passwordResult.value,
    },
  };
}

function validateUpdateUserInput(body) {
  if (!isPlainObject(body)) {
    return { valid: false, error: 'Invalid request body' };
  }

  const nameResult = validateName(body.name);
  if (!nameResult.valid) {
    return nameResult;
  }

  const passwordResult = validatePassword(body.password);
  if (!passwordResult.valid) {
    return passwordResult;
  }

  if (
    typeof body.confirmPassword !== 'string' ||
    body.password !== body.confirmPassword
  ) {
    return { valid: false, error: 'Passwords do not match' };
  }

  return {
    valid: true,
    data: {
      name: nameResult.value,
      password: passwordResult.value,
    },
  };
}

module.exports = {
  NAME_MAX_LENGTH,
  EMAIL_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_BYTES,
  isPlainObject,
  validateName,
  validateEmail,
  validatePassword,
  validateSignupInput,
  validateUpdateUserInput,
};
