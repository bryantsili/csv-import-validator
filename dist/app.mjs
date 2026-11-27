import { fields, combinations, recognizeGroups, getColumnLabels, validateMappings, readCsv } from './validation.mjs';
import { emptyColumns, validateRecords } from './records.mjs';
import { downloadValidationReport } from './report.mjs';

const paths = {
  file: '<path d="M13 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10z"/><path d="M13 3v7h7M8 14h8m-8 3h8"/>',
  flask: '<path d="M9 3h6m-5 0v7l-5 8a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-8V3M8 15h8"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4"/>',
  shield: '<path d="M12 22s7-3 7-10V5l-7-3-7 3v7c0 7 7 10 7 10z"/><path d="m9 12 2 2 4-4"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
};

const icon = name => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
const formatExamples = {
  email: ['jane@example.com'],
  street: ['123 Main St, Apt 4B', 'PO Box 456'],
  zip: ['94103', '94103-1234'],
  phone: ['(415) 555-0123', '4155550123', '+14155550123'],
};
const get = id => document.getElementById(id);
const make = (tag, label, className) => {
  const element = document.createElement(tag);
  if (label !== undefined) element.textContent = label;
  if (className) element.className = className;
  return element;
};
document.querySelectorAll('[data-icon]').forEach(element => {
  element.innerHTML = icon(element.dataset.icon);
});

const input = get('file-input');
const dropzone = get('dropzone');
const form = get('mapping');
const reviewButton = get('review-mappings');
const reviewStep = get('review-step');
const submit = get('submit');
const completion = get('completion');
const controls = {};
let headers = [];
let sourceFilename = '';
let columnLabels = [];
let rows = [];
let sampleRows = [];
let empty = [];
let mappings = {};
let reviewResult = null;
let uploadVersion = 0;
let busy = false;
let activeTooltip;
let tooltipDismissal;

function positionTooltip() {
  if (!activeTooltip) return;
  const { button, tooltip } = activeTooltip;
  const anchor = button.getBoundingClientRect();
  const viewport = window.visualViewport;
  const left = (viewport?.offsetLeft ?? 0) + 12;
  const top = (viewport?.offsetTop ?? 0) + 12;
  const right = left + (viewport?.width ?? document.documentElement.clientWidth) - 24;
  const bottom = top + (viewport?.height ?? document.documentElement.clientHeight) - 24;
  const below = Math.max(0, bottom - anchor.bottom - 6);
  const above = Math.max(0, anchor.top - top - 6);
  tooltip.style.maxWidth = `${right - left}px`;
  tooltip.style.maxHeight = `${Math.max(below, above)}px`;
  const { width, height } = tooltip.getBoundingClientRect();
  const x = anchor.left + (anchor.width - width) / 2;
  const y = below >= height ? anchor.bottom + 6 : anchor.top - height - 6;
  tooltip.style.left = `${Math.max(left, Math.min(x, right - width))}px`;
  tooltip.style.top = `${Math.max(top, Math.min(y, bottom - height))}px`;
}

function closeTooltip() {
  clearTimeout(tooltipDismissal);
  if (!activeTooltip) return;
  if (activeTooltip.toggleOnClick) activeTooltip.button.setAttribute('aria-expanded', 'false');
  activeTooltip.tooltip.hidden = true;
  activeTooltip = undefined;
}

