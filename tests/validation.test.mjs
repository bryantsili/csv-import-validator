import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { getColumnLabels, getDuplicateColumnIndexes, readCsv, recognizeGroups, validateMappings } from '../dist/validation.mjs';
import { emptyColumns, validateRecords } from '../dist/records.mjs';
import { buildValidationWorkbook, downloadValidationReport } from '../dist/report.mjs';

const require = createRequire(import.meta.url);
globalThis.libphonenumber = require('../dist/vendor/libphonenumber-max.js');
globalThis.XLSX = require('../dist/vendor/xlsx.full.min.js');

const headers = ['email', 'mailing_address', 'zip', 'phone', 'first_name', 'last_name'];
const mappings = { email: 0, street: 1, zip: 2, phone: 3, first: 4, last: 5 };
const check = (field, value) => {
  const row = headers.map(() => '');
  row[mappings[field]] = value;
  return validateRecords(headers, [row], mappings).records[0].checks[field].status;
};

test('validates email and ZIP formatting without altering values', () => {
  for (const value of ['jane@example.org', ' jane.smith+donor@example.org ']) assert.equal(check('email', value), 'valid');
  for (const value of ['janeexample.org', 'jane@', 'a@a..org', 'a@@a.org']) assert.equal(check('email', value), 'invalid');
  for (const value of ['94109', '94109-1234', '02108']) assert.equal(check('zip', value), 'valid');
  for (const value of ['94A09', '2108']) assert.equal(check('zip', value), 'invalid');
});

test('accepts US phone formats and excludes other calling regions', () => {
  for (const value of ['4155551234', '415-555-1234', '(415) 555-1234', '+14155551234']) assert.equal(check('phone', value), 'valid');
  for (const value of ['555-1234', '+14165551234', '+18765551234', '+442083661177', 'call 4155551234']) assert.equal(check('phone', value), 'invalid');
});

test('accepts street and post office box variations and diverse names', () => {
  for (const value of ['123 Main St', '123 Main Street', '123 Main St Apt 4', '123 N 4th St', 'P.O. Box 123', 'PO Box 123', 'Post Office Box 123', 'PO Box A']) {
    assert.equal(check('street', value), 'valid', value);
  }
  for (const value of ['Main Street', 'PO Box', '123', '123 456']) assert.equal(check('street', value), 'invalid');
  for (const value of ["Anne-Marie", "O’Neil", 'María José', '李']) assert.equal(check('first', value), 'valid');
  assert.equal(check('first', ' \t '), 'missing');
});

test('classifies each record once, reports every blocking issue, and separates optional issues', () => {
  const rows = [
    ['one@example.org', '', '', '', '', ''],
    ['bad-email', 'PO Box A', '02108', '', '', ''],
    ['', 'Main Street', 'bad ZIP', '4155551234', 'María', 'José'],
    ['no-at', 'Main Street', '94A09', '41555', '', ''],
    ['five@example.org', '', '', 'bad phone', '', ''],
    ['bad@', '', '', '', '', ''],
  ];
  const result = validateRecords(headers, rows, mappings);
  assert.deepEqual([result.total, result.eligible, result.rejected, result.optional], [6, 4, 2, 3]);
  assert.deepEqual(result.records.map(record => record.eligible), [true, true, true, false, true, false]);
  assert.equal(result.records[0].issues.length, 0);
  assert.deepEqual(result.records[1].issues.map(issue => issue.field), ['email']);
  assert.deepEqual(result.records[3].issues.map(issue => issue.field), Object.keys(mappings));
  assert.deepEqual(result.categories.map(category => category.count), [2, 2, 2, 2, 2, 2]);
  assert.deepEqual(result.records.map(record => record.position), [1, 2, 3, 4, 5, 6]);
  assert.equal(result.records[3].values, rows[3]);
});

