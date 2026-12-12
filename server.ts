import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import type { FollowUpRoutineConfig, WorkbookData, WorksheetData } from './src/types/index.ts';
import {
  extractSheetFollowUps,
  extractWorksheetColumns,
  suggestDefaultFollowUpRoutine,
} from './src/utils/followUpEngine.ts';
import {
  LoginRateLimiter,
  extractClientIp,
  generateSessionToken,
  generateTemporaryPassword,
  hashContent,
  hashPassword,
  isValidEmailFormat,
  parseDeviceInfo,
  sanitizeEmail,
  sanitizeShortText,
  validateGoogleSpreadsheetInput,
  validatePasswordStrength,
  verifyPassword,
} from './server/security.ts';
import { SheetDeskStore, type StoredSession, type StoredUser } from './server/store.ts';
import { sendPasswordResetEmail } from './server/mailer.ts';
import {
  buildGoogleTabClearUrl,
  buildGoogleTabUpdateUrl,
  diffWorkbookCells,
} from './server/sheetHistory.ts';

dotenv.config();

const BOOTSTRAPPED_ADMIN_EMAIL = 'nitinkushwahaofficial08@gmail.com';
const PORT = 3000;

interface AuthedRequest extends Request {
  authUser?: StoredUser;
  authSession?: StoredSession;
  clientIp?: string;
  deviceInfo?: string;
}

const store = new SheetDeskStore();
const loginLimiter = new LoginRateLimiter(5, 15 * 60 * 1000, 15 * 60 * 1000);
const forgotLimiter = new LoginRateLimiter(5, 15 * 60 * 1000, 15 * 60 * 1000);

function createBlankTab(name = 'Sheet1'): WorksheetData {
  return {
    id: `tab_${crypto.randomBytes(6).toString('hex')}`,
    name,
    rowCount: 60,
    colCount: 26,
    cells: {},
    cachedValues: {},
    styles: {},
    colWidths: {},
    rowHeights: {},
    hiddenRows: [],
    hiddenCols: [],
    frozenRows: 1,
    frozenCols: 0,
    merges: [],
    conditionalRules: [],
    filters: {},
  };
}

function gridValuesToTab(
  name: string,
  values: unknown[][],
  cachedDisplay?: unknown[][],
  frozenRows = 1,
  frozenCols = 0
): WorksheetData {
  const rowCount = Math.max(60, values.length + 20);
  const maxCols = values.reduce((acc, r) => Math.max(acc, Array.isArray(r) ? r.length : 0), 0);
  const colCount = Math.max(26, maxCols + 6);
  const cells: Record<string, string> = {};
  const cachedValues: Record<string, string> = {};

  values.forEach((row, rIdx) => {
    if (!Array.isArray(row)) return;
    row.forEach((cell, cIdx) => {
      if (cell !== null && cell !== undefined && String(cell) !== '') {
        cells[`${rIdx},${cIdx}`] = String(cell);
      }
      const disp = cachedDisplay?.[rIdx]?.[cIdx];
      if (disp !== null && disp !== undefined && String(disp) !== '') {
        cachedValues[`${rIdx},${cIdx}`] = String(disp);
      }
    });
  });

  return {
    id: `tab_${crypto.randomBytes(6).toString('hex')}`,
    name,
    rowCount,
    colCount,
    cells,
    cachedValues,
    styles: {},
    colWidths: {},
    rowHeights: {},
    hiddenRows: [],
    hiddenCols: [],
    frozenRows,
    frozenCols,
    merges: [],
    conditionalRules: [],
    filters: {},
  };
}

function tabToGridMatrix(tab: WorksheetData): string[][] {
  let maxRow = 0;
  let maxCol = 0;
  for (const key of Object.keys(tab.cells)) {
    const val = tab.cells[key];
    if (val === undefined || val === '') continue;
    const [r, c] = key.split(',').map(Number);
    if (r > maxRow) maxRow = r;
    if (c > maxCol) maxCol = c;
  }
  const matrix: string[][] = [];
  for (let r = 0; r <= maxRow; r++) {
    const row: string[] = [];
    for (let c = 0; c <= maxCol; c++) {
      row.push(tab.cells[`${r},${c}`] ?? '');
    }
    matrix.push(row);
  }
  return matrix;
}

/**
 * Safely parses Google's public GViz JSON response for publicly readable sheets.
 * Only ever fetches from strictly allowlisted docs.google.com hostname.
 */