function wireTooltip(button, tooltip, { toggleOnClick = true } = {}) {
  function openTooltip(pinned = false) {
    clearTimeout(tooltipDismissal);
    if (activeTooltip?.button === button) {
      activeTooltip.pinned ||= pinned;
      return;
    }
    closeTooltip();
    activeTooltip = { button, tooltip, pinned, toggleOnClick };
    tooltip.hidden = false;
    if (toggleOnClick) button.setAttribute('aria-expanded', 'true');
    positionTooltip();
  }
  function dismissOnLeave() {
    if (activeTooltip?.button === button && !activeTooltip.pinned && !button.matches(':focus-visible')) {
      clearTimeout(tooltipDismissal);
      tooltipDismissal = setTimeout(closeTooltip, 180);
    }
  }
  button.addEventListener('pointerenter', event => {
    if (event.pointerType === 'mouse') openTooltip();
  });
  button.addEventListener('pointerleave', dismissOnLeave);
  tooltip.addEventListener('pointerenter', () => clearTimeout(tooltipDismissal));
  tooltip.addEventListener('pointerleave', dismissOnLeave);
  button.addEventListener('focus', () => {
    if (button.matches(':focus-visible')) openTooltip();
  });
  button.addEventListener('blur', () => {
    if (activeTooltip?.button === button) closeTooltip();
  });
  if (toggleOnClick) {
    button.addEventListener('click', () => {
      if (activeTooltip?.button === button && activeTooltip.pinned) closeTooltip();
      else openTooltip(true);
    });
  }
}

for (const button of reviewStep.querySelectorAll('[data-tooltip]')) {
  wireTooltip(button, get(button.dataset.tooltip));
}

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && activeTooltip) {
    event.preventDefault();
    closeTooltip();
  }
});
document.addEventListener('pointerdown', event => {
  if (activeTooltip && !activeTooltip.button.contains(event.target) && !activeTooltip.tooltip.contains(event.target)) {
    closeTooltip();
  }
});
window.addEventListener('resize', positionTooltip);
window.addEventListener('scroll', positionTooltip, true);
window.visualViewport?.addEventListener('resize', positionTooltip);
window.visualViewport?.addEventListener('scroll', positionTooltip);

function setStep(step) {
  document.querySelectorAll('.steps li').forEach((item, index) => {
    const done = index < step - 1;
    item.classList.toggle('done', done);
    item.firstElementChild.innerHTML = done ? icon('check') : String(index + 1);
    if (index === step - 1) item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
  });
}

function update() {
  const result = validateMappings(headers, mappings);
  for (const item of result.status) {
    const status = get(`status-${item.fields[0]}`);
    if (!status) continue;
    const complete = item.missing.length === 0;
    status.textContent = complete ? 'Complete' : `${item.fields.length - item.missing.length} of ${item.fields.length} matched`;
    status.classList.toggle('complete-badge', complete);
  }

  for (const [field, { select, hint, emptyHint, sample }] of Object.entries(controls)) {
    for (const option of select.options) {
      if (option.value === '') continue;
      option.disabled = Object.entries(mappings).some(([other, index]) => other !== field && index === Number(option.value));
    }
    const feedback = result.feedback[field];
    hint.hidden = !feedback;
    hint.className = feedback ? `notice ${feedback.type}` : 'notice';
    hint.textContent = feedback?.message ?? '';

    const column = mappings[field];
    emptyHint.hidden = column === undefined || !empty[column];
    sample.hidden = column === undefined;
    sample.replaceChildren();
    if (column !== undefined) {
      const values = make('ul', undefined, 'sample-values');
      for (const row of sampleRows) {
        const value = row[column];
        const missing = !value.trim();
        values.append(make('li', missing ? 'Empty' : value, missing ? 'empty' : ''));
      }
      sample.append(make('p', 'Sample values'), values);
    }
  }

  get('eligibility').textContent = result.ready ? 'Ready to review' : 'More matching needed';
  get('submit-reason').textContent = result.ready
    ? 'Review which records can proceed.'
    : 'Complete at least one matching group to review records.';
  reviewButton.disabled = !result.ready;
  return result;
}

function showStep(step, focusId, replacing = false) {
  closeTooltip();
  get('revision-note').hidden = !replacing;
  get('upload-step').hidden = step !== 1;
  form.hidden = step !== 2;
  reviewStep.hidden = step !== 3;
  completion.hidden = step !== 4;
  setStep(step);
  if (focusId) get(focusId).focus();
}