test('only complete groups produce blocking issues, while malformed mapped extras can be optional', () => {
  const rows = [['', '', '', '', '', ''], ['ok@example.org', '', '', 'bad', '', ''], ['', '', '', 'bad', '', '']];
  const result = validateRecords(headers, rows, { email: 0, phone: 3 });
  assert.deepEqual(result.categories, [{ label: 'Email', count: 2 }]);
  assert.deepEqual(result.records[0].issues.map(issue => issue.field), ['email']);
  assert.deepEqual(result.records[1].issues.map(issue => issue.field), ['phone']);
  assert.equal(result.records[2].checks.phone.status, 'invalid');
  assert.deepEqual(result.records[2].issues.map(issue => issue.field), ['email']);
  assert.equal(validateRecords(headers, rows, { phone: 3 }), null);
  assert.equal(validateRecords(headers, rows, { email: 0, phone: 0 }), null);
});

test('sorts the blocking summary by affected record count and supports zero eligible', () => {
  const rows = [['', '12 Main St', 'bad', '', '', ''], ['bad', '', '02108', '', '', ''], ['bad', '', 'bad', '', '', '']];
  const result = validateRecords(headers, rows, { email: 0, street: 1, zip: 2 });
  assert.equal(result.eligible, 0);
  assert.equal(result.rejected, rows.length);
  assert.deepEqual(result.categories, [{ label: 'Email', count: 3 }, { label: 'Mailing address', count: 2 }, { label: 'ZIP code', count: 2 }]);
});

test('preserves V1 CSV and mapping behavior while retaining every record for review', () => {
  const parsed = readCsv('email,,"zip"\r\n' + Array.from({length: 6}, () => 'invalid,"donor, value",02108').join('\r\n'));
  assert.equal(parsed.rows.length, 6);
  assert.equal(parsed.count, 6);
  assert.deepEqual(parsed.rows[0], ['invalid', 'donor, value', '02108']);
  assert.deepEqual(getColumnLabels(parsed.headers), ['email', 'Unnamed column 2', 'zip']);
  assert.equal(recognizeGroups(parsed.headers).length, 1);
  const mapping = validateMappings(parsed.headers, { email: 1 });
  assert.equal(mapping.ready, true);
  assert.equal(mapping.feedback.email.type, 'verify');
  assert.equal(validateMappings(headers, { email: 3 }).feedback.email.type, 'mismatch');
  assert.equal(validateRecords(parsed.headers, parsed.rows, { email: 0 }).rejected, 6);
  assert.deepEqual(emptyColumns(['a','b'], [[' ', ''], ['', 'last-row value']]), [true,false]);
  for (const file of ['', 'a\n', 'a,b\n1', 'a\n"broken']) assert.throws(() => readCsv(file));
});

test('round-trips exactly two worksheets with original positional text, safe formulas, and all issues', () => {
  // Positional export must preserve duplicated and blank source headings.
  const sourceHeaders = ['Email', 'ZIP', 'Donor ID', '', 'DONOR ID', 'Original CSV Row', 'Validation issues', 'Mailing address', 'Phone'];
  const values = [
    ['bad', '02108', '0007', '=1+1', 'same heading', 'original', 'original issue', 'Main Street', ''],
    ['good@example.org', '02108', '0008', '+14155551234', 'original', '', '', 'PO Box 123', 'invalid'],
    ['ok@example.org', '02108', '0009', '@literal', '', '', '', '', ''],
  ];
  const result = validateRecords(sourceHeaders, values, { email: 0, zip: 1, street: 7, phone: 8 });
  const workbook = buildValidationWorkbook(sourceHeaders, result);
  const bytes = XLSX.write(workbook, {type:'buffer', bookType:'xlsx', compression:true});
  const read = XLSX.read(bytes, {type:'buffer'});
  assert.deepEqual(read.SheetNames, ['Needs Correction', 'Eligible With Issues']);
  const required = read.Sheets['Needs Correction'];
  const optional = read.Sheets['Eligible With Issues'];
  const rows = sheet => XLSX.utils.sheet_to_json(sheet, {header:1, defval:''});
  assert.equal(rows(required)[0][0], 'These records need a valid matching group before they can proceed.');
  assert.deepEqual(rows(required)[1], [...sourceHeaders, 'Original CSV Row (2)', 'Validation issues (2)']);
  assert.deepEqual(rows(required)[2].slice(0, 10), [...values[0], 2]);
  assert.match(rows(required)[2][10], /missing @.*street number/i);
  assert.deepEqual(rows(optional)[2].slice(0, 10), [...values[1], 3]);
  assert.match(rows(optional)[0][0], /optional improvements/);
  assert.deepEqual(rows(optional)[1], rows(required)[1]);
  assert.match(optional.K2.c[0].t, /remain eligible because at least one supported matching combination is valid/);
  for (const worksheet of [required, optional]) {
    assert.equal(worksheet.J2.c[0].t, 'Row number in the original uploaded CSV. Row 1 contains the column headers.');
  }
  assert.equal(rows(required).length, 3);
  assert.equal(rows(optional).length, 3);
  for (const [sheet, cell] of [[required,'D3'], [optional,'D3']]) {
    assert.equal(sheet[cell].t,'s');
    assert.equal(sheet[cell].f,undefined);
  }
  assert.equal(required.B3.v,'02108');
  assert.equal(required.C3.v,'0007');
});

