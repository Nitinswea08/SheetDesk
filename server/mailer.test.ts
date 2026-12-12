import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPasswordResetEmailContent, escapeHtml, sanitizeHttpUrl } from './mailer.ts';

test('buildPasswordResetEmailContent produces responsive multipart text and HTML with transactional subject', () => {
  const email = buildPasswordResetEmailContent({
    toEmail: 'maya@company.com',
    userName: 'Maya Lin',
    temporaryPassword: 'TempPass!2026',
    adminEmail: 'admin@company.com',
    adminNote: 'Please update this on your next login.',
    appUrl: 'https://sheetdesk.example.com',
  });

  assert.equal(email.subject, 'SheetDesk: Your temporary sign-in password is ready');
  assert.equal(email.subject, email.subject.trim());
  assert.ok(!email.subject.includes('!!!'));

  assert.ok(email.bodyText.includes('Maya Lin'));
  assert.ok(email.bodyText.includes('TempPass!2026'));
  assert.ok(email.bodyText.includes('https://sheetdesk.example.com'));

  assert.ok(email.bodyHtml.includes('<!DOCTYPE html>'));
  assert.ok(email.bodyHtml.includes('role="presentation"'));
  assert.ok(email.bodyHtml.includes('SheetDesk Workspace Security'));
  assert.ok(email.bodyHtml.includes('TempPass!2026'));
  assert.ok(email.bodyHtml.includes('href="https://sheetdesk.example.com/"'));
  assert.ok(email.mailtoUrl.startsWith('mailto:maya%40company.com?subject='));
});

test('buildPasswordResetEmailContent escapes HTML injection and strips non-HTTP links', () => {
  const email = buildPasswordResetEmailContent({
    toEmail: 'user@company.com',
    userName: '<script>alert(1)</script>',
    temporaryPassword: 'Safe!Pass99',
    adminEmail: 'admin@company.com',
    adminNote: '<img src=x onerror=alert(1)>',
    appUrl: 'javascript:alert(document.cookie)',
  });

  assert.equal(email.bodyHtml.includes('<script>'), false);
  assert.equal(email.bodyHtml.includes('<img src=x'), false);
  assert.equal(email.bodyHtml.includes('javascript:'), false);
  assert.ok(email.bodyHtml.includes(escapeHtml('<script>alert(1)</script>')));
  assert.equal(sanitizeHttpUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeHttpUrl('data:text/html,<script>'), '');
  assert.equal(sanitizeHttpUrl('https://sheetdesk.app/login'), 'https://sheetdesk.app/login');
});