function appendFormatTooltip(heading, field, label) {
  const tooltip = make('div', undefined, 'info-tooltip');
  tooltip.id = `format-${field}`;
  tooltip.hidden = true;
  tooltip.setAttribute('role', 'tooltip');
  const examples = make('ul', undefined, 'format-examples');
  examples.append(...formatExamples[field].map(example => make('li', example)));
  tooltip.append(make('strong', 'Accepted formats'), examples);

  const button = make('button', undefined, 'info-button');
  button.type = 'button';
  button.setAttribute('aria-label', `Accepted formats for ${label}`);
  button.setAttribute('aria-describedby', tooltip.id);
  button.setAttribute('aria-expanded', 'false');
  const marker = make('span', 'i');
  marker.setAttribute('aria-hidden', 'true');
  button.append(marker);
  heading.append(button, tooltip);
  wireTooltip(button, tooltip);
}

function renderMappingField(field) {
  const label = fields[field];
  const row = make('div', undefined, 'mapping-row');
  const name = make('label', label);
  const select = make('select');
  select.id = `map-${field}`;
  name.htmlFor = select.id;
  const fieldLabel = make('div', undefined, 'mapping-label');
  const heading = make('div', undefined, 'info-heading');
  heading.append(name);
  if (formatExamples[field]) appendFormatTooltip(heading, field, label);
  fieldLabel.append(heading);
  select.add(new Option('Choose a column', ''));
  columnLabels.forEach((label, index) => select.add(new Option(label, index)));
  const hint = make('p', undefined, 'notice');
  hint.id = `hint-${field}`;
  hint.setAttribute('aria-live', 'polite');
  const emptyHint = make('p', 'This column is empty in all records. Check that you’ve selected the correct column.', 'notice verify');
  emptyHint.id = `empty-${field}`;
  emptyHint.setAttribute('aria-live', 'polite');
  const descriptions = [hint.id, emptyHint.id];
  if (field === 'street') {
    const helper = make('small', 'Street number and name, or P.O. box.');
    helper.id = 'street-helper';
    fieldLabel.append(helper);
    descriptions.unshift(helper.id);
  }
  select.setAttribute('aria-describedby', descriptions.join(' '));
  const sample = make('div', undefined, 'field-sample');
  select.addEventListener('change', () => {
    if (select.value === '') delete mappings[field];
    else mappings[field] = Number(select.value);
    reviewResult = null;
    update();
  });
  const selection = make('div', undefined, 'selection');
  selection.append(select, hint, emptyHint, sample);
  row.append(fieldLabel, selection);
  controls[field] = { select, hint, emptyHint, sample };
  return row;
}