test('maps duplicate CSV headers independently and round-trips their original values and positions', () => {
  const csv = [
    'id,email_address,email_address,,mailing_address,zip',
    '001,first@example.org,bad-second,left,,',
    '002,bad-first,second@example.org,right,,',
    '003,third@example.org,bad-extra,other,123 Main St,02108',
  ].join('\n');
  const { headers, rows } = readCsv(csv);
  assert.deepEqual(headers, ['id', 'email_address', 'email_address', '', 'mailing_address', 'zip']);
  assert.deepEqual([...getDuplicateColumnIndexes(headers)], [1, 2]);
  assert.deepEqual(getColumnLabels(headers), ['id', 'email_address — Column 2', 'email_address — Column 3', 'Unnamed column 4', 'mailing_address', 'zip']);
  assert.deepEqual(rows.map(row => [row[1], row[2], row[3]]), [
    ['first@example.org', 'bad-second', 'left'],
    ['bad-first', 'second@example.org', 'right'],
    ['third@example.org', 'bad-extra', 'other'],
  ]);
  assert.equal(validateMappings(headers, { email: 1, phone: 2 }).ready, true);
  assert.match(validateMappings(headers, { email: 1, phone: 2 }).feedback.phone.message, /email_address — Column 3/);
  assert.equal(validateMappings(headers, { email: 1, phone: 1 }).ready, false);

  for (const [email, outcomes, rejectedIndex] of [[1, [true, false, true], 1], [2, [false, true, true], 0]]) {
    const result = validateRecords(headers, rows, { email, street: 4, zip: 5 });
    assert.deepEqual(result.records.map(record => record.eligible), outcomes);
    const emailIssue = result.records[rejectedIndex].issues.find(issue => issue.field === 'email');
    assert.equal(emailIssue.columnIndex, email);
    const workbook = buildValidationWorkbook(headers, result);
    const exported = XLSX.read(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
    const required = exported.Sheets['Needs Correction'];
    assert.deepEqual(XLSX.utils.sheet_to_json(required, { header: 1 })[1].slice(0, 6), headers);
    assert.deepEqual(XLSX.utils.sheet_to_json(required, { header: 1 })[2].slice(0, 6), rows[rejectedIndex]);
    assert.match(required.B2.c[0].t, /Original CSV column 2/);
    assert.match(required.C2.c[0].t, /Original CSV column 3/);
    assert.ok(required.H3.v.includes(`Source: email_address — Column ${email + 1}`));
    if (email === 2) {
      const optional = exported.Sheets['Eligible With Issues'];
      assert.deepEqual(XLSX.utils.sheet_to_json(optional, { header: 1 })[2].slice(0, 6), rows[2]);
      assert.match(optional.H3.v, /Source: email_address — Column 3/);
    }
  }
});

test('keeps generated duplicate labels unambiguous and leaves malformed CSV checks in place', () => {
  const { headers } = readCsv('Email, email ,Email — Column 1,,\na,b,c,d,e');
  assert.deepEqual(getColumnLabels(headers), ['Email — Column 1 (2)', 'email — Column 2', 'Email — Column 1', 'Unnamed column 4', 'Unnamed column 5']);
  assert.deepEqual(getColumnLabels(['Email', ' ZIP ']), ['Email', ' ZIP ']);
  for (const file of ['email,email\na', 'email,email\n"bad,b', 'email,email\na,b,c']) {
    assert.throws(() => readCsv(file));
  }
});

test('reports only populated worksheets and retains logical CSV row numbers after filtering', () => {
  const csv = [
    'email,phone,notes',
    'one@example.org,,"first physical line\nsecond physical line"',
    ...Array.from({ length: 12 }, () => 'other@example.org,,clean'),
    'bad,,needs correction',
    'clean@example.org,,clean',
    'eligible@example.org,invalid,eligible with issues',
  ].join('\n');
  const { headers, rows } = readCsv(csv);
  for (const [sourceRows, mappings, expected] of [
    [rows, { email: 0 }, { 'Needs Correction': [15] }],
    [rows.map((row, index) => index === 13 ? ['fixed@example.org', ...row.slice(1)] : row),
      { email: 0, phone: 1 }, { 'Eligible With Issues': [17] }],
    [rows, { email: 0, phone: 1 }, { 'Needs Correction': [15], 'Eligible With Issues': [17] }],
    [rows.slice(0, 13), { email: 0, phone: 1 }, {}],
  ]) {
    const result = validateRecords(headers, sourceRows, mappings);
    const workbook = buildValidationWorkbook(headers, result);
    assert.deepEqual(workbook.SheetNames, Object.keys(expected));
    if (workbook.SheetNames.length) {
      const bytes = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
      const exported = XLSX.read(bytes, { type: 'buffer' });
      for (const [name, positions] of Object.entries(expected)) {
        const sheet = exported.Sheets[name];
        assert.equal(sheet.D2.v, 'Original CSV Row');
        assert.equal(sheet.E2.v, 'Validation issues');
        const guidance = 'Where to make corrections\n\nWhen possible, update these records in your CRM or original data source so future exports contain the corrected information. You can also share this report with the person responsible for maintaining your donor data.';
        assert.ok(sheet.E2.c[0].t.endsWith(guidance));
        if (name === 'Eligible With Issues') {
          assert.match(sheet.E2.c[0].t, /^These records remain eligible/);
        }
        const entries = XLSX.utils.sheet_to_json(sheet, { header: 1 }).slice(2);
        assert.deepEqual(entries.map(entry => entry[3]), positions);
        for (const entry of entries) assert.deepEqual(entry.slice(0, 3), sourceRows[entry[3] - 2]);
      }
    } else {
      const writeFile = XLSX.writeFile;
      XLSX.writeFile = () => assert.fail('No report should be downloaded when no records have issues');
      try {
        downloadValidationReport(headers, result, 'clean.csv');
      } finally {
        XLSX.writeFile = writeFile;
      }
    }
  }
});

test('names each download after the source CSV and preserves compatible characters', () => {
  const headers = ['email'];
  const result = validateRecords(headers, [['bad-email']], { email: 0 });
  const filenames = [];
  const writeFile = XLSX.writeFile;
  XLSX.writeFile = (workbook, filename) => {
    assert.deepEqual(workbook.SheetNames, ['Needs Correction']);
    filenames.push(filename);
  };
  try {
    downloadValidationReport(headers, result, 'annual_giving_donations.csv');
    downloadValidationReport(headers, result, 'Révisé 2026.v2: giving? & grants.CSV');
  } finally {
    XLSX.writeFile = writeFile;
  }
  assert.deepEqual(filenames, [
    'annual_giving_donations_validation_report.xlsx',
    'Révisé 2026.v2_ giving_ & grants_validation_report.xlsx',
  ]);
});
