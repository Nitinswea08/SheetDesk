import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hashPassword,
  verifyPassword,
  validatePasswordStrength,
  generateTemporaryPassword,
  LoginRateLimiter,
  validateGoogleSpreadsheetInput,
  parseDeviceInfo,
} from './security';

test('scrypt password hashing never stores plaintext and verifies accurately', () => {
  const pw = 'SheetDesk!2026';
  const hashed = hashPassword(pw);
  assert.ok(hashed.startsWith('scrypt$'));
  assert.equal(hashed.includes(pw), false);
  assert.equal(verifyPassword(pw, hashed), true);
  assert.equal(verifyPassword('WrongPass!2026', hashed), false);
});

test('generated temporary password always passes strength policy', () => {
  for (let i = 0; i < 10; i++) {
    const temp = generateTemporaryPassword();
    const res = validatePasswordStrength(temp);
    assert.equal(res.valid, true, `Generated password failed policy: ${res.errors.join(', ')}`);
  }
});

test('LoginRateLimiter locks out after max failures and resets on success', () => {
  const limiter = new LoginRateLimiter(3, 60_000, 120_000);
  const now = 1_000_000;
  assert.equal(limiter.check('1.2.3.4:a@b.com', now).allowed, true);
  limiter.recordFailure('1.2.3.4:a@b.com', now);
  limiter.recordFailure('1.2.3.4:a@b.com', now + 100);
  const third = limiter.recordFailure('1.2.3.4:a@b.com', now + 200);
  assert.equal(third.locked, true);
  assert.equal(limiter.check('1.2.3.4:a@b.com', now + 500).allowed, false);

  limiter.reset('1.2.3.4:a@b.com');
  assert.equal(limiter.check('1.2.3.4:a@b.com', now + 600).allowed, true);
});

test('validateGoogleSpreadsheetInput enforces SSRF-safe docs.google.com allowlist', () => {
  const ok = validateGoogleSpreadsheetInput(
    'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit'
  );
  assert.equal(ok.valid, true);
  assert.equal(ok.spreadsheetId, '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms');

  assert.equal(validateGoogleSpreadsheetInput('http://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(validateGoogleSpreadsheetInput('https://127.0.0.1/spreadsheets/d/123456789012345678').valid, false);
});

test('parseDeviceInfo extracts concise browser and OS info', () => {
  assert.equal(
    parseDeviceInfo('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36'),
    'Chrome on macOS'
  );
  assert.equal(
    parseDeviceInfo('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1'),
    'Safari on iPhone'
  );
});