function renderFile(file, parsed) {
  sourceFilename = file.name;
  headers = parsed.headers;
  columnLabels = getColumnLabels(headers);
  rows = parsed.rows;
  sampleRows = rows.slice(0, 5);
  empty = emptyColumns(headers, rows);
  const summary = get('file-summary');
  const fileIcon = make('span', undefined, 'section-icon');
  fileIcon.innerHTML = icon('file');
  const fileDetails = make('div', undefined, 'file-details');
  fileDetails.append(make('strong', file.name), make('span', `${parsed.count.toLocaleString()} ${parsed.count === 1 ? 'row' : 'rows'} · ${headers.length} ${headers.length === 1 ? 'column' : 'columns'}`, 'muted'));
  const change = make('button', 'Change file', 'secondary');
  change.type = 'button';
  change.addEventListener('click', () => input.click());
  const remove = make('button', undefined, 'secondary remove-file');
  remove.type = 'button';
  remove.setAttribute('aria-label', 'Remove file');
  remove.innerHTML = icon('close');
  const removeTooltip = make('div', 'Remove file', 'info-tooltip remove-file-tooltip');
  removeTooltip.setAttribute('role', 'tooltip');
  removeTooltip.hidden = true;
  wireTooltip(remove, removeTooltip, { toggleOnClick: false });
  remove.addEventListener('click', () => {
    uploadVersion++;
    reset();
    get('choose').focus();
  });
  const fileActions = make('div', undefined, 'file-actions');
  fileActions.append(change, remove, removeTooltip);
  summary.replaceChildren(fileIcon, fileDetails, fileActions);
  summary.hidden = false;
  dropzone.hidden = true;
  get('upload-foot').hidden = true;

  get('mapping-fields').replaceChildren(...combinations.map(group => {
    const card = make('section', undefined, 'card group');
    const heading = make('div', undefined, 'group-heading');
    const title = make('h2', group.name);
    title.id = `group-${group.fields[0]}`;
    card.setAttribute('aria-labelledby', title.id);
    const status = make('span', undefined, 'group-status');
    status.id = `status-${group.fields[0]}`;
    status.setAttribute('aria-live', 'polite');
    heading.append(title, status);
    card.append(heading, ...group.fields.map(renderMappingField));
    return card;
  }));

  const table = get('sample-table');
  const head = make('thead');
  const headRow = head.insertRow();
  columnLabels.forEach(label => {
    const cell = make('th', label);
    cell.scope = 'col';
    headRow.append(cell);
  });
  const body = make('tbody');
  for (const row of sampleRows) {
    const tableRow = body.insertRow();
    for (const value of row) {
      const cell = tableRow.insertCell();
      if (value === '') {
        cell.textContent = '—';
        cell.classList.add('empty');
        cell.setAttribute('aria-label', 'Empty');
      } else cell.textContent = value;
    }
  }
  table.replaceChildren(head, body);
  const sampleCount = sampleRows.length;
  get('preview-caption').textContent = `Showing the first ${sampleCount} ${sampleCount === 1 ? 'row' : 'rows'} of your data.`;
  const recognized = recognizeGroups(headers);
  const needsManualReview = recognized.length === 0;
  get('upload-check').classList.toggle('heads-up', needsManualReview);
  get('upload-check-title').textContent = needsManualReview ? 'Heads up' : 'Looks good';
  get('upload-check-coverage').textContent = recognized.length
    ? `Your column names appear to cover ${recognized.length} matching ${recognized.length === 1 ? 'group' : 'groups'}. Confirm your matches in the next step.`
    : "We couldn't identify a matching group from your column names. Your file may still contain the right information under different column names.";
  get('preview').hidden = false;
  get('next-actions').hidden = false;
  update();
  get('preview-title').focus();
}

function reset() {
  sourceFilename = '';
  headers = [];
  columnLabels = [];
  rows = [];
  sampleRows = [];
  empty = [];
  mappings = {};
  reviewResult = null;
  busy = false;
  for (const field of Object.keys(controls)) delete controls[field];
  get('mapping-fields').replaceChildren();
  get('sample-table').replaceChildren();
  get('file-summary').replaceChildren();
  get('file-summary').hidden = true;
  get('upload-error').hidden = true;
  get('upload-foot').hidden = false;
  completion.hidden = true;
  completion.replaceChildren();
  get('preview').hidden = true;
  get('next-actions').hidden = true;
  dropzone.hidden = false;
  dropzone.classList.remove('dragover');
  submit.textContent = 'Submit eligible records';
  submit.disabled = true;
  showStep(1);
  update();
}

async function load(file) {
  if (!file) return;
  const version = ++uploadVersion;
  const errorBox = get('upload-error');
  errorBox.hidden = true;
  get('next').disabled = true;
  try {
    if (!/\.csv$/i.test(file.name)) throw new Error('Choose a file with a .csv extension.');
    let contents;
    try {
      contents = await file.text();
    } catch {
      throw new Error('This file could not be opened. Save a new copy as a CSV and try again.');
    }
    if (version !== uploadVersion) return;
    const parsed = readCsv(contents);
    reset();
    renderFile(file, parsed);
  } catch (error) {
    if (version !== uploadVersion) return;
    errorBox.textContent = error.message;
    errorBox.hidden = false;
  } finally {
    if (version === uploadVersion) get('next').disabled = false;
  }
}

