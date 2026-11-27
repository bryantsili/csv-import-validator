export const fields = {
  email: 'Email',
  street: 'Mailing address',
  zip: 'ZIP code',
  phone: 'Phone number',
  first: 'First name',
  last: 'Last name',
};

export const combinations = [
  { name: 'Email', fields: ['email'] },
  { name: 'Mailing address', fields: ['street', 'zip'] },
  { name: 'Phone and name', fields: ['phone', 'first', 'last'] },
];

const aliases = {
  email: /^(email|e mail)( address)?$/,
  street: /^(street( address| name)?|address( line)? 1|address|mailing address|postal address|physical address|po box)$/,
  zip: /^(zip( code)?|post ?code|postal( code)?)$/,
  phone: /^(phone( number)?|mobile( phone| number)?|cell( phone| number)?|telephone( number)?|tel)$/,
  first: /^(first ?name|given ?name|fname|forename)$/,
  last: /^(last ?name|family ?name|lname|surname)$/,
};

function recognizeHeader(header) {
  const normalized = header.replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    .replace(/^(primary|personal|work|home|contact|billing|shipping|mailing) /, '');
  return Object.keys(aliases).find(key => aliases[key].test(normalized));
}

export function recognizeGroups(headers) {
  const recognized = new Set(headers.map(recognizeHeader));
  return combinations.filter(group => group.fields.every(field => recognized.has(field)));
}

export function getDuplicateColumnIndexes(headers) {
  const firstIndex = new Map();
  const duplicates = new Set();
  headers.forEach((header, index) => {
    const name = header.trim().toLowerCase();
    if (!name) return;
    if (firstIndex.has(name)) {
      duplicates.add(firstIndex.get(name));
      duplicates.add(index);
    } else {
      firstIndex.set(name, index);
    }
  });
  return duplicates;
}

export function getColumnLabels(headers, duplicates = getDuplicateColumnIndexes(headers)) {
  const used = new Set(headers.map(header => header.trim().toLowerCase()));
  return headers.map((header, index) => {
    const name = header.trim();
    if (name && !duplicates.has(index)) return header;
    const placeholder = name ? `${name} — Column ${index + 1}` : `Unnamed column ${index + 1}`;
    let label = placeholder;
    let suffix = 2;
    while (used.has(label.toLowerCase())) {
      label = `${placeholder} (${suffix++})`;
    }
    used.add(label.toLowerCase());
    return label;
  });
}

function headerFeedback(header, field, label) {
  if (!header.trim()) {
    return { type: 'verify', message: 'This column has no header, so we couldn’t tell what it contains. Check the sample values to confirm your selection.' };
  }
  const recognized = recognizeHeader(header);
  if (recognized === field) return null;
  if (recognized) {
    return { type: 'mismatch', message: `“${label}” looks like a ${fields[recognized].toLowerCase()} column. Check the sample values.` };
  }
  return { type: 'verify', message: `Check the sample values to make sure “${label}” contains the expected information.` };
}

export function validateMappings(headers, mappings) {
  const labels = getColumnLabels(headers);
  const used = new Set();
  const feedback = {};
  let invalid = false;
  for (const field of Object.keys(fields)) {
    const index = mappings[field];
    if (index === undefined) continue;
    if (!Number.isInteger(index) || index < 0 || index >= headers.length || used.has(index)) {
      invalid = true;
      continue;
    }
    used.add(index);
    const message = headerFeedback(headers[index], field, labels[index]);
    if (message) feedback[field] = message;
  }
  const status = combinations.map(combination => ({
    ...combination,
    missing: combination.fields.filter(field => mappings[field] === undefined),
  }));
  return { ready: !invalid && status.some(item => !item.missing.length), invalid, status, feedback };
}

export function readCsv(source) {
  const input = source.replace(/^\uFEFF/, '');
  if (!input.trim()) throw new Error('This file is empty. Choose a CSV with column names and at least one row.');
  let headers;
  const rows = [];
  let count = 0;
  let row = [];
  let value = '';
  let state = 'start';
  let rowStarted = false;
  function finishCell() {
    row.push(value);
    value = '';
    state = 'start';
  }
  function finishRow() {
    if (!rowStarted && headers) return;
    finishCell();
    if (!headers) {
      headers = row;
    } else {
      if (row.length !== headers.length) throw new Error(`Data row ${count + 1} has a different number of values than the header. Check the row in your spreadsheet and export the CSV again.`);
      rows.push(row);
      count++;
    }
    row = [];
    rowStarted = false;
  }
  for (let index = 0; index < input.length; index++) {
    const character = input[index];
    if (character === '\0' || character === '\uFFFD') throw new Error('Some text could not be read. Export the file as a UTF-8 CSV and try again.');
    if (state === 'quoted') {
      if (character === '"' && input[index + 1] === '"') {
        value += '"';
        index++;
      } else if (character === '"') {
        state = 'closed';
      } else {
        value += character;
      }
      continue;
    }
    if (character === '\r' || character === '\n') {
      finishRow();
      if (character === '\r' && input[index + 1] === '\n') index++;
      continue;
    }
    rowStarted = true;
    if (character === ',') {
      finishCell();
    } else if (character === '"' && state === 'start') {
      state = 'quoted';
    } else if (character === '"' || state === 'closed') {
      throw new Error('Some quotation marks could not be read. Export the file as a CSV from your spreadsheet and try again.');
    } else {
      state = 'plain';
      value += character;
    }
  }
  if (state === 'quoted') throw new Error('A quoted value is missing its closing quotation mark. Check the file and try again.');
  finishRow();
  if (!count) throw new Error('We found column names but no records in this file, so there are no values to preview. Add at least one record and upload it again.');
  return { headers, rows, count };
}
