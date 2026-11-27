import { fields, validateMappings } from './validation.mjs';

const emailLocal = /^[a-z\d!#$%&'*+\-/=?^_`{|}~]+(?:\.[a-z\d!#$%&'*+\-/=?^_`{|}~]+)*$/i;
const emailDomain = /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i;
const postOfficeBox = /^(?:p\s*\.?\s*o\s*\.?|post\s+office)\s*box\b\.?\s*#?\s*/i;
const numberedStreet = /^\d+[a-z]?(?:-\d+[a-z]?)?(?:\s+\d+\/\d+)?\s+\S/i;

function emailIssue(value) {
  if (!value.includes('@')) return 'Email address is missing @.';
  const [local, domain, extra] = value.split('@');
  if (extra !== undefined || local.length > 64 || value.length > 254
    || !emailLocal.test(local) || !emailDomain.test(domain)) {
    return 'Enter a complete email address, such as jane@example.org.';
  }
}

function addressIssue(value) {
  const box = value.match(postOfficeBox);
  if (box) {
    if (!/^[a-z\d]+(?:[- ]+[a-z\d]+)*$/i.test(value.slice(box[0].length))) {
      return 'Add a box number or letter, such as PO Box 123.';
    }
    return;
  }
  if (!numberedStreet.test(value) || !/\p{L}/u.test(value.replace(/^\d+[a-z]?/i, ''))) {
    return 'Enter a street number and street name, or a P.O. box.';
  }
}

function phoneIssue(value) {
  const number = libphonenumber.parsePhoneNumberFromString(value, { defaultCountry: 'US', extract: false });
  if (number?.country !== 'US' || !number.isValid()) {
    return 'Enter a valid US phone number, such as (415) 555-1234.';
  }
}

const fieldChecks = {
  email: emailIssue,
  street: addressIssue,
  zip: value => /^\d{5}(?:-\d{4})?$/.test(value) ? undefined : 'ZIP code must contain five digits or use ZIP+4 format, such as 94109-1234.',
  phone: phoneIssue,
};

export function emptyColumns(headers, rows) {
  const populated = headers.map(() => false);
  let remaining = headers.length;
  for (const row of rows) {
    for (let index = 0; index < row.length; index++) {
      if (!populated[index] && row[index].trim()) {
        populated[index] = true;
        remaining--;
      }
    }
    if (!remaining) break;
  }
  return populated.map(value => !value);
}

function checkField(field, raw) {
  const value = raw.trim();
  if (!value) return { status: 'missing', message: `${fields[field]} is missing.` };
  const message = fieldChecks[field]?.(value);
  return message ? { status: 'invalid', message } : { status: 'valid' };
}

export function validateRecords(headers, rows, mappings) {
  const mapping = validateMappings(headers, mappings);
  if (!mapping.ready) return null;

  const groups = mapping.status.filter(group => !group.missing.length);
  const activeFields = new Set(groups.flatMap(group => group.fields));
  const mappedFields = Object.keys(fields).filter(field => mappings[field] !== undefined);
  const counts = Object.fromEntries([...activeFields].map(field => [field, 0]));
  let eligible = 0;
  let optional = 0;

  const records = rows.map((values, index) => {
    const checks = Object.fromEntries(mappedFields.map(field => [field, checkField(field, values[mappings[field]])]));
    const validGroups = groups.filter(group => group.fields.every(field => checks[field].status === 'valid'));
    const canProceed = validGroups.length > 0;
    const issues = mappedFields.filter(field => canProceed
      ? checks[field].status === 'invalid'
      : activeFields.has(field) && checks[field].status !== 'valid'
    ).map(field => ({ field, columnIndex: mappings[field], ...checks[field] }));

    if (canProceed) {
      eligible++;
      if (issues.length) optional++;
    } else {
      for (const issue of issues) counts[issue.field]++;
    }
    return { position: index + 1, values, checks, eligible: canProceed, validGroups: validGroups.map(group => group.name), issues };
  });

  const categories = Object.keys(fields).filter(field => counts[field] > 0)
    .map(field => ({ label: fields[field], count: counts[field] }))
    .sort((left, right) => right.count - left.count);
  return { records, total: records.length, eligible, rejected: records.length - eligible, optional, categories };
}