async function fetchPublicGoogleSheet(spreadsheetId: string, tabName?: string): Promise<{
  ok: boolean;
  status: number;
  title?: string;
  values?: string[][];
  error?: string;
}> {
  const sheetParam = tabName ? `&sheet=${encodeURIComponent(tabName)}` : '';
  const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/gviz/tq?tqx=out:json${sheetParam}`;
  try {
    const res = await fetch(url, {
      headers: { Accept: 'text/plain, application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) {
      return { ok: false, status: res.status, error: 'Spreadsheet is private or unreachable.' };
    }
    const text = await res.text();
    const match = text.match(/google\.visualization\.Query\.setResponse\(([\s\S]+)\);?\s*$/);
    if (!match?.[1]) {
      return { ok: false, status: 403, error: 'Google authorization is required to view this private spreadsheet.' };
    }
    const parsed = JSON.parse(match[1]) as {
      status?: string;
      errors?: Array<{ detailed_message?: string; message?: string }>;
      table?: {
        cols?: Array<{ label?: string }>;
        rows?: Array<{ c?: Array<{ v?: unknown; f?: string } | null> }>;
      };
    };
    if (parsed.status === 'error') {
      const msg = parsed.errors?.[0]?.detailed_message || parsed.errors?.[0]?.message || 'Access denied.';
      return { ok: false, status: 403, error: msg };
    }
    const cols = parsed.table?.cols || [];
    const rows = parsed.table?.rows || [];
    const values: string[][] = [];
    const headerLabels = cols.map((c) => (c.label || '').trim());
    if (headerLabels.some((h) => h.length > 0)) {
      values.push(headerLabels);
    }
    for (const row of rows) {
      const cells = (row.c || []).map((cell) => {
        if (!cell) return '';
        if (cell.f !== undefined && cell.f !== null) return String(cell.f);
        if (cell.v !== undefined && cell.v !== null) return String(cell.v);
        return '';
      });
      values.push(cells);
    }
    return { ok: true, status: 200, title: `Google Sheet (${spreadsheetId.slice(0, 8)})`, values };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: err instanceof Error ? err.message : 'Unable to reach Google Sheets.',
    };
  }
}

/**
 * Fetches spreadsheet metadata + values using the user's OAuth access token.
 * Strictly communicates only with sheets.googleapis.com.
 */
async function fetchAuthorizedGoogleSheet(
  spreadsheetId: string,
  googleAccessToken: string,
  requestedTab?: string
): Promise<{
  ok: boolean;
  status: number;
  title?: string;
  tabs?: Array<{ name: string; frozenRows: number; frozenCols: number }>;
  selectedTab?: string;
  formulas?: unknown[][];
  displayValues?: unknown[][];
  permissionType?: 'editable' | 'read_only';
  error?: string;
}> {
  try {
    const metaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}?fields=properties.title,sheets(properties(title,sheetId,gridProperties))`;
    const metaRes = await fetch(metaUrl, {
      headers: { Authorization: `Bearer ${googleAccessToken}` },
      signal: AbortSignal.timeout(12000),
    });
    if (metaRes.status === 401) {
      return { ok: false, status: 401, error: 'Google session expired. Please reconnect Google Sheets.' };
    }
    if (metaRes.status === 403) {
      return { ok: false, status: 403, error: 'You do not have permission to access this Google Sheet.' };
    }
    if (metaRes.status === 404) {
      return { ok: false, status: 404, error: 'Spreadsheet not found. Verify the link and sharing settings.' };
    }
    if (!metaRes.ok) {
      const body = await metaRes.text().catch(() => '');
      return { ok: false, status: metaRes.status, error: `Google Sheets API error (${metaRes.status}): ${body.slice(0, 160)}` };
    }

    const meta = (await metaRes.json()) as {
      properties?: { title?: string };
      sheets?: Array<{
        properties?: {
          title?: string;
          gridProperties?: { frozenRowCount?: number; frozenColumnCount?: number };
        };
      }>;
    };

    const title = meta.properties?.title || 'Untitled Google Sheet';
    const tabs = (meta.sheets || []).map((s) => ({
      name: s.properties?.title || 'Sheet1',
      frozenRows: s.properties?.gridProperties?.frozenRowCount || 0,
      frozenCols: s.properties?.gridProperties?.frozenColumnCount || 0,
    }));
    const selectedTab =
      requestedTab && tabs.some((t) => t.name === requestedTab)
        ? requestedTab
        : tabs[0]?.name || 'Sheet1';

    const range = encodeURIComponent(`'${selectedTab.replace(/'/g, "''")}'!A1:Z500`);
    const [formulaRes, formattedRes] = await Promise.all([
      fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}/values/${range}?valueRenderOption=FORMULA`,
        { headers: { Authorization: `Bearer ${googleAccessToken}` }, signal: AbortSignal.timeout(12000) }
      ),
      fetch(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          spreadsheetId
        )}/values/${range}?valueRenderOption=FORMATTED_VALUE`,
        { headers: { Authorization: `Bearer ${googleAccessToken}` }, signal: AbortSignal.timeout(12000) }
      ),
    ]);

    const formulaJson = formulaRes.ok ? ((await formulaRes.json()) as { values?: unknown[][] }) : { values: [] };
    const formattedJson = formattedRes.ok ? ((await formattedRes.json()) as { values?: unknown[][] }) : { values: [] };

    return {
      ok: true,
      status: 200,
      title,
      tabs,
      selectedTab,
      formulas: formulaJson.values || [],
      displayValues: formattedJson.values || [],
      permissionType: 'editable',
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: err instanceof Error ? err.message : 'Failed to connect to Google Sheets API.',
    };
  }
}

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  // Baseline security headers (allow OAuth popups to keep window.opener communication)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    next();
  });

  // Attach client IP & device info
  app.use((req: AuthedRequest, _res, next) => {
    req.clientIp = extractClientIp(req);
    req.deviceInfo = parseDeviceInfo(req.headers['user-agent']);
    next();
  });

  // Auth middleware (allowPendingPassword permits only password-change & me/logout routes)
  const requireAuth = (options: { allowPendingPassword?: boolean; requireAdmin?: boolean } = {}) => {
    return (req: AuthedRequest, res: Response, next: NextFunction) => {
      const authHeader = req.headers.authorization || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!token) {
        res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHENTICATED' });
        return;
      }
      const validated = store.validateSession(token);
      if (!validated) {
        res.status(401).json({
          error: 'Your session has expired or was revoked. Please sign in again.',
          code: 'SESSION_INVALID',
        });
        return;
      }
      if (!options.allowPendingPassword && validated.user.mustChangePassword) {
        res.status(403).json({
          error: 'You must change your temporary password before accessing SheetDesk.',
          code: 'PASSWORD_CHANGE_REQUIRED',
        });
        return;
      }
      if (options.requireAdmin && validated.user.role !== 'admin') {
        res.status(403).json({
          error: 'Administrator privileges are required to access this resource.',
          code: 'ADMIN_REQUIRED',
        });
        return;
      }
      req.authUser = validated.user;
      req.authSession = validated.session;
      next();
    };
  };

  // =========================================================================
  // AUTH ROUTES
  // =========================================================================

  app.get('/api/auth/bootstrap-status', (_req, res) => {
    const settings = store.getSettings();
    res.json({
      needsAdminSetup: !store.hasAnyAdmin(),
      privacyNotice: settings.privacyNotice,
    });
  });

  app.post('/api/auth/bootstrap-admin', (req: AuthedRequest, res) => {
    if (store.hasAnyAdmin()) {
      res.status(409).json({ error: 'Workspace administrator is already configured.' });
      return;
    }
    const { name, email, password } = req.body || {};
    const cleanEmail = sanitizeEmail(email);
    const cleanName = sanitizeShortText(name, 120);
    if (!cleanName || cleanName.length < 2) {
      res.status(400).json({ error: 'Enter your full name (at least 2 characters).' });
      return;
    }
    if (!isValidEmailFormat(cleanEmail)) {
      res.status(400).json({ error: 'Enter a valid administrator email address.' });
      return;
    }
    const pwCheck = validatePasswordStrength(password || '');
    if (!pwCheck.valid) {
      res.status(400).json({ error: pwCheck.errors[0], details: pwCheck.errors });
      return;
    }

    const admin = store.createUser({
      name: cleanName,
      email: cleanEmail,
      role: 'admin',
      status: 'active',
      password,
      mustChangePassword: false,
      authProvider: 'managed',
    });

    const token = generateSessionToken();
    const session = store.createSession(admin.id, token, req.clientIp || '127.0.0.1', req.deviceInfo || 'Browser');
    store.logActivity({
      userId: admin.id,
      userName: admin.name,
      userEmail: admin.email,
      eventType: 'LOGIN',
      ipAddress: req.clientIp || '127.0.0.1',
      deviceInfo: req.deviceInfo || 'Browser',
      details: 'Initial workspace administrator account initialized',
    });
    store.logAudit({
      actorId: admin.id,
      actorEmail: admin.email,
      action: 'BOOTSTRAP_ADMIN',
      targetUserId: admin.id,
      targetEmail: admin.email,
      summary: `Initialized primary workspace administrator (${admin.email})`,
      ipAddress: req.clientIp || '127.0.0.1',
    });

    res.status(201).json({
      token,
      sessionId: session.id,
      expiresAt: session.expiresAt,
      user: store.toSafeUser(admin),
    });
  });

  app.post('/api/auth/login', (req: AuthedRequest, res) => {
    const { email, password } = req.body || {};
    const cleanEmail = sanitizeEmail(email);
    if (!cleanEmail || typeof password !== 'string' || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const rateKey = `${req.clientIp || 'unknown'}:${cleanEmail}`;
    const rateCheck = loginLimiter.check(rateKey);
    if (!rateCheck.allowed) {
      res.status(429).json({
        error: `Too many failed login attempts. Try again in ${Math.ceil((rateCheck.retryAfterSec || 60) / 60)} minute(s).`,
        retryAfterSec: rateCheck.retryAfterSec,
      });
      return;
    }

    const user = store.findUserByEmail(cleanEmail);
    if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
      const fail = loginLimiter.recordFailure(rateKey);
      res.status(401).json({
        error: fail.locked
          ? 'Account login temporarily locked due to repeated failed attempts.'
          : 'Invalid email or password.',
      });
      return;
    }

    if (user.status !== 'active') {
      res.status(403).json({
        error: 'Your account has been deactivated by an administrator. Contact support for access.',
      });
      return;
    }

    loginLimiter.reset(rateKey);
    const token = generateSessionToken();
    const session = store.createSession(user.id, token, req.clientIp || '127.0.0.1', req.deviceInfo || 'Browser');
    store.logActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      eventType: 'LOGIN',
      ipAddress: req.clientIp || '127.0.0.1',
      deviceInfo: req.deviceInfo || 'Browser',
      details: user.mustChangePassword ? 'First login (temporary password verification)' : 'Signed in with email & password',
    });

    res.json({
      token,
      sessionId: session.id,
      expiresAt: session.expiresAt,
      user: store.toSafeUser(user),
    });
  });

  // Exchange a verified Google OAuth access token for a SheetDesk session
  app.post('/api/auth/google-session', async (req: AuthedRequest, res) => {
    const googleAccessToken = (req.body?.googleAccessToken || '').trim();
    if (!googleAccessToken) {
      res.status(400).json({ error: 'Google access token is required.' });
      return;
    }

    try {
      const userInfoRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${googleAccessToken}` },
        signal: AbortSignal.timeout(8000),
      });
      if (!userInfoRes.ok) {
        res.status(401).json({ error: 'Unable to verify Google account credentials.' });
        return;
      }
      const profile = (await userInfoRes.json()) as {
        email?: string;
        email_verified?: boolean;
        name?: string;
      };
      const email = sanitizeEmail(profile.email || '');
      if (!email || !profile.email_verified) {
        res.status(403).json({ error: 'A verified Google account email is required.' });
        return;
      }

      let user = store.findUserByEmail(email);
      if (user && user.status !== 'active') {
        res.status(403).json({ error: 'Your SheetDesk account is currently inactive.' });
        return;
      }

      if (!user) {
        const isBootstrapped = email === BOOTSTRAPPED_ADMIN_EMAIL || !store.hasAnyAdmin();
        user = store.createUser({
          name: sanitizeShortText(profile.name || email.split('@')[0], 120),
          email,
          role: isBootstrapped ? 'admin' : 'user',
          status: 'active',
          mustChangePassword: false,
          authProvider: 'google',
        });
      }

      const token = generateSessionToken();
      const session = store.createSession(user.id, token, req.clientIp || '127.0.0.1', req.deviceInfo || 'Browser');
      store.logActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        eventType: 'LOGIN',
        ipAddress: req.clientIp || '127.0.0.1',
        deviceInfo: req.deviceInfo || 'Browser',
        details: 'Signed in with Google Workspace',
      });

      res.json({
        token,
        sessionId: session.id,
        expiresAt: session.expiresAt,
        user: store.toSafeUser(user),
      });
    } catch {
      res.status(502).json({ error: 'Google authentication verification failed.' });
    }
  });

  app.get('/api/auth/me', requireAuth({ allowPendingPassword: true }), (req: AuthedRequest, res) => {
    res.json({
      user: store.toSafeUser(req.authUser!),
      sessionId: req.authSession!.id,
      expiresAt: req.authSession!.expiresAt,
      settings: store.getSettings(),
    });
  });

  app.post('/api/auth/heartbeat', requireAuth({ allowPendingPassword: true }), (req: AuthedRequest, res) => {
    store.touchSession(req.authSession!.id, req.clientIp || '127.0.0.1', req.deviceInfo || 'Browser');
    res.json({ ok: true, serverTime: new Date().toISOString() });
  });

  app.post(
    '/api/auth/change-initial-password',
    requireAuth({ allowPendingPassword: true }),
    async (req: AuthedRequest, res) => {
      const user = req.authUser!;
      if (!user.mustChangePassword) {
        res.status(403).json({
          error: 'Password changes are managed by your workspace administrator after initial setup.',
        });
        return;
      }

      const { currentPassword, newPassword, confirmPassword } = req.body || {};
      if (!currentPassword || !newPassword || !confirmPassword) {
        res.status(400).json({ error: 'All password fields are required.' });
        return;
      }
      if (!user.passwordHash || !verifyPassword(currentPassword, user.passwordHash)) {
        res.status(401).json({ error: 'Temporary password is incorrect.' });
        return;
      }
      if (newPassword !== confirmPassword) {
        res.status(400).json({ error: 'New password and confirmation do not match.' });
        return;
      }
      if (newPassword === currentPassword) {
        res.status(400).json({ error: 'Your new password must be different from the temporary password.' });
        return;
      }
      const check = validatePasswordStrength(newPassword);
      if (!check.valid) {
        res.status(400).json({ error: check.errors[0], details: check.errors });
        return;
      }

      const now = new Date().toISOString();
      const updatedUser = store.updateUser(user.id, (u) => {
        u.passwordHash = hashPassword(newPassword);
        u.mustChangePassword = false;
        u.passwordChangedAt = now;
      })!;
      // Invalidate any other sessions for security
      store.revokeAllUserSessions(user.id, req.authSession!.id);
      const activityEv = store.logActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        eventType: 'PASSWORD_CHANGED',
        ipAddress: req.clientIp || '127.0.0.1',
        deviceInfo: req.deviceInfo || 'Browser',
        details: 'Completed mandatory first-login password update',
      });

      const storageBackend = await store.syncUserImmediate(updatedUser);
      await store.syncLatestAuditsImmediate(activityEv);

      res.json({
        ok: true,
        dbSynced: true,
        storageBackend,
        user: store.toSafeUser(updatedUser),
      });
    }
  );

  // Set initial password right after first Google Sign-In so user can also sign in with email & password
  app.post(
    '/api/auth/set-initial-password',
    requireAuth({ allowPendingPassword: true }),
    async (req: AuthedRequest, res) => {
      const user = req.authUser!;
      if (user.passwordHash) {
        res.status(409).json({
          error: 'A password is already configured for this account. Request an admin reset if needed.',
        });
        return;
      }

      const { newPassword, confirmPassword } = req.body || {};
      if (!newPassword || !confirmPassword) {
        res.status(400).json({ error: 'Enter password and confirm password are required.' });
        return;
      }
      if (newPassword !== confirmPassword) {
        res.status(400).json({ error: 'Password and confirm password do not match.' });
        return;
      }
      const check = validatePasswordStrength(newPassword);
      if (!check.valid) {
        res.status(400).json({ error: check.errors[0], details: check.errors });
        return;
      }

      const now = new Date().toISOString();
      const updatedUser = store.updateUser(user.id, (u) => {
        u.passwordHash = hashPassword(newPassword);
        u.mustChangePassword = false;
        u.passwordChangedAt = now;
      })!;

      const activityEv = store.logActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        eventType: 'PASSWORD_CHANGED',
        ipAddress: req.clientIp || '127.0.0.1',
        deviceInfo: req.deviceInfo || 'Browser',
        details: 'Set initial email/password login credentials after Google Sign-In',
      });

      const storageBackend = await store.syncUserImmediate(updatedUser);
      await store.syncLatestAuditsImmediate(activityEv);

      res.json({
        ok: true,
        dbSynced: true,
        storageBackend,
        user: store.toSafeUser(updatedUser),
      });
    }
  );

  // Public Forgot Password request -> creates an Admin Ticket (non-enumerating response) and persists immediately
  app.post('/api/auth/forgot-password-request', async (req: AuthedRequest, res) => {
    const cleanEmail = sanitizeEmail(req.body?.email || '');
    const note = sanitizeShortText(req.body?.message || '', 500);
    if (!isValidEmailFormat(cleanEmail)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }

    const rateKey = `forgot:${req.clientIp || 'unknown'}:${cleanEmail}`;
    const rateCheck = forgotLimiter.check(rateKey);
    if (!rateCheck.allowed) {
      res.status(429).json({
        error: `Too many reset requests. Please try again in ${Math.ceil(
          (rateCheck.retryAfterSec || 60) / 60
        )} minute(s).`,
      });
      return;
    }
    forgotLimiter.recordFailure(rateKey);

    const existing = store.findUserByEmail(cleanEmail);
    let storageBackend = store.getStorageBackend();
    if (existing && existing.status === 'active') {
      const ticket = store.createPasswordResetTicket({
        userId: existing.id,
        userName: existing.name,
        userEmail: existing.email,
        message: note || 'User requested a password change via Forgot Password.',
        ipAddress: req.clientIp || '127.0.0.1',
      });
      const activityEv = store.logActivity({
        userId: existing.id,
        userName: existing.name,
        userEmail: existing.email,
        eventType: 'PASSWORD_RESET_REQUESTED',
        ipAddress: req.clientIp || '127.0.0.1',
        deviceInfo: req.deviceInfo || 'Browser',
        details: note ? `Submitted password reset ticket: ${note}` : 'Submitted password reset ticket to Admin',
      });
      storageBackend = await store.syncTicketImmediate(ticket);
      await store.syncLatestAuditsImmediate(activityEv);
    }

    res.json({
      ok: true,
      dbSynced: true,
      storageBackend,
      message:
        'Your password reset request has been saved to the database and sent to the workspace administrator. Once updated, you will receive an email and can set your own password on next login.',
    });
  });

  app.post('/api/auth/logout', requireAuth({ allowPendingPassword: true }), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    store.revokeSessionById(req.authSession!.id);
    store.logActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      eventType: 'LOGOUT',
      ipAddress: req.clientIp || '127.0.0.1',
      deviceInfo: req.deviceInfo || 'Browser',
      details: 'Signed out manually',
    });
    res.json({ ok: true });
  });

  // =========================================================================
  // USER LINKED SHEETS & GOOGLE SHEETS PROXY ROUTES
  // =========================================================================

  app.get('/api/sheets', requireAuth(), (req: AuthedRequest, res) => {
    const sheets = store.listSheetsForUser(req.authUser!.id);
    res.json({ sheets });
  });

  app.post('/api/sheets/inspect', requireAuth(), async (req: AuthedRequest, res) => {
    const { url } = req.body || {};
    const parsed = validateGoogleSpreadsheetInput(url || '');
    if (!parsed.valid || !parsed.spreadsheetId) {
      res.status(400).json({ error: parsed.error || 'Invalid Google Sheet URL.' });
      return;
    }

    const googleToken = String(req.headers['x-google-access-token'] || '').trim();
    const spreadsheetId = parsed.spreadsheetId;

    // 1. If user provided Google OAuth token, call official Google Sheets API
    if (googleToken) {
      const authResult = await fetchAuthorizedGoogleSheet(spreadsheetId, googleToken);
      if (authResult.ok) {
        res.json({
          spreadsheetId,
          originalTitle: authResult.title || 'Google Sheet',
          availableTabs: (authResult.tabs || []).map((t) => t.name),
          selectedTab: authResult.selectedTab || 'Sheet1',
          permissionType: authResult.permissionType || 'editable',
          connectionStatus: 'connected',
          requiresGoogleAuth: false,
          previewRows: (authResult.formulas || []).slice(0, 6),
        });
        return;
      }
      if (authResult.status === 401) {
        res.status(401).json({
          error: authResult.error,
          requiresGoogleAuth: true,
          spreadsheetId,
        });
        return;
      }
      // Fall back to public read check if 403/other
      const pubFallback = await fetchPublicGoogleSheet(spreadsheetId);
      if (pubFallback.ok) {
        res.json({
          spreadsheetId,
          originalTitle: pubFallback.title || 'Public Google Sheet',
          availableTabs: ['Sheet1'],
          selectedTab: 'Sheet1',
          permissionType: 'editable',
          connectionStatus: 'connected',
          requiresGoogleAuth: false,
          previewRows: (pubFallback.values || []).slice(0, 6),
        });
        return;
      }
      res.status(authResult.status === 404 ? 404 : 403).json({
        error: authResult.error || 'Unable to access this Google Sheet.',
        spreadsheetId,
      });
      return;
    }

    // 2. No Google OAuth token yet: check if publicly readable
    const pub = await fetchPublicGoogleSheet(spreadsheetId);
    if (pub.ok) {
      res.json({
        spreadsheetId,
        originalTitle: pub.title || 'Public Google Sheet',
        availableTabs: ['Sheet1'],
        selectedTab: 'Sheet1',
        permissionType: 'editable',
        connectionStatus: 'connected',
        requiresGoogleAuth: false,
        previewRows: (pub.values || []).slice(0, 6),
      });
      return;
    }

    res.status(403).json({
      error:
        'This spreadsheet is private or restricted. Connect your Google account with Sheets permission to inspect and load it.',
      requiresGoogleAuth: true,
      spreadsheetId,
    });
  });

  app.post('/api/sheets', requireAuth(), async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { sourceType, url, alias, selectedTab, originalTitle, permissionType } = req.body || {};

    // Option A: Create a local persisted SheetDesk workbook (unlimited, supports full Excel engine)
    if (sourceType === 'local_workbook') {
      const title = sanitizeShortText(originalTitle || alias || 'Untitled Workbook', 120) || 'Untitled Workbook';
      const displayAlias = sanitizeShortText(alias || title, 120) || title;
      const starterTab = createBlankTab(sanitizeShortText(selectedTab || 'Sheet1', 60) || 'Sheet1');
      const workbookData: WorkbookData = {
        activeTabId: starterTab.id,
        tabs: [starterTab],
      };
      const sheet = store.createSheet({
        ownerId: user.id,
        googleSheetId: `local_${crypto.randomBytes(6).toString('hex')}`,
        sourceType: 'local_workbook',
        originalTitle: title,
        alias: displayAlias,
        availableTabs: [starterTab.name],
        selectedTab: starterTab.name,
        permissionType: 'editable',
        connectionStatus: 'local_workbook',
        remoteRevisionHash: null,
        workbookData,
      });
      store.logActivity({
        userId: user.id,
        userName: user.name,
        userEmail: user.email,
        eventType: 'SHEET_LINKED',
        ipAddress: req.clientIp || '127.0.0.1',
        deviceInfo: req.deviceInfo || 'Browser',
        details: `Created workbook "${sheet.alias}"`,
      });
      res.status(201).json({ sheet: { ...sheet, workbookData: undefined } });
      return;
    }

    // Option B: Link a real Google Sheet URL
    const parsed = validateGoogleSpreadsheetInput(url || '');
    if (!parsed.valid || !parsed.spreadsheetId) {
      res.status(400).json({ error: parsed.error || 'Invalid Google Sheet URL.' });
      return;
    }
    const spreadsheetId = parsed.spreadsheetId;
    const googleToken = String(req.headers['x-google-access-token'] || '').trim();

    let resolvedTitle = sanitizeShortText(originalTitle || '', 200) || `Google Sheet (${spreadsheetId.slice(0, 8)})`;
    let resolvedTabs = [sanitizeShortText(selectedTab || 'Sheet1', 80) || 'Sheet1'];
    let resolvedSelectedTab = resolvedTabs[0];
    let resolvedPermission: 'editable' | 'read_only' =
      permissionType === 'read_only' ? 'read_only' : 'editable';
    let resolvedStatus: 'connected' | 'auth_required' = 'connected';
    let remoteHash: string | null = null;
    let tabsData: WorksheetData[] = [createBlankTab(resolvedSelectedTab)];

    if (googleToken) {
      const authFetch = await fetchAuthorizedGoogleSheet(spreadsheetId, googleToken, selectedTab);
      if (authFetch.ok) {
        resolvedTitle = authFetch.title || resolvedTitle;
        const metaTabs = authFetch.tabs || [{ name: 'Sheet1', frozenRows: 0, frozenCols: 0 }];
        resolvedTabs = metaTabs.map((t) => t.name);
        resolvedSelectedTab = authFetch.selectedTab || resolvedTabs[0];
        resolvedPermission = permissionType === 'read_only' ? 'read_only' : authFetch.permissionType || 'editable';
        remoteHash = hashContent(authFetch.formulas || []);
        tabsData = metaTabs.map((t) => {
          if (t.name === resolvedSelectedTab) {
            return gridValuesToTab(
              t.name,
              authFetch.formulas || [],
              authFetch.displayValues,
              t.frozenRows,
              t.frozenCols
            );
          }
          const blank = createBlankTab(t.name);
          blank.frozenRows = t.frozenRows;
          blank.frozenCols = t.frozenCols;
          return blank;
        });
      } else {
        res.status(authFetch.status === 404 ? 404 : 403).json({
          error: authFetch.error || 'Could not load Google Sheet.',
        });
        return;
      }
    } else {
      const pubFetch = await fetchPublicGoogleSheet(spreadsheetId, selectedTab);
      if (pubFetch.ok) {
        resolvedTitle = sanitizeShortText(originalTitle || pubFetch.title || resolvedTitle, 200);
        // Keep editable by default so user can edit immediately and sync once Google OAuth is connected
        resolvedPermission = 'editable';
        remoteHash = hashContent(pubFetch.values || []);
        tabsData = [gridValuesToTab(resolvedSelectedTab, pubFetch.values || [], pubFetch.values, 1, 0)];
      } else {
        // Still allow saving link in auth_required state if user explicitly chooses to connect Google later
        if (req.body?.allowDeferredAuth) {
          resolvedStatus = 'auth_required';
          resolvedPermission = 'editable';
        } else {
          res.status(403).json({
            error: pubFetch.error || 'Google sign-in is required to link this private spreadsheet.',
            requiresGoogleAuth: true,
          });
          return;
        }
      }
    }

    const activeTab = tabsData.find((t) => t.name === resolvedSelectedTab) || tabsData[0];
    const sheet = store.createSheet({
      ownerId: user.id,
      googleSheetId: spreadsheetId,
      sourceType: 'google_sheet',
      originalTitle: resolvedTitle,
      alias: sanitizeShortText(alias || resolvedTitle, 120) || resolvedTitle,
      availableTabs: resolvedTabs,
      selectedTab: activeTab.name,
      permissionType: resolvedPermission,
      connectionStatus: resolvedStatus,
      remoteRevisionHash: remoteHash,
      workbookData: {
        activeTabId: activeTab.id,
        tabs: tabsData,
      },
    });

    store.logActivity({
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      eventType: 'SHEET_LINKED',
      ipAddress: req.clientIp || '127.0.0.1',
      deviceInfo: req.deviceInfo || 'Browser',
      details: `Linked Google Sheet "${sheet.alias}" (${spreadsheetId.slice(0, 10)}...)`,
    });

    res.status(201).json({ sheet: { ...sheet, workbookData: undefined } });
  });

  app.get('/api/sheets/:id', requireAuth(), (req: AuthedRequest, res) => {
    const sheet = store.getSheetById(req.params.id);
    if (!sheet) {
      res.status(404).json({ error: 'Spreadsheet not found.' });
      return;
    }
    if (sheet.ownerId !== req.authUser!.id) {
      res.status(403).json({ error: 'You do not have permission to view this spreadsheet.' });
      return;
    }
    if (sheet.connectionStatus === 'revoked') {
      res.status(403).json({ error: 'Access to this linked sheet was revoked by an administrator.' });
      return;
    }
    res.json({ sheet, history: store.listSheetHistory(sheet.id, 100) });
  });

  app.get('/api/sheets/:id/history', requireAuth(), (req: AuthedRequest, res) => {
    const sheet = store.getSheetById(req.params.id);
    if (!sheet) {
      res.status(404).json({ error: 'Spreadsheet not found.' });
      return;
    }
    if (sheet.ownerId !== req.authUser!.id) {
      res.status(403).json({ error: 'You do not have permission to view this spreadsheet history.' });
      return;
    }
    if (sheet.connectionStatus === 'revoked') {
      res.status(403).json({ error: 'Access to this linked sheet was revoked by an administrator.' });
      return;
    }
    res.json({ history: store.listSheetHistory(sheet.id, 150) });
  });

  async function extractGoogleErrorDetail(res: globalThis.Response): Promise<string> {
    const errText = await res.text().catch(() => '');
    try {
      const parsed = JSON.parse(errText) as { error?: { message?: string } };
      if (parsed?.error?.message) return parsed.error.message;
    } catch {
      // ignore non-JSON error
    }
    return errText.slice(0, 140);
  }

  async function pushTabValuesToGoogle(
    googleSheetId: string,
    tab: WorksheetData,
    googleToken: string
  ): Promise<{ ok: boolean; status: number; hash?: string; requiresGoogleAuth?: boolean; error?: string }> {
    const values = tabToGridMatrix(tab);
    const clearUrl = buildGoogleTabClearUrl(googleSheetId, tab.name);
    const putUrl = buildGoogleTabUpdateUrl(googleSheetId, tab.name);
    try {
      // Clear unbounded tab range first so deleted/cleared cells in SheetDesk clear in Google Sheets
      // without hitting grid limits on smaller Google Sheets
      const clearRes = await fetch(clearUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${googleToken}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
        signal: AbortSignal.timeout(12000),
      });

      if (clearRes.status === 401) {
        return {
          ok: false,
          status: 401,
          requiresGoogleAuth: true,
          error: 'Google session expired. Reconnect Google to resume live sync.',
        };
      }
      if (clearRes.status === 403) {
        return {
          ok: false,
          status: 403,
          error: 'Google Sheets denied write permission. Ensure your Google account has Editor access to this spreadsheet.',
        };
      }
      if (!clearRes.ok) {
        const detail = await extractGoogleErrorDetail(clearRes);
        return {
          ok: false,
          status: clearRes.status,
          error: `Google Sheets clear failed (${clearRes.status})${detail ? `: ${detail}` : '.'}`,
        };
      }

      const hasAnyValue = values.some((row) => row.some((v) => v !== ''));
      if (!hasAnyValue) {
        return { ok: true, status: 200, hash: hashContent(values) };
      }

      const putRes = await fetch(putUrl, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${googleToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ values }),
        signal: AbortSignal.timeout(15000),
      });
      if (putRes.status === 401) {
        return {
          ok: false,
          status: 401,
          requiresGoogleAuth: true,
          error: 'Google session expired. Reconnect Google to resume live sync.',
        };
      }
      if (!putRes.ok) {
        const detail = await extractGoogleErrorDetail(putRes);
        return {
          ok: false,
          status: putRes.status,
          error:
            putRes.status === 403
              ? 'Google Sheets denied write permission. Ensure your Google account has Editor access to this spreadsheet.'
              : `Google Sheets write failed (${putRes.status})${detail ? `: ${detail}` : '.'}`,
        };
      }
      return { ok: true, status: 200, hash: hashContent(values) };
    } catch (err) {
      return {
        ok: false,
        status: 502,
        error: err instanceof Error ? err.message : 'Network error syncing to Google Sheets.',
      };
    }
  }

  app.patch('/api/sheets/:id', requireAuth(), async (req: AuthedRequest, res) => {
    const sheet = store.getSheetById(req.params.id);
    if (!sheet) {
      res.status(404).json({ error: 'Spreadsheet not found.' });
      return;
    }
    if (sheet.ownerId !== req.authUser!.id) {
      res.status(403).json({ error: 'You do not have permission to modify this spreadsheet.' });
      return;
    }
    if (sheet.connectionStatus === 'revoked') {
      res.status(403).json({ error: 'Access to this spreadsheet has been revoked.' });
      return;
    }

    const prevWorkbookSnapshot: WorkbookData | undefined = sheet.workbookData
      ? {
          activeTabId: sheet.workbookData.activeTabId,
          tabs: sheet.workbookData.tabs.map((t) => ({
            ...t,
            cells: { ...t.cells },
          })),
        }
      : undefined;

    const { alias, selectedTab, workbookData, autoSyncGoogle, followUpRoutine, permissionType } =
      req.body || {};
    let workbookChanged = false;
    let routineChanged = false;

    const updated = store.updateSheet(sheet.id, (s) => {
      if (typeof alias === 'string' && alias.trim().length > 0) {
        s.alias = sanitizeShortText(alias, 120);
      }
      if (typeof selectedTab === 'string' && selectedTab.trim().length > 0) {
        s.selectedTab = sanitizeShortText(selectedTab, 120);
      }
      if (typeof autoSyncGoogle === 'boolean') {
        s.autoSyncGoogle = autoSyncGoogle;
      }
      if (permissionType === 'editable' || permissionType === 'read_only') {
        s.permissionType = permissionType;
      }
      if (followUpRoutine !== undefined) {
        s.followUpRoutine =
          followUpRoutine === null
            ? null
            : {
                ...(followUpRoutine as FollowUpRoutineConfig),
                updatedAt: new Date().toISOString(),
              };
        routineChanged = true;
      }
      if (workbookData && typeof workbookData === 'object' && Array.isArray(workbookData.tabs)) {
        s.workbookData = workbookData as WorkbookData;
        s.availableTabs = workbookData.tabs.map((t: WorksheetData) => t.name);
        workbookChanged = true;
        if (s.sourceType === 'google_sheet') {
          s.hasUnsyncedChanges = true;
        }
      }
    });

    if (routineChanged && updated) {
      store.logActivity({
        userId: req.authUser!.id,
        userName: req.authUser!.name,
        userEmail: req.authUser!.email,
        eventType: 'FOLLOWUP_UPDATED',
        ipAddress: req.clientIp || '127.0.0.1',
        deviceInfo: req.deviceInfo || 'Browser',
        details: `Updated follow-up routine on "${updated.alias}"`,
      });
    }

    // Automatic real-time write-back to Google Sheets when connected & autoSyncGoogle is enabled
    let googleSynced = false;
    let googleSyncError: string | undefined;
    let googleAuthExpired = false;
    const googleToken = String(req.headers['x-google-access-token'] || '').trim();

    if (
      workbookChanged &&
      updated &&
      updated.sourceType === 'google_sheet' &&
      updated.autoSyncGoogle !== false &&
      updated.permissionType !== 'read_only' &&
      updated.workbookData
    ) {
      if (!googleToken) {
        googleAuthExpired = true;
        googleSyncError =
          'Saved to SheetDesk DB. Connect Google to sync edits live to Google Sheets.';
        const authSheet = store.updateSheet(updated.id, (s) => {
          s.connectionStatus = 'auth_required';
        });
        if (authSheet) await store.syncSheetImmediate(authSheet);
      } else {
        const targetTab =
          updated.workbookData.tabs.find((t) => t.id === updated.workbookData!.activeTabId) ||
          updated.workbookData.tabs[0];
        if (targetTab) {
          const pushResult = await pushTabValuesToGoogle(
            updated.googleSheetId,
            targetTab,
            googleToken
          );
          if (pushResult.ok) {
            googleSynced = true;
            const now = new Date().toISOString();
            const syncedSheet = store.updateSheet(updated.id, (s) => {
              s.lastSyncedAt = now;
              s.remoteRevisionHash = pushResult.hash || s.remoteRevisionHash;
              s.hasUnsyncedChanges = false;
              s.connectionStatus = 'connected';
            });
            if (syncedSheet) await store.syncSheetImmediate(syncedSheet);
          } else {
            googleSyncError = pushResult.error;
            googleAuthExpired = Boolean(pushResult.requiresGoogleAuth);
            const errSheet = store.updateSheet(updated.id, (s) => {
              s.connectionStatus = pushResult.requiresGoogleAuth ? 'auth_required' : 'sync_error';
            });
            if (errSheet) await store.syncSheetImmediate(errSheet);
          }
        }
      }
    } else if (updated) {
      await store.syncSheetImmediate(updated);
    }

    if (workbookChanged && updated) {
      const diff = diffWorkbookCells(prevWorkbookSnapshot, updated.workbookData, updated.selectedTab);
      if (diff.totalChanges > 0) {
        const syncStatus = googleSynced
          ? 'synced_google'
          : googleAuthExpired
            ? 'auth_required'
            : googleSyncError
              ? 'sync_error'
              : 'local_saved';

        const historyEntry = store.recordSheetHistory({
          sheetId: updated.id,
          tabName: diff.primaryTabName,
          actionType: 'edit',
          summary: diff.summary,
          details: diff.details,
          changedCells: diff.changedCells,
          syncStatus,
          syncMessage: googleSyncError,
          actorId: req.authUser!.id,
          actorName: req.authUser!.name,
          actorEmail: req.authUser!.email,
        });
        await store.syncSheetHistoryImmediate(historyEntry);

        store.logActivity({
          userId: req.authUser!.id,
          userName: req.authUser!.name,
          userEmail: req.authUser!.email,
          eventType: googleSynced ? 'SHEET_SYNCED' : 'SHEET_EDITED',
          ipAddress: req.clientIp || '127.0.0.1',
          deviceInfo: req.deviceInfo || 'Browser',
          details: `${diff.summary} in "${updated.alias}"${
            googleSynced ? ' (Synced to Google Sheets)' : ''
          }`,
        });
      }
    }

    const latest = store.getSheetById(sheet.id);
    res.json({
      sheet: latest ? { ...latest, workbookData: undefined } : null,
      googleSynced,
      googleSyncError,
      googleAuthExpired,
      history: store.listSheetHistory(sheet.id, 100),
    });
  });

  app.post('/api/sheets/:id/primary', requireAuth(), (req: AuthedRequest, res) => {
    const updated = store.setPrimarySheet(req.authUser!.id, req.params.id);
    if (!updated) {
      res.status(404).json({ error: 'Spreadsheet not found.' });
      return;
    }
    store.logActivity({
      userId: req.authUser!.id,
      userName: req.authUser!.name,
      userEmail: req.authUser!.email,
      eventType: 'PRIMARY_SHEET_SET',
      ipAddress: req.clientIp || '127.0.0.1',
      deviceInfo: req.deviceInfo || 'Browser',
      details: `Set "${updated.alias}" as Primary Working Sheet`,
    });
    res.json({ sheet: { ...updated, workbookData: undefined } });
  });

  // Follow-Up Routine Dashboard API
  app.get('/api/followups', requireAuth(), (req: AuthedRequest, res) => {
    const userSheets = store.listSheetsWithWorkbooksForUser(req.authUser!.id);
    const primarySheet = userSheets.find((s) => s.isPrimary) || userSheets[0] || null;
    const now = new Date();

    const followUps = userSheets.flatMap((s) => extractSheetFollowUps(s, now));
    const sheetsSummary = userSheets.map((s) => {
      const tabs = (s.workbookData?.tabs || []).map((t) => ({
        id: t.id,
        name: t.name,
        columns: extractWorksheetColumns(t),
        suggestedRoutine: suggestDefaultFollowUpRoutine(t),
      }));
      return {
        id: s.id,
        alias: s.alias,
        originalTitle: s.originalTitle,
        sourceType: s.sourceType,
        isPrimary: Boolean(s.isPrimary),
        selectedTab: s.selectedTab,
        followUpRoutine: s.followUpRoutine || null,
        tabs,
      };
    });

    res.json({
      primarySheetId: primarySheet?.id || null,
      sheets: sheetsSummary,
      followUps,
    });
  });

  app.post('/api/followups/:sheetId/row-action', requireAuth(), async (req: AuthedRequest, res) => {
    const sheet = store.getSheetById(req.params.sheetId);
    if (!sheet || sheet.ownerId !== req.authUser!.id) {
      res.status(404).json({ error: 'Spreadsheet not found.' });
      return;
    }
    if (!sheet.workbookData) {
      res.status(400).json({ error: 'Spreadsheet has no editable worksheet data.' });
      return;
    }
    const routine = sheet.followUpRoutine;
    if (!routine) {
      res.status(400).json({ error: 'Configure a Follow-Up Routine for this sheet first.' });
      return;
    }

    const prevWorkbookSnapshot: WorkbookData = {
      activeTabId: sheet.workbookData.activeTabId,
      tabs: sheet.workbookData.tabs.map((t) => ({
        ...t,
        cells: { ...t.cells },
      })),
    };

    const { action, rowIndex, newDateTime, contactName, phone, notes, statusText } = req.body || {};
    const tab =
      sheet.workbookData.tabs.find((t) => t.name === routine.tabName) || sheet.workbookData.tabs[0];
    if (!tab) {
      res.status(400).json({ error: 'Target worksheet tab not found.' });
      return;
    }

    let detailMsg = '';

    if (action === 'mark_done') {
      const r = Number(rowIndex);
      if (!Number.isInteger(r) || r < 1) {
        res.status(400).json({ error: 'Valid rowIndex is required.' });
        return;
      }
      const targetStatusCol = routine.statusCol !== null ? routine.statusCol : routine.dateTimeCol + 1;
      if (routine.statusCol === null) {
        routine.statusCol = targetStatusCol;
        if (!tab.cells[`0,${targetStatusCol}`]) {
          tab.cells[`0,${targetStatusCol}`] = 'Status';
        }
      }
      tab.cells[`${r},${targetStatusCol}`] = 'Done';
      detailMsg = `Marked follow-up row ${r + 1} as Done in "${sheet.alias}"`;
    } else if (action === 'reschedule') {
      const r = Number(rowIndex);
      const nextDt = sanitizeShortText(String(newDateTime || ''), 64);
      if (!Number.isInteger(r) || r < 1 || !nextDt) {
        res.status(400).json({ error: 'Valid rowIndex and newDateTime are required.' });
        return;
      }
      tab.cells[`${r},${routine.dateTimeCol}`] = nextDt;
      if (routine.statusCol !== null && (tab.cells[`${r},${routine.statusCol}`] || '').toLowerCase() === 'done') {
        tab.cells[`${r},${routine.statusCol}`] = 'Pending';
      }
      detailMsg = `Rescheduled follow-up row ${r + 1} to ${nextDt} in "${sheet.alias}"`;
    } else if (action === 'add_row') {
      const cName = sanitizeShortText(String(contactName || ''), 120);
      const dtVal = sanitizeShortText(String(newDateTime || ''), 64);
      if (!cName || !dtVal) {
        res.status(400).json({ error: 'Contact name and follow-up date/time are required.' });
        return;
      }
      // Ensure headers exist in row 0
      if (!tab.cells[`0,${routine.contactCol}`]) tab.cells[`0,${routine.contactCol}`] = 'Contact Name';
      if (!tab.cells[`0,${routine.dateTimeCol}`]) tab.cells[`0,${routine.dateTimeCol}`] = 'Follow-Up Time';

      let maxRow = 0;
      for (const key of Object.keys(tab.cells)) {
        const [rStr] = key.split(',');
        const rn = Number(rStr);
        if (Number.isInteger(rn) && rn > maxRow && (tab.cells[key] || '').trim() !== '') {
          maxRow = rn;
        }
      }
      const nextRow = maxRow + 1;
      if (nextRow >= tab.rowCount) tab.rowCount = nextRow + 20;
      tab.cells[`${nextRow},${routine.contactCol}`] = cName;
      tab.cells[`${nextRow},${routine.dateTimeCol}`] = dtVal;
      if (routine.statusCol !== null) {
        tab.cells[`${nextRow},${routine.statusCol}`] =
          sanitizeShortText(String(statusText || 'Pending'), 40) || 'Pending';
      }
      if (routine.phoneCol !== null && phone) {
        tab.cells[`${nextRow},${routine.phoneCol}`] = sanitizeShortText(String(phone), 64);
      }
      if (routine.notesCol !== null && notes) {
        tab.cells[`${nextRow},${routine.notesCol}`] = sanitizeShortText(String(notes), 300);
      }
      detailMsg = `Added follow-up for "${cName}" (${dtVal}) in "${sheet.alias}"`;
    } else {
      res.status(400).json({ error: 'Unsupported follow-up action.' });
      return;
    }

    const updatedSheet = store.updateSheet(sheet.id, (s) => {
      s.workbookData = sheet.workbookData;
      s.followUpRoutine = routine;
      if (s.sourceType === 'google_sheet') s.hasUnsyncedChanges = true;
    });

    store.logActivity({
      userId: req.authUser!.id,
      userName: req.authUser!.name,
      userEmail: req.authUser!.email,
      eventType: 'FOLLOWUP_UPDATED',
      ipAddress: req.clientIp || '127.0.0.1',
      deviceInfo: req.deviceInfo || 'Browser',
      details: detailMsg,
    });

    // Auto-sync updated row to Google Sheets when connected
    let googleSynced = false;
    let googleSyncError: string | undefined;
    const googleToken = String(req.headers['x-google-access-token'] || '').trim();
    if (sheet.sourceType === 'google_sheet' && sheet.autoSyncGoogle !== false && googleToken) {
      const pushRes = await pushTabValuesToGoogle(sheet.googleSheetId, tab, googleToken);
      if (pushRes.ok) {
        googleSynced = true;
        const synced = store.updateSheet(sheet.id, (s) => {
          s.lastSyncedAt = new Date().toISOString();
          s.remoteRevisionHash = pushRes.hash || s.remoteRevisionHash;
          s.hasUnsyncedChanges = false;
          s.connectionStatus = 'connected';
        });
        if (synced) await store.syncSheetImmediate(synced);
      } else {
        googleSyncError = pushRes.error;
        if (updatedSheet) await store.syncSheetImmediate(updatedSheet);
      }
    } else if (updatedSheet) {
      await store.syncSheetImmediate(updatedSheet);
    }

    const diff = diffWorkbookCells(prevWorkbookSnapshot, sheet.workbookData, tab.name);
    const historyEntry = store.recordSheetHistory({
      sheetId: sheet.id,
      tabName: tab.name,
      actionType: 'followup_edit',
      summary: detailMsg,
      details: diff.details || detailMsg,
      changedCells: diff.changedCells,
      syncStatus: googleSynced
        ? 'synced_google'
        : sheet.sourceType === 'google_sheet'
          ? googleToken
            ? 'sync_error'
            : 'auth_required'
          : 'local_saved',
      syncMessage: googleSyncError,
      actorId: req.authUser!.id,
      actorName: req.authUser!.name,
      actorEmail: req.authUser!.email,
    });
    await store.syncSheetHistoryImmediate(historyEntry);

    res.json({ ok: true, googleSynced, googleSyncError });
  });

  // Personal User Audit Log (strictly scoped to the authenticated user, date-wise filterable)
  app.get('/api/auth/my-activity', requireAuth(), (req: AuthedRequest, res) => {
    const fromDate = String(req.query.fromDate || '').trim() || undefined;
    const toDate = String(req.query.toDate || '').trim() || undefined;
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(10, Number(req.query.pageSize || 20)));

    const logs = store.listActivityLogs(req.authUser!.id, { fromDate, toDate }).map((l) => ({
      ...l,
      ipAddress: 'Protected',
    }));
    const total = logs.length;
    const start = (page - 1) * pageSize;
    res.json({
      logs: logs.slice(start, start + pageSize),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    });
  });

  app.post('/api/sheets/:id/refresh', requireAuth(), async (req: AuthedRequest, res) => {
    const sheet = store.getSheetById(req.params.id);
    if (!sheet) {
      res.status(404).json({ error: 'Spreadsheet not found.' });
      return;
    }
    if (sheet.ownerId !== req.authUser!.id) {
      res.status(403).json({ error: 'You do not have permission to refresh this spreadsheet.' });
      return;
    }
    if (sheet.sourceType === 'local_workbook') {
      res.json({ sheet, conflict: false });
      return;
    }

    const targetTab = sanitizeShortText(req.body?.tabName || sheet.selectedTab, 120) || sheet.selectedTab;
    const googleToken = String(req.headers['x-google-access-token'] || '').trim();
    const forceReplace = Boolean(req.body?.forceReplace);

    let remoteTitle = sheet.originalTitle;
    let remoteTabs: Array<{ name: string; frozenRows: number; frozenCols: number }> = sheet.availableTabs.map(
      (name) => ({ name, frozenRows: 1, frozenCols: 0 })
    );
    let formulas: unknown[][] = [];
    let displayValues: unknown[][] = [];
    let perm = sheet.permissionType;

    if (googleToken) {
      const fetched = await fetchAuthorizedGoogleSheet(sheet.googleSheetId, googleToken, targetTab);
      if (!fetched.ok) {
        // Preserve local workbook data on failure!
        store.updateSheet(sheet.id, (s) => {
          s.connectionStatus = fetched.status === 401 ? 'auth_required' : 'sync_error';
        });
        res.status(fetched.status === 401 ? 401 : 502).json({
          error: fetched.error || 'Sync failed. Your local draft has been preserved.',
          requiresGoogleAuth: fetched.status === 401,
        });
        return;
      }
      remoteTitle = fetched.title || remoteTitle;
      remoteTabs = fetched.tabs || remoteTabs;
      formulas = fetched.formulas || [];
      displayValues = fetched.displayValues || [];
      perm = fetched.permissionType || perm;
    } else {
      const pub = await fetchPublicGoogleSheet(sheet.googleSheetId, targetTab);
      if (!pub.ok) {
        store.updateSheet(sheet.id, (s) => {
          s.connectionStatus = 'auth_required';
        });
        res.status(403).json({
          error: 'Connect Google Sheets to refresh this private spreadsheet. Your local data is preserved.',
          requiresGoogleAuth: true,
        });
        return;
      }
      formulas = pub.values || [];
      displayValues = pub.values || [];
      perm = 'editable';
    }

    const incomingHash = hashContent(formulas);
    const externalChanged = Boolean(sheet.remoteRevisionHash && sheet.remoteRevisionHash !== incomingHash);
    if (externalChanged && sheet.hasUnsyncedChanges && !forceReplace) {
      store.updateSheet(sheet.id, (s) => {
        s.connectionStatus = 'conflict';
      });
      res.status(409).json({
        conflict: true,
        error:
          'This Google Sheet was modified externally while you have unsynced local edits. Review before overwriting.',
      });
      return;
    }

    const existingTabs = sheet.workbookData?.tabs || [];
    const refreshedTabs: WorksheetData[] = remoteTabs.map((rt) => {
      const prev = existingTabs.find((t) => t.name === rt.name);
      if (rt.name === targetTab) {
        const nextTab = gridValuesToTab(rt.name, formulas, displayValues, rt.frozenRows, rt.frozenCols);
        if (prev) {
          nextTab.id = prev.id;
          nextTab.styles = prev.styles;
          nextTab.conditionalRules = prev.conditionalRules;
          nextTab.colWidths = prev.colWidths;
          nextTab.rowHeights = prev.rowHeights;
        }
        return nextTab;
      }
      return prev || createBlankTab(rt.name);
    });

    const prevWorkbookSnapshot: WorkbookData | undefined = sheet.workbookData
      ? {
          activeTabId: sheet.workbookData.activeTabId,
          tabs: sheet.workbookData.tabs.map((t) => ({
            ...t,
            cells: { ...t.cells },
          })),
        }
      : undefined;

    const active = refreshedTabs.find((t) => t.name === targetTab) || refreshedTabs[0];
    const nextWorkbook: WorkbookData = { activeTabId: active.id, tabs: refreshedTabs };
    const updated = store.updateSheet(sheet.id, (s) => {
      s.originalTitle = remoteTitle;
      s.availableTabs = remoteTabs.map((t) => t.name);
      s.selectedTab = active.name;
      s.permissionType = perm;
      s.connectionStatus = 'connected';
      s.lastSyncedAt = new Date().toISOString();
      s.remoteRevisionHash = incomingHash;
      s.hasUnsyncedChanges = false;
      s.workbookData = nextWorkbook;
    });
    if (updated) await store.syncSheetImmediate(updated);

    const diff = diffWorkbookCells(prevWorkbookSnapshot, nextWorkbook, active.name);
    const historyEntry = store.recordSheetHistory({
      sheetId: sheet.id,
      tabName: active.name,
      actionType: 'sync_pull',
      summary:
        diff.totalChanges > 0
          ? `Pulled ${diff.totalChanges} cell update(s) from Google Sheets`
          : `Refreshed "${active.name}" from Google Sheets (no cell changes)`,
      details:
        diff.totalChanges > 0
          ? diff.details
          : `Checked Google Sheet "${remoteTitle}" and confirmed local workbook is up to date.`,
      changedCells: diff.changedCells,
      syncStatus: 'synced_google',
      actorId: req.authUser!.id,
      actorName: req.authUser!.name,
      actorEmail: req.authUser!.email,
    });
    await store.syncSheetHistoryImmediate(historyEntry);

    store.logActivity({
      userId: req.authUser!.id,
      userName: req.authUser!.name,
      userEmail: req.authUser!.email,
      eventType: 'SHEET_SYNCED',
      ipAddress: req.clientIp || '127.0.0.1',
      deviceInfo: req.deviceInfo || 'Browser',
      details: `Refreshed "${sheet.alias}" (${active.name}) from Google Sheets`,
    });

    res.json({ sheet: updated, conflict: false, history: store.listSheetHistory(sheet.id, 100) });
  });

  app.post('/api/sheets/:id/sync', requireAuth(), async (req: AuthedRequest, res) => {
    const sheet = store.getSheetById(req.params.id);
    if (!sheet) {
      res.status(404).json({ error: 'Spreadsheet not found.' });
      return;
    }
    if (sheet.ownerId !== req.authUser!.id) {
      res.status(403).json({ error: 'You do not have permission to sync this spreadsheet.' });
      return;
    }
    if (sheet.sourceType === 'local_workbook') {
      res.json({ ok: true, lastSyncedAt: new Date().toISOString(), sheet });
      return;
    }
    if (sheet.permissionType === 'read_only') {
      res.status(403).json({ error: 'This spreadsheet is Read Only. Changes cannot be written back to Google Sheets.' });
      return;
    }

    const googleToken = String(req.headers['x-google-access-token'] || '').trim();
    if (!googleToken) {
      res.status(401).json({
        error: 'Connect your Google account to write changes back to Google Sheets.',
        requiresGoogleAuth: true,
      });
      return;
    }

    const { tabId, forceOverwrite, confirmedByUser } = req.body || {};
    if (!confirmedByUser) {
      res.status(400).json({ error: 'Explicit user confirmation is required before writing to Google Sheets.' });
      return;
    }

    const tabs = sheet.workbookData?.tabs || [];
    const targetTab = tabs.find((t) => t.id === tabId) || tabs[0];
    if (!targetTab) {
      res.status(400).json({ error: 'No active worksheet found to sync.' });
      return;
    }

    // Conflict check before writing back to Google Sheets
    if (!forceOverwrite && sheet.remoteRevisionHash) {
      const currentRemote = await fetchAuthorizedGoogleSheet(sheet.googleSheetId, googleToken, targetTab.name);
      if (currentRemote.ok) {
        const liveHash = hashContent(currentRemote.formulas || []);
        if (liveHash !== sheet.remoteRevisionHash) {
          store.updateSheet(sheet.id, (s) => {
            s.connectionStatus = 'conflict';
          });
          res.status(409).json({
            conflict: true,
            error:
              'External changes were detected in Google Sheets since your last sync. Refresh or confirm overwrite to continue.',
          });
          return;
        }
      }
    }

    const pushResult = await pushTabValuesToGoogle(sheet.googleSheetId, targetTab, googleToken);
    if (!pushResult.ok) {
      if (pushResult.status === 401) {
        store.updateSheet(sheet.id, (s) => {
          s.connectionStatus = 'auth_required';
        });
        res.status(401).json({
          error: pushResult.error || 'Google session expired. Reconnect Google Sheets.',
          requiresGoogleAuth: true,
        });
        return;
      }
      if (pushResult.status === 403) {
        store.updateSheet(sheet.id, (s) => {
          s.permissionType = 'read_only';
          s.connectionStatus = 'connected';
        });
        res.status(403).json({
          error:
            'Google Sheets denied edit access (View-Only permission). Sheet switched to Read Only mode; you can still export your draft.',
          downgradedToReadOnly: true,
        });
        return;
      }
      store.updateSheet(sheet.id, (s) => {
        s.connectionStatus = 'sync_error';
      });
      res.status(502).json({
        error: `${pushResult.error || 'Google Sheets write failed.'} Your local edits are preserved.`,
      });
      return;
    }

    const now = new Date().toISOString();
    const updated = store.updateSheet(sheet.id, (s) => {
      s.lastSyncedAt = now;
      s.remoteRevisionHash = pushResult.hash || s.remoteRevisionHash;
      s.hasUnsyncedChanges = false;
      s.connectionStatus = 'connected';
    });
    if (updated) await store.syncSheetImmediate(updated);

    const historyEntry = store.recordSheetHistory({
      sheetId: sheet.id,
      tabName: targetTab.name,
      actionType: 'sync_push',
      summary: `Synced "${targetTab.name}" live to Google Sheets`,
      details: `Pushed SheetDesk edits for "${sheet.alias}" directly to Google Sheets.`,
      changedCells: [],
      syncStatus: 'synced_google',
      actorId: req.authUser!.id,
      actorName: req.authUser!.name,
      actorEmail: req.authUser!.email,
    });
    await store.syncSheetHistoryImmediate(historyEntry);

    store.logActivity({
      userId: req.authUser!.id,
      userName: req.authUser!.name,
      userEmail: req.authUser!.email,
      eventType: 'SHEET_SYNCED',
      ipAddress: req.clientIp || '127.0.0.1',
      deviceInfo: req.deviceInfo || 'Browser',
      details: `Synced "${sheet.alias}" (${targetTab.name}) back to Google Sheets`,
    });

    res.json({
      ok: true,
      lastSyncedAt: now,
      sheet: updated,
      history: store.listSheetHistory(sheet.id, 100),
    });
  });

  app.delete('/api/sheets/:id', requireAuth(), (req: AuthedRequest, res) => {
    const sheet = store.getSheetById(req.params.id);
    if (!sheet) {
      res.status(404).json({ error: 'Spreadsheet not found.' });
      return;
    }
    if (sheet.ownerId !== req.authUser!.id) {
      res.status(403).json({ error: 'You do not have permission to remove this spreadsheet.' });
      return;
    }
    store.deleteSheet(sheet.id);
    store.logActivity({
      userId: req.authUser!.id,
      userName: req.authUser!.name,
      userEmail: req.authUser!.email,
      eventType: 'SHEET_REMOVED',
      ipAddress: req.clientIp || '127.0.0.1',
      deviceInfo: req.deviceInfo || 'Browser',
      details: `Removed linked sheet "${sheet.alias}"`,
    });
    res.json({ ok: true });
  });

  // =========================================================================
  // ADMIN-ONLY ROUTES (STRICT SERVER-SIDE ROLE ENFORCEMENT)
  // =========================================================================

  app.get('/api/admin/overview', requireAuth({ requireAdmin: true }), (_req, res) => {
    const users = store.listUsers();
    const sheets = store.listAllSheetsWithOwners();
    const recentActivity = store.listActivityLogs().slice(0, 12);

    res.json({
      totalUsers: users.length,
      activeUsers: users.filter((u) => u.status === 'active').length,
      inactiveUsers: users.filter((u) => u.status === 'inactive').length,
      onlineUsers: users.filter((u) => u.isOnline).length,
      totalLinkedSheets: sheets.length,
      pendingPasswordResets: users.filter((u) => u.mustChangePassword).length,
      openTicketsCount: store.countOpenTickets(),
      storageBackend: store.getStorageBackend(),
      recentActivity,
      settings: store.getSettings(),
    });
  });

  app.get('/api/admin/users', requireAuth({ requireAdmin: true }), (req, res) => {
    const search = String(req.query.search || '').trim().toLowerCase();
    const statusFilter = String(req.query.status || 'all');
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(50, Math.max(5, Number(req.query.pageSize || 12)));

    let users = store.listUsers();
    if (search) {
      users = users.filter(
        (u) =>
          u.name.toLowerCase().includes(search) ||
          u.email.toLowerCase().includes(search) ||
          (u.lastKnownIp || '').toLowerCase().includes(search)
      );
    }
    if (statusFilter === 'active') users = users.filter((u) => u.status === 'active');
    else if (statusFilter === 'inactive') users = users.filter((u) => u.status === 'inactive');
    else if (statusFilter === 'online') users = users.filter((u) => u.isOnline);
    else if (statusFilter === 'pending_reset') users = users.filter((u) => u.mustChangePassword);

    const total = users.length;
    const start = (page - 1) * pageSize;
    const paged = users.slice(start, start + pageSize);

    res.json({ users: paged, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
  });

  app.post('/api/admin/users', requireAuth({ requireAdmin: true }), (req: AuthedRequest, res) => {
    const { name, email, role, status, temporaryPassword } = req.body || {};
    const cleanName = sanitizeShortText(name, 120);
    const cleanEmail = sanitizeEmail(email);

    if (!cleanName || cleanName.length < 2) {
      res.status(400).json({ error: 'Name must be at least 2 characters.' });
      return;
    }
    if (!isValidEmailFormat(cleanEmail)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }

    const tempPw =
      typeof temporaryPassword === 'string' && temporaryPassword.trim().length > 0
        ? temporaryPassword.trim()
        : generateTemporaryPassword();

    const pwCheck = validatePasswordStrength(tempPw);
    if (!pwCheck.valid) {
      res.status(400).json({ error: pwCheck.errors[0], details: pwCheck.errors });
      return;
    }

    try {
      const created = store.createUser({
        name: cleanName,
        email: cleanEmail,
        role: role === 'admin' ? 'admin' : 'user',
        status: status === 'inactive' ? 'inactive' : 'active',
        password: tempPw,
        mustChangePassword: true, // Mandatory first-login password change
        authProvider: 'managed',
      });

      store.logAudit({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'CREATE_USER',
        targetUserId: created.id,
        targetEmail: created.email,
        summary: `Created ${created.role} account for ${created.email} (temporary password issued; forced change on first login)`,
        ipAddress: req.clientIp || '127.0.0.1',
      });

      // Return tempPw ONCE for admin delivery; it is NEVER stored in plaintext
      res.status(201).json({
        user: store.toSafeUser(created),
        temporaryPassword: tempPw,
      });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Unable to create user.' });
    }
  });

  app.patch('/api/admin/users/:id/status', requireAuth({ requireAdmin: true }), (req: AuthedRequest, res) => {
    const target = store.findUserById(req.params.id);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (target.id === req.authUser!.id) {
      res.status(400).json({ error: 'You cannot deactivate your own administrator account.' });
      return;
    }
    const nextStatus = req.body?.status === 'inactive' ? 'inactive' : 'active';
    store.updateUser(target.id, (u) => {
      u.status = nextStatus;
    });
    if (nextStatus === 'inactive') {
      store.revokeAllUserSessions(target.id);
    }
    store.logAudit({
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: nextStatus === 'active' ? 'ACTIVATE_USER' : 'DEACTIVATE_USER',
      targetUserId: target.id,
      targetEmail: target.email,
      summary: `Set ${target.email} status to ${nextStatus}${nextStatus === 'inactive' ? ' and revoked active sessions' : ''}`,
      ipAddress: req.clientIp || '127.0.0.1',
    });
    res.json({ user: store.toSafeUser(store.findUserById(target.id)!) });
  });

  app.post(
    '/api/admin/users/:id/reset-password',
    requireAuth({ requireAdmin: true }),
    async (req: AuthedRequest, res) => {
      const target = store.findUserById(req.params.id);
      if (!target) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      const tempPw =
        typeof req.body?.temporaryPassword === 'string' && req.body.temporaryPassword.trim().length > 0
          ? req.body.temporaryPassword.trim()
          : generateTemporaryPassword();

      const check = validatePasswordStrength(tempPw);
      if (!check.valid) {
        res.status(400).json({ error: check.errors[0] });
        return;
      }

      const updatedTarget = store.updateUser(target.id, (u) => {
        u.passwordHash = hashPassword(tempPw);
        u.mustChangePassword = true;
        u.passwordChangedAt = null;
      })!;
      const revoked = store.revokeAllUserSessions(target.id);
      const storageBackend = await store.syncUserImmediate(updatedTarget);

      const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
      const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || '';
      const inferredUrl = process.env.APP_URL || (host ? `${proto}://${host}` : '');

      const emailResult = await sendPasswordResetEmail({
        toEmail: target.email,
        userName: target.name,
        temporaryPassword: tempPw,
        adminEmail: req.authUser!.email,
        adminNote: null,
        appUrl: inferredUrl,
      });

      const activityEv = store.logActivity({
        userId: target.id,
        userName: target.name,
        userEmail: target.email,
        eventType: 'SESSION_REVOKED',
        ipAddress: req.clientIp || '127.0.0.1',
        deviceInfo: req.deviceInfo || 'Admin Action',
        details: `Admin reset password and invalidated ${revoked} active session(s)`,
      });
      const auditEv = store.logAudit({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'RESET_PASSWORD',
        targetUserId: target.id,
        targetEmail: target.email,
        summary: `Reset password for ${target.email}, forced next-login change, invalidated ${revoked} session(s), emailSent=${emailResult.sent}`,
        ipAddress: req.clientIp || '127.0.0.1',
      });
      await store.syncLatestAuditsImmediate(activityEv, auditEv);

      res.json({
        user: store.toSafeUser(updatedTarget),
        temporaryPassword: tempPw,
        revokedSessions: revoked,
        dbSynced: true,
        storageBackend,
        email: emailResult,
      });
    }
  );

  app.post('/api/admin/users/:id/force-password-change', requireAuth({ requireAdmin: true }), (req: AuthedRequest, res) => {
    const target = store.findUserById(req.params.id);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    store.updateUser(target.id, (u) => {
      u.mustChangePassword = true;
    });
    const revoked = store.revokeAllUserSessions(target.id);
    store.logAudit({
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'FORCE_PASSWORD_CHANGE',
      targetUserId: target.id,
      targetEmail: target.email,
      summary: `Required mandatory password change for ${target.email} and invalidated ${revoked} session(s)`,
      ipAddress: req.clientIp || '127.0.0.1',
    });
    res.json({ user: store.toSafeUser(store.findUserById(target.id)!), revokedSessions: revoked });
  });

  app.post('/api/admin/users/:id/revoke-sessions', requireAuth({ requireAdmin: true }), (req: AuthedRequest, res) => {
    const target = store.findUserById(req.params.id);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const revoked = store.revokeAllUserSessions(target.id);
    store.logActivity({
      userId: target.id,
      userName: target.name,
      userEmail: target.email,
      eventType: 'SESSION_REVOKED',
      ipAddress: req.clientIp || '127.0.0.1',
      deviceInfo: req.deviceInfo || 'Admin Action',
      details: `All sessions (${revoked}) revoked by administrator`,
    });
    store.logAudit({
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'REVOKE_SESSIONS',
      targetUserId: target.id,
      targetEmail: target.email,
      summary: `Revoked ${revoked} active session(s) for ${target.email}`,
      ipAddress: req.clientIp || '127.0.0.1',
    });
    res.json({ ok: true, revokedSessions: revoked });
  });

  app.delete('/api/admin/users/:id', requireAuth({ requireAdmin: true }), (req: AuthedRequest, res) => {
    const target = store.findUserById(req.params.id);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (target.id === req.authUser!.id) {
      res.status(400).json({ error: 'You cannot delete your own administrator account.' });
      return;
    }
    store.deleteUser(target.id);
    store.logAudit({
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'DELETE_USER',
      targetUserId: target.id,
      targetEmail: target.email,
      summary: `Deleted user ${target.email} and removed associated sessions and linked sheets`,
      ipAddress: req.clientIp || '127.0.0.1',
    });
    res.json({ ok: true });
  });

  app.get('/api/admin/sheets', requireAuth({ requireAdmin: true }), (req, res) => {
    const userId = String(req.query.userId || '').trim();
    let sheets = store.listAllSheetsWithOwners();
    if (userId) sheets = sheets.filter((s) => s.ownerId === userId);
    res.json({ sheets });
  });

  app.post('/api/admin/sheets/:sheetId/revoke', requireAuth({ requireAdmin: true }), (req: AuthedRequest, res) => {
    const sheet = store.getSheetById(req.params.sheetId);
    if (!sheet) {
      res.status(404).json({ error: 'Linked sheet not found.' });
      return;
    }
    const mode = req.body?.remove ? 'remove' : 'revoke';
    if (mode === 'remove') {
      store.deleteSheet(sheet.id);
    } else {
      store.updateSheet(sheet.id, (s) => {
        s.connectionStatus = 'revoked';
      });
    }
    store.logAudit({
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: mode === 'remove' ? 'REMOVE_USER_SHEET' : 'REVOKE_USER_SHEET',
      targetUserId: sheet.ownerId,
      targetEmail: store.findUserById(sheet.ownerId)?.email || null,
      summary: `${mode === 'remove' ? 'Removed' : 'Revoked'} linked sheet "${sheet.alias}" (${sheet.googleSheetId})`,
      ipAddress: req.clientIp || '127.0.0.1',
    });
    res.json({ ok: true });
  });

  app.get('/api/admin/activity', requireAuth({ requireAdmin: true }), (req, res) => {
    const userId = String(req.query.userId || '').trim();
    const search = String(req.query.search || '').trim().toLowerCase();
    const fromDate = String(req.query.fromDate || '').trim() || undefined;
    const toDate = String(req.query.toDate || '').trim() || undefined;
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(10, Number(req.query.pageSize || 20)));

    let logs = store.listActivityLogs(userId || undefined, { fromDate, toDate });
    if (search) {
      logs = logs.filter(
        (l) =>
          l.userEmail.toLowerCase().includes(search) ||
          l.userName.toLowerCase().includes(search) ||
          l.ipAddress.toLowerCase().includes(search) ||
          l.eventType.toLowerCase().includes(search) ||
          l.details.toLowerCase().includes(search)
      );
    }
    const total = logs.length;
    const start = (page - 1) * pageSize;
    res.json({
      logs: logs.slice(start, start + pageSize),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      settings: store.getSettings(),
    });
  });

  app.get('/api/admin/activity/export.csv', requireAuth({ requireAdmin: true }), (req, res) => {
    const userId = String(req.query.userId || '').trim();
    const fromDate = String(req.query.fromDate || '').trim() || undefined;
    const toDate = String(req.query.toDate || '').trim() || undefined;
    const logs = store.listActivityLogs(userId || undefined, { fromDate, toDate });
    const esc = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = [
      'Date',
      'Timestamp',
      'User Name',
      'User Email',
      'Event Type',
      'Last Known IP',
      'Device / Browser',
      'Details',
    ].join(',');
    const rows = logs.map((l) =>
      [
        l.createdAt.slice(0, 10),
        l.createdAt,
        l.userName,
        l.userEmail,
        l.eventType,
        l.ipAddress,
        l.deviceInfo,
        l.details,
      ]
        .map(esc)
        .join(',')
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="sheetdesk-user-audit-report.csv"');
    res.send([header, ...rows].join('\n'));
  });

  app.get('/api/admin/audit-logs', requireAuth({ requireAdmin: true }), (req, res) => {
    const search = String(req.query.search || '').trim().toLowerCase();
    const fromDate = String(req.query.fromDate || '').trim() || undefined;
    const toDate = String(req.query.toDate || '').trim() || undefined;
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(100, Math.max(10, Number(req.query.pageSize || 20)));

    let logs = store.listAuditLogs({ fromDate, toDate });
    if (search) {
      logs = logs.filter(
        (l) =>
          l.actorEmail.toLowerCase().includes(search) ||
          l.action.toLowerCase().includes(search) ||
          (l.targetEmail || '').toLowerCase().includes(search) ||
          l.summary.toLowerCase().includes(search) ||
          l.ipAddress.toLowerCase().includes(search)
      );
    }
    const total = logs.length;
    const start = (page - 1) * pageSize;
    res.json({
      logs: logs.slice(start, start + pageSize),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    });
  });

  app.get('/api/admin/audit-logs/export.csv', requireAuth({ requireAdmin: true }), (req, res) => {
    const fromDate = String(req.query.fromDate || '').trim() || undefined;
    const toDate = String(req.query.toDate || '').trim() || undefined;
    const logs = store.listAuditLogs({ fromDate, toDate });
    const esc = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = [
      'Date',
      'Timestamp',
      'Administrator',
      'Action',
      'Target',
      'Summary',
      'Admin IP',
    ].join(',');
    const rows = logs.map((l) =>
      [
        l.createdAt.slice(0, 10),
        l.createdAt,
        l.actorEmail,
        l.action,
        l.targetEmail || 'Workspace',
        l.summary,
        l.ipAddress,
      ]
        .map(esc)
        .join(',')
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="sheetdesk-admin-audit-report.csv"');
    res.send([header, ...rows].join('\n'));
  });

  app.patch('/api/admin/settings', requireAuth({ requireAdmin: true }), (req: AuthedRequest, res) => {
    const { logRetentionDays, sessionTimeoutHours, privacyNotice } = req.body || {};
    const updated = store.updateSettings({
      logRetentionDays: typeof logRetentionDays === 'number' ? logRetentionDays : undefined,
      sessionTimeoutHours: typeof sessionTimeoutHours === 'number' ? sessionTimeoutHours : undefined,
      privacyNotice: typeof privacyNotice === 'string' ? privacyNotice : undefined,
    });
    store.logAudit({
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'UPDATE_SETTINGS',
      targetUserId: null,
      targetEmail: null,
      summary: `Updated retention to ${updated.logRetentionDays} days and session timeout to ${updated.sessionTimeoutHours}h`,
      ipAddress: req.clientIp || '127.0.0.1',
    });
    res.json({ settings: updated });
  });

  // =========================================================================
  // ADMIN PASSWORD RESET TICKETS
  // =========================================================================

  app.get('/api/admin/tickets', requireAuth({ requireAdmin: true }), (req, res) => {
    const statusParam = String(req.query.status || 'all').trim();
    const validStatus =
      statusParam === 'open' || statusParam === 'resolved' || statusParam === 'dismissed'
        ? statusParam
        : undefined;
    const tickets = store.listPasswordResetTickets(validStatus);
    res.json({
      tickets,
      openCount: store.countOpenTickets(),
    });
  });

  app.post(
    '/api/admin/tickets/:id/resolve',
    requireAuth({ requireAdmin: true }),
    async (req: AuthedRequest, res) => {
      const ticket = store.getPasswordResetTicketById(req.params.id);
      if (!ticket) {
        res.status(404).json({ error: 'Password reset ticket not found.' });
        return;
      }
      if (ticket.status !== 'open') {
        res.status(409).json({ error: 'This ticket has already been processed.' });
        return;
      }

      const targetUser =
        (ticket.userId ? store.findUserById(ticket.userId) : undefined) ||
        store.findUserByEmail(ticket.userEmail);
      if (!targetUser) {
        res.status(404).json({ error: 'No matching user account found for this ticket email.' });
        return;
      }

      const customPw = typeof req.body?.temporaryPassword === 'string' ? req.body.temporaryPassword.trim() : '';
      const adminNote = sanitizeShortText(req.body?.adminNote || '', 300);
      const tempPw = customPw.length > 0 ? customPw : generateTemporaryPassword();

      const pwCheck = validatePasswordStrength(tempPw);
      if (!pwCheck.valid) {
        res.status(400).json({ error: pwCheck.errors[0], details: pwCheck.errors });
        return;
      }

      const updatedUser = store.updateUser(targetUser.id, (u) => {
        u.passwordHash = hashPassword(tempPw);
        u.mustChangePassword = true;
        u.passwordChangedAt = null;
      })!;
      const revokedSessions = store.revokeAllUserSessions(targetUser.id);
      const storageBackend = await store.syncUserImmediate(updatedUser);

      const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
      const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || '';
      const inferredUrl = process.env.APP_URL || (host ? `${proto}://${host}` : '');

      const emailResult = await sendPasswordResetEmail({
        toEmail: targetUser.email,
        userName: targetUser.name,
        temporaryPassword: tempPw,
        adminEmail: req.authUser!.email,
        adminNote: adminNote || null,
        appUrl: inferredUrl,
      });

      const now = new Date().toISOString();
      const updatedTicket = store.updatePasswordResetTicket(ticket.id, (t) => {
        t.status = 'resolved';
        t.resolvedAt = now;
        t.resolvedByEmail = req.authUser!.email;
        t.adminNote = adminNote || null;
        t.emailSent = emailResult.sent;
      })!;
      await store.syncTicketImmediate(updatedTicket);

      const auditEv = store.logAudit({
        actorId: req.authUser!.id,
        actorEmail: req.authUser!.email,
        action: 'ADMIN_TICKET_PASSWORD_RESET',
        targetUserId: targetUser.id,
        targetEmail: targetUser.email,
        summary: `Resolved password reset ticket (${ticket.id}), issued temporary password, revoked ${revokedSessions} session(s), emailSent=${emailResult.sent}`,
        ipAddress: req.clientIp || '127.0.0.1',
      });

      const activityEv = store.logActivity({
        userId: targetUser.id,
        userName: targetUser.name,
        userEmail: targetUser.email,
        eventType: 'PASSWORD_RESET_BY_ADMIN',
        ipAddress: req.clientIp || '127.0.0.1',
        deviceInfo: req.deviceInfo || 'Admin Console',
        details: `Password reset by admin (${req.authUser!.email}); password update required on next sign-in`,
      });
      await store.syncLatestAuditsImmediate(activityEv, auditEv);

      res.json({
        ticket: updatedTicket,
        user: store.toSafeUser(updatedUser),
        temporaryPassword: tempPw,
        revokedSessions,
        dbSynced: true,
        storageBackend,
        email: emailResult,
      });
    }
  );

  app.post('/api/admin/tickets/:id/dismiss', requireAuth({ requireAdmin: true }), (req: AuthedRequest, res) => {
    const ticket = store.getPasswordResetTicketById(req.params.id);
    if (!ticket) {
      res.status(404).json({ error: 'Password reset ticket not found.' });
      return;
    }
    if (ticket.status !== 'open') {
      res.status(409).json({ error: 'This ticket has already been processed.' });
      return;
    }
    const adminNote = sanitizeShortText(req.body?.adminNote || '', 300);
    const updated = store.updatePasswordResetTicket(ticket.id, (t) => {
      t.status = 'dismissed';
      t.resolvedAt = new Date().toISOString();
      t.resolvedByEmail = req.authUser!.email;
      t.adminNote = adminNote || 'Dismissed by administrator.';
    });
    store.logAudit({
      actorId: req.authUser!.id,
      actorEmail: req.authUser!.email,
      action: 'ADMIN_TICKET_DISMISSED',
      targetUserId: ticket.userId,
      targetEmail: ticket.userEmail,
      summary: `Dismissed password reset ticket (${ticket.id})`,
      ipAddress: req.clientIp || '127.0.0.1',
    });
    res.json({ ticket: updated });
  });

  return app;
}

async function startServer() {
  const storageMode = await store.initTiDB();
  console.log(`SheetDesk persistence backend: ${storageMode === 'tidb' ? 'TiDB Cloud' : 'Local Store'}`);
  const app = createApp();
  const httpServer = http.createServer(app);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    // HMR is disabled in this environment; serve a no-WebSocket /@vite/client
    // module so Vite's dev CSS injection (updateStyle/removeStyle) still works
    // without attempting a failing vite-hmr WebSocket connection.
    const NOOP_VITE_CLIENT_JS = `
const sheetsMap = new Map();
export function updateStyle(id, content) {
  if (typeof document === 'undefined') return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  }
  style.textContent = content;
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) {
  return url;
}
const BaseElement = typeof HTMLElement !== 'undefined' ? HTMLElement : class {};
export class ErrorOverlay extends BaseElement {}
`.trim();

    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.send(NOOP_VITE_CLIENT_JS);
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`SheetDesk server running on http://0.0.0.0:${PORT}`);
  });
}

// Only auto-start when invoked directly (keeps createApp importable for tests)
const isDirectRun =
  process.argv[1] &&
  (process.argv[1].endsWith('server.ts') || process.argv[1].endsWith('server.js'));

if (isDirectRun) {
  startServer().catch((err) => {
    console.error('Failed to start SheetDesk server:', err);
    process.exit(1);
  });
}
