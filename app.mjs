import { evaluateEvidence, lookupLei, maxProofBytes, parsePassport, serializePassport, verifyPassport } from './verify.mjs';

const byId = id => document.getElementById(id);
const ui = Object.fromEntries(['lei','lookup-form','lookup-button','lookup-message','example','record','proof-file',
  'verify-state','evidence-title','proof-message','export','evidence','claims','policy-select','decision','rules'].map(id => [id, byId(id)]));
let record;
let attestation;
let verified;
let lookupController;
let fileGeneration = 0;
const utc = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
const text = (tag, value, className) => {
  const node = document.createElement(tag);
  node.textContent = value;
  if (className) node.className = className;
  return node;
};
function showRecord(container, claims, signed) {
  const info = document.createElement('dl');
  for (const [label, value] of [
    ['Jurisdiction', claims.jurisdiction], ['Entity status', claims.status],
    ['Registration status', claims.status1], ['Registry updated', claims.lastUpdateDate.slice(0,10)],
  ]) {
    const item = document.createElement('div');
    item.append(text('dt', label), text('dd', value));
    info.append(item);
  }
  container.replaceChildren(
    text('h3', claims.name),
    text('p', claims.lei, 'identifier'),
    info,
    text('p', signed ? 'Signed ' + utc.format(claims.timestamp) + ' UTC' : 'Live registry record · unsigned', 'time'),
  );
  container.hidden = false;
}
function policy() {
  if (!verified) return;
  const result = evaluateEvidence(verified, ui['policy-select'].value);
  ui.decision.textContent = result.eligible ? 'Meets the selected rules' : 'Review required';
  ui.decision.className = result.eligible ? 'pass' : 'review';
  ui.rules.replaceChildren(...result.rules.map(rule => {
    const row = text('li', '');
    const label = text('span', rule.label + ' · ' + rule.value);
    label.append(text('small', rule.expectation));
    row.append(label, text('strong', rule.pass ? 'Meets rule' : 'Review', rule.pass ? 'pass' : 'review'));
    return row;
  }));
}
function status(state, title, message) {
  ui['verify-state'].dataset.state = state;
  ui['evidence-title'].textContent = title;
  ui['proof-message'].textContent = message;
  const icon = ui['verify-state'].querySelector('path');
  icon.setAttribute('d', ({
    verified: 'm5 12 5 5 9-10',
    error: 'm7 7 10 10M17 7 7 17',
    checking: 'M20 12a8 8 0 1 1-8-8',
  })[state] || 'M7 3h8l4 4v14H5V3h2Zm7 0v5h5M8 13h8m-8 4h6');
}
function clearVerified() {
  verified = undefined;
  ui.evidence.hidden = true;
  ui.export.disabled = true;
}
function safeError(error) {
  if (error instanceof SyntaxError) return 'The file contains malformed signed data.';
  if (error instanceof TypeError || !(error instanceof Error)) return 'The evidence could not be read or verified.';
  return error.message;
}
function verifyCurrent() {
  clearVerified();
  if (!attestation) return;
  try {
    if (!globalThis.ethers) throw Error('The local verification library failed to load.');
    verified = verifyPassport(attestation, globalThis.ethers, { lei: record?.lei });
    status('verified', 'Signature verified', 'Authenticated by the Primus production signer.');
    showRecord(ui.claims, verified, true);
    ui.evidence.hidden = false;
    ui.export.disabled = false;
    policy();
  } catch (error) {
    status('error', 'Evidence could not be verified', safeError(error));
  }
}
ui['lookup-form'].addEventListener('submit', async event => {
  event.preventDefault();
  lookupController?.abort();
  const controller = new AbortController();
  lookupController = controller;
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(9_000)]);
  const lei = ui.lei.value.trim().toUpperCase();
  ui.lei.value = lei;
  ui['lookup-message'].dataset.error = 'false';
  ui['lookup-message'].textContent = 'Looking up the public registry…';
  ui['lookup-button'].setAttribute('aria-busy', 'true');
  ui.record.hidden = true;
  try {
    const selected = await lookupLei(lei, fetch, signal);
    if (controller !== lookupController) return;
    record = selected;
    showRecord(ui.record, record, false);
    ui['lookup-message'].textContent = 'Record found in GLEIF.';
  } catch (error) {
    if (controller !== lookupController) return;
    record = undefined;
    ui['lookup-message'].dataset.error = 'true';
    ui['lookup-message'].textContent = signal.aborted || error instanceof TypeError
      ? 'GLEIF could not be reached. Please try again.' : safeError(error);
  } finally {
    if (controller === lookupController) {
      ui['lookup-button'].removeAttribute('aria-busy');
      verifyCurrent();
    }
  }
});
ui.example.addEventListener('click', () => {
  ui.lei.value = '529900W18LQJJN6SJ336';
  ui['lookup-form'].requestSubmit();
});
ui['proof-file'].addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = '';
  const generation = ++fileGeneration;
  attestation = undefined;
  clearVerified();
  status('checking', 'Checking evidence', 'Verifying the signature and six signed claims…');
  try {
    if (file.size > maxProofBytes) throw Error('Choose a JSON passport smaller than 256 KB.');
    const raw = await file.text();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (generation !== fileGeneration) return;
    attestation = parsePassport(raw);
    if (!attestation) throw Error('This file does not contain a Primus attestation.');
    verifyCurrent();
  } catch (error) {
    if (generation !== fileGeneration) return;
    status('error', 'Evidence could not be verified', safeError(error));
  }
});
ui['policy-select'].addEventListener('change', policy);
ui.export.addEventListener('click', () => {
  if (!verified || !attestation) return;
  const url = URL.createObjectURL(new Blob([serializePassport(attestation)], { type:'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'leivern-' + verified.lei + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
});
