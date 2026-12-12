import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyGoogleAuthError, GoogleAuthPopupError } from './authErrors';

test('classifies auth/popup-closed-by-user with helpful message and new-tab hint', () => {
  const err = Object.assign(new Error('Firebase: Error (auth/popup-closed-by-user).'), {
    code: 'auth/popup-closed-by-user',
  });
  const classified = classifyGoogleAuthError(err);
  assert.equal(classified.code, 'popup-closed');
  assert.equal(classified.isCancellation, true);
  assert.equal(classified.suggestNewTab, true);
  assert.doesNotMatch(classified.message, /Firebase:\s*Error/i);
  assert.match(classified.message, /popup was closed/i);
});

test('classifies auth/popup-closed-by-user even when only message string is present', () => {
  const classified = classifyGoogleAuthError(new Error('Firebase: Error (auth/popup-closed-by-user).'));
  assert.equal(classified.code, 'popup-closed');
  assert.equal(classified.suggestNewTab, true);
});

test('classifies auth/popup-blocked and auth/cancelled-popup-request properly', () => {
  const blocked = classifyGoogleAuthError({ code: 'auth/popup-blocked' });
  assert.equal(blocked.code, 'popup-blocked');
  assert.equal(blocked.isCancellation, false);
  assert.equal(blocked.suggestNewTab, true);

  const cancelled = classifyGoogleAuthError({ code: 'auth/cancelled-popup-request' });
  assert.equal(cancelled.code, 'popup-cancelled');
  assert.equal(cancelled.isCancellation, true);
  assert.equal(cancelled.suggestNewTab, false);
});

test('preserves already-classified GoogleAuthPopupError instances', () => {
  const original = new GoogleAuthPopupError(
    classifyGoogleAuthError({ code: 'auth/unauthorized-domain' })
  );
  const rechecked = classifyGoogleAuthError(original);
  assert.equal(rechecked.code, 'unauthorized-domain');
  assert.equal(rechecked.message, original.message);
});
