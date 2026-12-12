import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const draftPath = path.resolve(process.cwd(), 'DRAFT_firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');

function loadRules(): string {
  if (fs.existsSync(rulesPath)) return fs.readFileSync(rulesPath, 'utf8');
  return fs.readFileSync(draftPath, 'utf8');
}

test('Firestore rules enforce default-deny safety net and rules_version 2', () => {
  const rules = loadRules();
  assert.match(rules, /rules_version\s*=\s*'2'/);
  assert.match(rules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('Dirty Dozen D01-D12 invariants are present in Firestore rules', () => {
  const rules = loadRules();
  // D01: Self-admin escalation blocked on /users create & update
  assert.match(rules, /incoming\(\)\.role == 'user'/);
  assert.match(rules, /incoming\(\)\.role == existing\(\)\.role/);
  // D02: Shadow field injection blocked via hasOnly + affectedKeys
  assert.match(rules, /data\.keys\(\)\.hasOnly\(/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(/);
  // D03: Email verification gate enforced for bootstrapped admin
  assert.match(rules, /request\.auth\.token\.email_verified == true/);
  // D04 & D05 & D06: PII isolation and query-enforced list rules
  assert.match(rules, /allow list: if isAdmin\(\);/);
  assert.match(rules, /resource\.data\.ownerId == request\.auth\.uid/);
  // D07 & D08: Path ID hardening and size bounds
  assert.match(rules, /isValidId\(/);
  assert.match(rules, /data\.alias\.size\(\) <= 120/);
  // D09 & D10: Immutability and server-time temporal integrity
  assert.match(rules, /incoming\(\)\.createdAt == existing\(\)\.createdAt/);
  assert.match(rules, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rules, /incoming\(\)\.updatedAt == request\.time/);
  // D11: Audit logs immutable
  assert.match(rules, /match \/auditLogs\/\{auditId\}[\s\S]*allow update: if false;[\s\S]*allow delete: if false;/);
  // D12: Activity logs restricted to admin reads
  assert.match(rules, /match \/activityLogs\/\{logId\}[\s\S]*allow get: if isVerified\(\) && isValidId\(logId\) && isAdmin\(\);/);
});

test('Every collection in firebase-blueprint.json has a matching rules block', () => {
  const rules = loadRules();
  const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8'));
  const paths = Object.keys(blueprint.firestore || {});
  assert.ok(paths.length >= 6);
  for (const p of paths) {
    const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    assert.match(rules, new RegExp(`match\\s+${escaped}`), `Missing match block for ${p}`);
  }
});
