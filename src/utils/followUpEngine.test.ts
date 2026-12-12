import assert from 'node:assert/strict';
import test from 'node:test';
import type { LinkedSheet, WorksheetData } from '../types/index.ts';
import {
  classifyFollowUpUrgency,
  extractSheetFollowUps,
  extractWorksheetColumns,
  parseFollowUpDateTime,
  suggestDefaultFollowUpRoutine,
} from './followUpEngine.ts';

function makeWorksheet(cells: Record<string, string>): WorksheetData {
  return {
    id: 'tab_1',
    name: 'Leads',
    rowCount: 30,
    colCount: 10,
    cells,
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

test('parseFollowUpDateTime parses ISO date-time, date-only with default time, and time-only inputs', () => {
  const now = new Date(2026, 11, 12, 9, 0, 0); // Dec 12, 2026 09:00

  const dt1 = parseFollowUpDateTime('2026-12-12 14:30', '10:00', now);
  assert.ok(dt1);
  assert.equal(dt1.getHours(), 14);
  assert.equal(dt1.getMinutes(), 30);

  const dt2 = parseFollowUpDateTime('2026-12-15', '11:15', now);
  assert.ok(dt2);
  assert.equal(dt2.getDate(), 15);
  assert.equal(dt2.getHours(), 11);
  assert.equal(dt2.getMinutes(), 15);

  const dt3 = parseFollowUpDateTime('3:45 PM', '10:00', now);
  assert.ok(dt3);
  assert.equal(dt3.getDate(), 12);
  assert.equal(dt3.getHours(), 15);
  assert.equal(dt3.getMinutes(), 45);
});

test('classifyFollowUpUrgency distinguishes overdue, due_soon, today, upcoming, and completed', () => {
  const now = new Date(2026, 11, 12, 10, 0, 0);
  assert.equal(
    classifyFollowUpUrgency(new Date(2026, 11, 12, 9, 30, 0), 'Pending', 15, now),
    'overdue'
  );
  assert.equal(
    classifyFollowUpUrgency(new Date(2026, 11, 12, 10, 10, 0), '', 15, now),
    'due_soon'
  );
  assert.equal(
    classifyFollowUpUrgency(new Date(2026, 11, 12, 16, 0, 0), 'Open', 15, now),
    'today'
  );
  assert.equal(
    classifyFollowUpUrgency(new Date(2026, 11, 14, 10, 0, 0), 'Open', 15, now),
    'upcoming'
  );
  assert.equal(
    classifyFollowUpUrgency(new Date(2026, 11, 12, 8, 0, 0), 'Done', 15, now),
    'completed'
  );
});

test('extractSheetFollowUps extracts sorted follow-up tasks from sheet columns and suggests defaults', () => {
  const tab = makeWorksheet({
    '0,0': 'Client Name',
    '0,1': 'Phone',
    '0,2': 'Follow Up Time',
    '0,3': 'Status',
    '0,4': 'Notes',
    '1,0': 'Aarav Sharma',
    '1,1': '+91-9876543210',
    '1,2': '2026-12-12 09:30',
    '1,3': 'Pending',
    '1,4': 'Send revised quote',
    '2,0': 'Priya Nair',
    '2,1': '+91-9123456789',
    '2,2': '2026-12-12 10:10',
    '2,3': 'Callback',
    '2,4': 'Confirm onboarding call',
    '3,0': 'Rohan Verma',
    '3,1': '+91-9988776655',
    '3,2': '2026-12-12 08:00',
    '3,3': 'Done',
    '3,4': 'Closed',
  });

  const cols = extractWorksheetColumns(tab);
  assert.equal(cols[0].label, 'A — Client Name');

  const routine = suggestDefaultFollowUpRoutine(tab);
  assert.equal(routine.contactCol, 0);
  assert.equal(routine.phoneCol, 1);
  assert.equal(routine.dateTimeCol, 2);
  assert.equal(routine.statusCol, 3);
  assert.equal(routine.notesCol, 4);

  const sheet: LinkedSheet = {
    id: 'sht_1',
    ownerId: 'usr_1',
    googleSheetId: 'local_1',
    sourceType: 'local_workbook',
    originalTitle: 'Sales Pipeline',
    alias: 'Primary Sales Sheet',
    availableTabs: ['Leads'],
    selectedTab: 'Leads',
    permissionType: 'editable',
    connectionStatus: 'local_workbook',
    isPrimary: true,
    followUpRoutine: routine,
    lastSyncedAt: null,
    remoteRevisionHash: null,
    workbookData: { activeTabId: 'tab_1', tabs: [tab] },
    createdAt: '2026-12-12T00:00:00.000Z',
    updatedAt: '2026-12-12T00:00:00.000Z',
  };

  const now = new Date(2026, 11, 12, 10, 0, 0);
  const items = extractSheetFollowUps(sheet, now);
  assert.equal(items.length, 3);
  assert.equal(items[0].contactName, 'Aarav Sharma');
  assert.equal(items[0].urgency, 'overdue');
  assert.equal(items[1].contactName, 'Priya Nair');
  assert.equal(items[1].urgency, 'due_soon');
  assert.equal(items[2].contactName, 'Rohan Verma');
  assert.equal(items[2].urgency, 'completed');
});