get('next').addEventListener('click', () => {
  if (headers.length && !get('next').disabled) showStep(2, 'mapping-title');
});
get('back').addEventListener('click', () => showStep(1, 'preview-title'));

get('choose').addEventListener('click', () => input.click());
input.addEventListener('change', () => {
  const file = input.files[0];
  input.value = '';
  load(file);
});
get('example').addEventListener('click', () => {
  const example = [
    'first_name,last_name,email_address,phone_number,street_address,zip_code,contact_info',
    'Avery,Reed,avery@example.org,202-555-0101,12 Maple Lane,20001,avery@example.org',
    'Jordan,Lee,jordanexample.org,202-555-0102,44 Oak Street,20002,',
    'Sam,Patel,sam@example.org,202-555-0103,7 Cedar Avenue,20003,sam@example.org',
    'Riley,Kim,riley@,555-0104,Elm Road,20X04,',
    'Taylor,Morgan,taylor@example.org,202-555-0105,90 Pine Street,20005,taylor@example.org',
    'Casey,Diaz,casey@example.org,202-555-0106,52 Birch Lane,20006,casey@example.org',
  ].join('\n');
  load(new File([example], 'example-contacts.csv', { type: 'text/csv' }));
});

window.addEventListener('dragover', event => {
  if (event.dataTransfer.types.includes('Files')) event.preventDefault();
});
window.addEventListener('drop', event => {
  if (event.dataTransfer.types.includes('Files')) event.preventDefault();
});
dropzone.addEventListener('dragover', event => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  dropzone.classList.add('dragover');
});
dropzone.addEventListener('dragleave', event => {
  if (!dropzone.contains(event.relatedTarget)) dropzone.classList.remove('dragover');
});
dropzone.addEventListener('drop', event => {
  event.preventDefault();
  dropzone.classList.remove('dragover');
  if (event.dataTransfer.files.length > 1) {
    get('upload-error').textContent = 'Choose one CSV file at a time.';
    get('upload-error').hidden = false;
    return;
  }
  load(event.dataTransfer.files[0]);
});

function countCorrectionReasons(records) {
  const counts = new Map();
  for (const record of records) {
    if (record.eligible) continue;
    const counted = new Set();
    for (const { field, status } of record.issues) {
      if (status !== 'missing' && status !== 'invalid') continue;
      const key = `${field}:${status}`;
      if (counted.has(key)) continue;
      counted.add(key);
      const label = fields[field];
      if (!counts.has(label)) counts.set(label, { missing: 0, invalid: 0 });
      counts.get(label)[status]++;
    }
  }
  return counts;
}

