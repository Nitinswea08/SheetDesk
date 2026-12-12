import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

// Point the store at an isolated temporary file BEFORE importing server.ts
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheetdesk-api-test-'));
const tmpStoreFile = path.join(tmpDir, 'store.json');
process.env.SHEETDESK_DATA_FILE = tmpStoreFile;

const { createApp } = await import('../server.ts');

async function startTestServer() {
  const app = createApp();
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return { server, baseUrl };
}

async function apiJson(
  baseUrl: string,
  route: string,
  options: { method?: string; token?: string; body?: unknown } = {}
) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) headers['Authorization'] = `Bearer ${options.token}`;
  const res = await fetch(`${baseUrl}${route}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, json };
}

test('SheetDesk full-stack auth, RBAC, mandatory password rotation, unlimited sheets (>5), and no plaintext passwords', async () => {
  const { server, baseUrl } = await startTestServer();
  try {
    // 1. Fresh workspace requires admin setup
    const bootStatus = await apiJson(baseUrl, '/api/auth/bootstrap-status');
    assert.equal(bootStatus.status, 200);
    assert.equal(bootStatus.json.needsAdminSetup, true);

    // 2. Bootstrap Admin account
    const adminPass = 'AdminSecure!2026';
    const bootRes = await apiJson(baseUrl, '/api/auth/bootstrap-admin', {
      method: 'POST',
      body: { name: 'Workspace Admin', email: 'admin@sheetdesk.test', password: adminPass },
    });
    assert.equal(bootRes.status, 201);
    const adminToken = String(bootRes.json.token);
    assert.ok(adminToken.length > 20);

    // 3. Admin creates a managed standard user with auto-generated temp password
    const createUserRes = await apiJson(baseUrl, '/api/admin/users', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Maya Lin',
        email: 'maya@sheetdesk.test',
        role: 'user',
        status: 'active',
      },
    });
    assert.equal(createUserRes.status, 201);
    const tempPassword = String(createUserRes.json.temporaryPassword);
    assert.ok(tempPassword.length >= 10);
    const createdUser = createUserRes.json.user as { id: string; mustChangePassword: boolean };
    assert.equal(createdUser.mustChangePassword, true);

    // 4. Verify plaintext passwords NEVER appear in persisted store file
    const rawStoreJson = fs.readFileSync(tmpStoreFile, 'utf8');
    assert.equal(rawStoreJson.includes(adminPass), false);
    assert.equal(rawStoreJson.includes(tempPassword), false);

    // 5. Standard user signs in with temporary password
    const userLogin = await apiJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'maya@sheetdesk.test', password: tempPassword },
    });
    assert.equal(userLogin.status, 200);
    const userToken = String(userLogin.json.token);
    assert.equal((userLogin.json.user as { mustChangePassword: boolean }).mustChangePassword, true);

    // 6. Standard user is BLOCKED from accessing sheets until initial password is changed
    const blockedSheets = await apiJson(baseUrl, '/api/sheets', { token: userToken });
    assert.equal(blockedSheets.status, 403);
    assert.equal(blockedSheets.json.code, 'PASSWORD_CHANGE_REQUIRED');

    // 7. Standard user changes password via mandatory initial flow
    const newPersonalPass = 'MayaPersonal!2026';
    const changePassRes = await apiJson(baseUrl, '/api/auth/change-initial-password', {
      method: 'POST',
      token: userToken,
      body: {
        currentPassword: tempPassword,
        newPassword: newPersonalPass,
        confirmPassword: newPersonalPass,
      },
    });
    assert.equal(changePassRes.status, 200);
    assert.equal(changePassRes.json.dbSynced, true);
    assert.equal(
      (changePassRes.json.user as { mustChangePassword: boolean }).mustChangePassword,
      false
    );

    // 8. Standard user CANNOT call change-initial-password a second time (admin-only reset afterward)
    const secondChange = await apiJson(baseUrl, '/api/auth/change-initial-password', {
      method: 'POST',
      token: userToken,
      body: {
        currentPassword: newPersonalPass,
        newPassword: 'AnotherPassword!2026',
        confirmPassword: 'AnotherPassword!2026',
      },
    });
    assert.equal(secondChange.status, 403);

    // 9. Standard user is BLOCKED from Admin endpoints (RBAC enforcement)
    const blockedAdmin = await apiJson(baseUrl, '/api/admin/users', { token: userToken });
    assert.equal(blockedAdmin.status, 403);
    assert.equal(blockedAdmin.json.code, 'ADMIN_REQUIRED');

    // 10. Standard user creates 6 sheets (>5 limit verified!) and renames an alias
    let firstSheetId = '';
    for (let i = 1; i <= 6; i++) {
      const sheetRes = await apiJson(baseUrl, '/api/sheets', {
        method: 'POST',
        token: userToken,
        body: {
          sourceType: 'local_workbook',
          alias: `Operations Tracker ${i}`,
          originalTitle: `Original Sheet ${i}`,
          selectedTab: 'Sheet1',
        },
      });
      assert.equal(sheetRes.status, 201);
      if (i === 1) firstSheetId = String((sheetRes.json.sheet as { id: string }).id);
    }

    const listRes = await apiJson(baseUrl, '/api/sheets', { token: userToken });
    assert.equal(listRes.status, 200);
    assert.equal((listRes.json.sheets as unknown[]).length, 6);

    // Rename alias without mutating originalTitle
    const renameRes = await apiJson(baseUrl, `/api/sheets/${firstSheetId}`, {
      method: 'PATCH',
      token: userToken,
      body: { alias: 'Q4 Finance Alias' },
    });
    assert.equal(renameRes.status, 200);
    const renamed = renameRes.json.sheet as { alias: string; originalTitle: string; isPrimary: boolean };
    assert.equal(renamed.alias, 'Q4 Finance Alias');
    assert.equal(renamed.originalTitle, 'Original Sheet 1');
    assert.equal(renamed.isPrimary, true);

    // 10b. Set another sheet as Primary and configure Follow-Up Routine + add/mark_done row
    const secondSheetId = String(
      ((listRes.json.sheets as Array<{ id: string }>)[1]).id
    );
    const setPrimaryRes = await apiJson(baseUrl, `/api/sheets/${secondSheetId}/primary`, {
      method: 'POST',
      token: userToken,
    });
    assert.equal(setPrimaryRes.status, 200);
    assert.equal((setPrimaryRes.json.sheet as { isPrimary: boolean }).isPrimary, true);

    const routineSaveRes = await apiJson(baseUrl, `/api/sheets/${secondSheetId}`, {
      method: 'PATCH',
      token: userToken,
      body: {
        followUpRoutine: {
          enabled: true,
          tabName: 'Sheet1',
          contactCol: 0,
          dateTimeCol: 1,
          statusCol: 2,
          phoneCol: 3,
          notesCol: 4,
          defaultTime: '10:30',
          leadMinutes: 15,
          notificationsEnabled: true,
        },
      },
    });
    assert.equal(routineSaveRes.status, 200);

    const todayStr = new Date().toISOString().slice(0, 10);
    const addRowRes = await apiJson(baseUrl, `/api/followups/${secondSheetId}/row-action`, {
      method: 'POST',
      token: userToken,
      body: {
        action: 'add_row',
        contactName: 'Rohan Sharma',
        newDateTime: `${todayStr} 10:30`,
        phone: '+91-9876543210',
        notes: 'Confirm proposal pricing',
      },
    });
    assert.equal(addRowRes.status, 200);

    const followUpsRes = await apiJson(baseUrl, '/api/followups', { token: userToken });
    assert.equal(followUpsRes.status, 200);
    const items = followUpsRes.json.followUps as Array<{
      contactName: string;
      rowIndex: number;
      status: string;
    }>;
    assert.ok(items.some((i) => i.contactName === 'Rohan Sharma'));
    const rohan = items.find((i) => i.contactName === 'Rohan Sharma')!;

    const markDoneRes = await apiJson(baseUrl, `/api/followups/${secondSheetId}/row-action`, {
      method: 'POST',
      token: userToken,
      body: { action: 'mark_done', rowIndex: rohan.rowIndex },
    });
    assert.equal(markDoneRes.status, 200);

    // 10c. User fetches personal date-wise audit log (protects IP addresses)
    const myLogsRes = await apiJson(
      baseUrl,
      `/api/auth/my-activity?fromDate=${todayStr}&toDate=${todayStr}`,
      { token: userToken }
    );
    assert.equal(myLogsRes.status, 200);
    const myItems = myLogsRes.json.logs as Array<Record<string, unknown>>;
    assert.ok(myItems.length >= 2);
    assert.equal(myItems[0].ipAddress, 'Protected');

    // 10d. Admin fetches separate Date-Wise User Audit Logs & Date-Wise Admin Audit Logs + CSV exports
    const adminUserLogs = await apiJson(
      baseUrl,
      `/api/admin/activity?fromDate=${todayStr}&toDate=${todayStr}`,
      { token: adminToken }
    );
    assert.equal(adminUserLogs.status, 200);
    assert.ok((adminUserLogs.json.logs as unknown[]).length >= 2);

    const adminAuditLogs = await apiJson(
      baseUrl,
      `/api/admin/audit-logs?fromDate=${todayStr}&toDate=${todayStr}`,
      { token: adminToken }
    );
    assert.equal(adminAuditLogs.status, 200);
    assert.ok((adminAuditLogs.json.logs as unknown[]).length >= 1);

    const userCsvRes = await fetch(
      `${baseUrl}/api/admin/activity/export.csv?fromDate=${todayStr}&toDate=${todayStr}`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(userCsvRes.status, 200);
    const userCsvText = await userCsvRes.text();
    assert.ok(userCsvText.includes('Date,Timestamp,User Name'));

    const adminCsvRes = await fetch(
      `${baseUrl}/api/admin/audit-logs/export.csv?fromDate=${todayStr}&toDate=${todayStr}`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(adminCsvRes.status, 200);
    const adminCsvText = await adminCsvRes.text();
    assert.ok(adminCsvText.includes('Date,Timestamp,Administrator'));

    // 11. Admin revokes all sessions for Maya -> Maya's token immediately becomes invalid (401)
    const revokeRes = await apiJson(
      baseUrl,
      `/api/admin/users/${createdUser.id}/revoke-sessions`,
      { method: 'POST', token: adminToken }
    );
    assert.equal(revokeRes.status, 200);

    const afterRevoke = await apiJson(baseUrl, '/api/sheets', { token: userToken });
    assert.equal(afterRevoke.status, 401);

    // 12. Forgot Password -> Admin Tickets -> Admin Reset & Email -> User logs in & sets new password
    const forgotRes = await apiJson(baseUrl, '/api/auth/forgot-password-request', {
      method: 'POST',
      body: { email: 'maya@sheetdesk.test', message: 'Forgot my login password please help' },
    });
    assert.equal(forgotRes.status, 200);
    assert.equal(forgotRes.json.ok, true);
    assert.equal(forgotRes.json.dbSynced, true);

    const overviewWithTicket = await apiJson(baseUrl, '/api/admin/overview', { token: adminToken });
    assert.equal(overviewWithTicket.status, 200);
    assert.equal(overviewWithTicket.json.openTicketsCount, 1);

    const ticketsRes = await apiJson(baseUrl, '/api/admin/tickets?status=open', {
      token: adminToken,
    });
    assert.equal(ticketsRes.status, 200);
    assert.equal(ticketsRes.json.openCount, 1);
    const openTicket = (ticketsRes.json.tickets as Array<{ id: string; userEmail: string; status: string }>)[0];
    assert.equal(openTicket.userEmail, 'maya@sheetdesk.test');
    assert.equal(openTicket.status, 'open');

    const resolveRes = await apiJson(baseUrl, `/api/admin/tickets/${openTicket.id}/resolve`, {
      method: 'POST',
      token: adminToken,
      body: { adminNote: 'Reset completed by admin' },
    });
    assert.equal(resolveRes.status, 200);
    assert.equal(resolveRes.json.dbSynced, true);
    const adminIssuedTempPw = String(resolveRes.json.temporaryPassword);
    assert.ok(adminIssuedTempPw.length >= 10);
    assert.equal((resolveRes.json.ticket as { status: string }).status, 'resolved');
    assert.equal((resolveRes.json.user as { mustChangePassword: boolean }).mustChangePassword, true);
    const ticketEmail = resolveRes.json.email as {
      mailtoUrl: string;
      bodyHtml: string;
      subject: string;
    };
    assert.ok(ticketEmail.mailtoUrl.startsWith('mailto:maya%40sheetdesk.test'));
    assert.ok(ticketEmail.bodyHtml.includes('<!DOCTYPE html>'));
    assert.ok(ticketEmail.bodyHtml.includes(adminIssuedTempPw));
    assert.ok(!/FREE|URGENT|!!!/.test(ticketEmail.subject));

    // Maya logs in with admin-changed temporary password -> mustChangePassword popup required
    const reloginRes = await apiJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'maya@sheetdesk.test', password: adminIssuedTempPw },
    });
    assert.equal(reloginRes.status, 200);
    assert.equal((reloginRes.json.user as { mustChangePassword: boolean }).mustChangePassword, true);
    const reloginToken = String(reloginRes.json.token);

    // Maya sets her own personal password via the Set Password popup endpoint
    const finalPersonalPw = 'MayaBrandNew!2027';
    const finalChangeRes = await apiJson(baseUrl, '/api/auth/change-initial-password', {
      method: 'POST',
      token: reloginToken,
      body: {
        currentPassword: adminIssuedTempPw,
        newPassword: finalPersonalPw,
        confirmPassword: finalPersonalPw,
      },
    });
    assert.equal(finalChangeRes.status, 200);
    assert.equal(
      (finalChangeRes.json.user as { mustChangePassword: boolean }).mustChangePassword,
      false
    );

    // Maya can now sign in cleanly with her personal password
    const cleanLogin = await apiJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'maya@sheetdesk.test', password: finalPersonalPw },
    });
    assert.equal(cleanLogin.status, 200);
    assert.equal((cleanLogin.json.user as { mustChangePassword: boolean }).mustChangePassword, false);

    // Direct admin reset-password also persists immediately and returns branded HTML email
    const directResetRes = await apiJson(
      baseUrl,
      `/api/admin/users/${createdUser.id}/reset-password`,
      { method: 'POST', token: adminToken }
    );
    assert.equal(directResetRes.status, 200);
    assert.equal(directResetRes.json.dbSynced, true);
    const directEmail = directResetRes.json.email as { mailtoUrl: string; bodyHtml: string };
    assert.ok(directEmail.mailtoUrl.startsWith('mailto:maya%40sheetdesk.test'));
    assert.ok(directEmail.bodyHtml.includes('<!DOCTYPE html>'));

    // Log Maya back in after reset & set new password to test Sheet Edit History + RBAC
    const tempPw = String(directResetRes.json.temporaryPassword || '');
    const mayaLogin2 = await apiJson(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'maya@sheetdesk.test', password: tempPw },
    });
    assert.equal(mayaLogin2.status, 200);
    const mayaToken = String(mayaLogin2.json.token);

    const mayaFinishPw = await apiJson(baseUrl, '/api/auth/change-initial-password', {
      method: 'POST',
      token: mayaToken,
      body: {
        currentPassword: tempPw,
        newPassword: 'MayaFinal#2026!',
        confirmPassword: 'MayaFinal#2026!',
      },
    });
    assert.equal(mayaFinishPw.status, 200);

    // Create a local workbook for Maya and edit cells
    const createLocalSheetRes = await apiJson(baseUrl, '/api/sheets', {
      method: 'POST',
      token: mayaToken,
      body: { sourceType: 'local_workbook', alias: 'Maya Leads' },
    });
    assert.equal(createLocalSheetRes.status, 201);
    const localSheet = createLocalSheetRes.json.sheet as { id: string };

    const getLocalRes = await apiJson(baseUrl, `/api/sheets/${localSheet.id}`, {
      token: mayaToken,
    });
    assert.equal(getLocalRes.status, 200);
    const loadedWb = (getLocalRes.json.sheet as { workbookData: { activeTabId: string; tabs: Array<{ id: string; name: string; cells: Record<string, string> }> } }).workbookData;
    const editedWb = JSON.parse(JSON.stringify(loadedWb)) as typeof loadedWb;
    editedWb.tabs[0].cells['0,0'] = 'Client Name';
    editedWb.tabs[0].cells['1,0'] = 'Nitin';
    editedWb.tabs[0].cells['1,1'] = '2500';

    const patchLocalRes = await apiJson(baseUrl, `/api/sheets/${localSheet.id}`, {
      method: 'PATCH',
      token: mayaToken,
      body: { workbookData: editedWb },
    });
    assert.equal(patchLocalRes.status, 200);
    const patchHistory = patchLocalRes.json.history as Array<{
      summary: string;
      syncStatus: string;
      changedCells: Array<{ cellRef: string; newValue: string }>;
    }>;
    assert.equal(patchHistory.length, 1);
    assert.equal(patchHistory[0].syncStatus, 'local_saved');
    assert.equal(patchHistory[0].changedCells.length, 3);
    assert.equal(patchHistory[0].changedCells[0].cellRef, 'A1');

    // History endpoint allows owner and blocks non-owner (admin cannot read Maya's sheet history)
    const ownerHistoryRes = await apiJson(baseUrl, `/api/sheets/${localSheet.id}/history`, {
      token: mayaToken,
    });
    assert.equal(ownerHistoryRes.status, 200);
    assert.equal((ownerHistoryRes.json.history as unknown[]).length, 1);

    const otherHistoryRes = await apiJson(baseUrl, `/api/sheets/${localSheet.id}/history`, {
      token: adminToken,
    });
    assert.equal(otherHistoryRes.status, 403);

    // Create a deferred Google Sheet for Maya and edit without X-Google-Access-Token:
    // verifies googleAuthExpired + syncStatus='auth_required' in history
    const createGoogleSheetRes = await apiJson(baseUrl, '/api/sheets', {
      method: 'POST',
      token: mayaToken,
      body: {
        sourceType: 'google_sheet',
        url: 'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit',
        alias: 'Linked Client Tracker',
        permissionType: 'editable',
        allowDeferredAuth: true,
      },
    });
    assert.equal(createGoogleSheetRes.status, 201);
    const googleSheet = createGoogleSheetRes.json.sheet as { id: string };

    const getGoogleRes = await apiJson(baseUrl, `/api/sheets/${googleSheet.id}`, {
      token: mayaToken,
    });
    assert.equal(getGoogleRes.status, 200);
    const gWb = (getGoogleRes.json.sheet as { workbookData: typeof loadedWb }).workbookData;
    const editedGWb = JSON.parse(JSON.stringify(gWb)) as typeof loadedWb;
    editedGWb.tabs[0].cells['1,1'] = 'Synced Amount';

    const patchGoogleNoToken = await apiJson(baseUrl, `/api/sheets/${googleSheet.id}`, {
      method: 'PATCH',
      token: mayaToken,
      body: { workbookData: editedGWb },
    });
    assert.equal(patchGoogleNoToken.status, 200);
    assert.equal(patchGoogleNoToken.json.googleSynced, false);
    assert.equal(patchGoogleNoToken.json.googleAuthExpired, true);
    assert.ok(String(patchGoogleNoToken.json.googleSyncError || '').includes('Connect Google'));
    const gHistory = patchGoogleNoToken.json.history as Array<{ syncStatus: string }>;
    assert.equal(gHistory.length, 1);
    assert.equal(gHistory[0].syncStatus, 'auth_required');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});


