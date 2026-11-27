import { getColumnLabels, getDuplicateColumnIndexes } from './validation.mjs';

const correctionGuidance = 'Where to make corrections\n\nWhen possible, update these records in your CRM or original data source so future exports contain the corrected information. You can also share this report with the person responsible for maintaining your donor data.';

const reportSheets = [
  {
    name: 'Needs Correction',
    note: 'These records need a valid matching group before they can proceed.',
    includes: record => !record.eligible,
  },
  {
    name: 'Eligible With Issues',
    note: 'These records can proceed to matching. The issues listed here are optional improvements and do not prevent submission.',
    comment: 'These records remain eligible because at least one supported matching combination is valid.',
    includes: record => record.eligible && record.issues.length > 0,
  },
];

export function buildValidationWorkbook(headers, result) {
  const duplicates = getDuplicateColumnIndexes(headers);
  const labels = getColumnLabels(headers, duplicates);
  const used = new Set(headers.map(header => header.trim().toLowerCase()));
  function reportColumn(name) {
    let label = name;
    let suffix = 2;
    while (used.has(label.toLowerCase())) label = `${name} (${suffix++})`;
    used.add(label.toLowerCase());
    return label;
  }
  const extraHeaders = [reportColumn('Original CSV Row'), reportColumn('Validation issues')];
  const workbook = XLSX.utils.book_new();
  for (const sheet of reportSheets) {
    const entries = [[sheet.note], [...headers, ...extraHeaders]];
    for (const record of result.records) {
      if (!sheet.includes(record)) continue;
      // Source values remain strings, including text starting with formula characters.
      const messages = record.issues.map(issue => duplicates.has(issue.columnIndex)
        ? `${issue.message} (Source: ${labels[issue.columnIndex]})`
        : issue.message);
      entries.push([...record.values, record.position + 1, messages.join(' ')]);
    }
    if (entries.length === 2) continue;
    const worksheet = XLSX.utils.aoa_to_sheet(entries);
    for (const index of duplicates) {
      const header = XLSX.utils.encode_cell({ r: 1, c: index });
      worksheet[header].c = [{ a: 'CSV Import Validator', t: `Original CSV column ${index + 1}. Another column has the same header name.` }];
    }
    const rowHeader = XLSX.utils.encode_cell({ r: 1, c: headers.length });
    worksheet[rowHeader].c = [{ a: 'CSV Import Validator', t: 'Row number in the original uploaded CSV. Row 1 contains the column headers.' }];
    const issueHeader = XLSX.utils.encode_cell({ r: 1, c: headers.length + 1 });
    const issueNote = [sheet.comment, correctionGuidance].filter(Boolean).join('\n\n');
    worksheet[issueHeader].c = [{ a: 'CSV Import Validator', t: issueNote }];
    worksheet['!cols'] = [...headers.map(header => ({ wch: Math.min(32, Math.max(22, header.length + 2)) })),
      { wch: 22 }, { wch: 80 }];
    XLSX.utils.book_append_sheet(workbook, worksheet, sheet.name);
  }
  return workbook;
}

export function downloadValidationReport(headers, result, sourceFilename) {
  const workbook = buildValidationWorkbook(headers, result);
  if (!workbook.SheetNames.length) return;
  const basename = sourceFilename.replace(/\.csv$/i, '').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
  XLSX.writeFile(workbook, `${basename}_validation_report.xlsx`, { compression: true });
}