function renderReview(result) {
  const { total, eligible, rejected, optional, categories } = result;
  const eligiblePercent = total ? Math.round(eligible / total * 100) : 0;
  const rejectedPercent = total ? 100 - eligiblePercent : 0;
  get('checked-title').textContent = total === 1 ? '1 record reviewed' : `All ${total.toLocaleString()} records reviewed`;
  get('eligible-count').textContent = eligible.toLocaleString();
  get('eligible-percent').textContent = `(${eligiblePercent}%)`;
  get('rejected-count').textContent = rejected.toLocaleString();
  get('rejected-percent').textContent = `(${rejectedPercent}%)`;
  get('revised-upload').hidden = rejected === 0;
  get('issue-section').hidden = rejected === 0;
  get('issue-title').textContent = `Why ${rejected.toLocaleString()} ${rejected === 1 ? 'record needs' : 'records need'} correction`;
  get('issue-overlap').hidden = !result.records.some(record => !record.eligible && record.issues.length > 1);
  const reasons = countCorrectionReasons(result.records);
  get('issue-rows').replaceChildren(...categories.map(category => {
    const row = make('tr');
    const label = make('th', category.label);
    label.scope = 'row';
    const { missing, invalid } = reasons.get(category.label) ?? {};
    const summary = [];
    if (missing) summary.push(`${missing.toLocaleString()} missing`);
    if (invalid) summary.push(`${invalid.toLocaleString()} invalid format`);
    if (summary.length) label.append(make('span', summary.join(' · '), 'issue-summary'));
    row.append(label, make('td', category.count.toLocaleString()));
    return row;
  }));
  const hasIssues = rejected > 0 || optional > 0;
  get('report-section').hidden = !hasIssues;
  get('review-clear').hidden = hasIssues || total === 0;
  const optionalNote = get('optional-note');
  optionalNote.hidden = optional === 0;
  optionalNote.textContent = optional === 1
    ? '1 eligible record has formatting issues with other matching identifiers. It can still proceed because at least one identifier combination is valid.'
    : `${optional.toLocaleString()} eligible records have formatting issues with other matching identifiers. They can still proceed because at least one identifier combination is valid.`;
  get('report-error').hidden = true;

  submit.textContent = `Submit ${eligible.toLocaleString()} eligible ${eligible === 1 ? 'record' : 'records'}`;
  submit.disabled = !eligible;
}

form.addEventListener('submit', event => {
  event.preventDefault();
  reviewResult = validateRecords(headers, rows, mappings);
  if (!reviewResult) {
    update();
    return;
  }
  renderReview(reviewResult);
  showStep(3, 'review-title');
});

get('back-to-mapping').addEventListener('click', () => showStep(2, 'mapping-title'));
get('revised-upload').addEventListener('click', event => {
  event.preventDefault();
  if (busy) return;
  showStep(1, 'upload-title', true);
});
get('download-report').addEventListener('click', () => {
  if (!reviewResult || (!reviewResult.rejected && !reviewResult.optional)) return;
  const reportError = get('report-error');
  reportError.hidden = true;
  try {
    downloadValidationReport(headers, reviewResult, sourceFilename);
  } catch {
    reportError.textContent = 'The Excel report could not be created. Try downloading it again or uploading a smaller CSV.';
    reportError.hidden = false;
  }
});

submit.addEventListener('click', async () => {
  if (busy) return;
  const result = validateRecords(headers, rows, mappings);
  if (!result) {
    showStep(2, 'mapping-title');
    update();
    return;
  }
  reviewResult = result;
  renderReview(result);
  if (!result.eligible) return;

  busy = true;
  const revisedLink = get('revised-upload');
  revisedLink.setAttribute('aria-disabled', 'true');
  const buttons = [...reviewStep.querySelectorAll('button:not(:disabled)')];
  for (const button of buttons) button.disabled = true;
  submit.textContent = 'Simulating submission…';
  await new Promise(resolve => setTimeout(resolve, 400));

  const eligibleText = `${result.eligible.toLocaleString()} ${result.eligible === 1 ? 'record' : 'records'} would proceed to matching and enrichment.`;
  const excludedText = result.rejected
    ? ` The other ${result.rejected.toLocaleString()} would be excluded because ${result.rejected === 1 ? 'it needs' : 'they need'} correction.`
    : '';
  completion.innerHTML = `<section class="card confirmation">
    <span class="success-icon">${icon('check')}</span>
    <h1>Submission simulation complete</h1>
    <p>${eligibleText}${excludedText}</p>
    <div class="actions completion-actions"><button class="primary" type="button" id="restart">Start another upload</button></div>
  </section>`;
  get('restart').addEventListener('click', () => {
    uploadVersion++;
    reset();
    get('choose').focus();
  });
  for (const button of buttons) button.disabled = false;
  revisedLink.removeAttribute('aria-disabled');
  busy = false;
  showStep(4, 'completion');
});

update();
