const productionSigner = '0x5ed3176045f68617b0958a61ac1868875c98c14d';
export const maxProofBytes = 256_000;
export const endpoint = 'https://api.gleif.org/api/v1/lei-records/';
export const passportSchema = 'leivern.passport.v1';
export const paths = Object.freeze({
  lei: 'lei', name: 'entity.legalName.name', jurisdiction: 'entity.jurisdiction',
  status: 'entity.status', status1: 'registration.status', lastUpdateDate: 'registration.lastUpdateDate',
});
const fields = Object.keys(paths);
const eea = 'AT BE BG HR CY CZ DE DK EE ES FI FR GR HU IE IS IT LI LT LU LV MT NL NO PL PT RO SE SI SK'.split(' ');
const day = 86_400_000;
const monthDays = 30;
const token = /^[A-Z][A-Z0-9_]{1,48}$/;
const hasKeys = (object, keys) => object && typeof object === 'object' &&
  !Array.isArray(object) && Object.keys(object).length === keys.length && keys.every(key => Object.hasOwn(object, key));
const fullPath = (key) => '$.data.attributes.' + paths[key];
function requireCheck(pass, message) { if (!pass) throw new Error(message); }

export function validLei(value) {
  if (typeof value !== 'string' || !/^[A-Z0-9]{18}[0-9]{2}$/.test(value)) return false;
  let remainder = 0;
  for (const char of value) {
    const pair = char.charCodeAt(0) - 55;
    remainder = (remainder * (pair >= 10 ? 100 : 10) + (pair >= 10 ? pair : Number(char))) % 97;
  }
  return remainder === 1;
}

function signedStrings(raw, keys) {
  requireCheck(typeof raw === 'string', 'A signed data field has the wrong format.');
  const data = JSON.parse(raw);
  requireCheck(hasKeys(data, keys) && Object.values(data).every(value => typeof value === 'string'),
    'The signed claims do not match the required fields.');
  const pair = /("(?:\\.|[^"\\])*")\s*:\s*"(?:\\.|[^"\\])*"/g;
  const names = Array.from(raw.matchAll(pair), match => JSON.parse(match[1]));
  requireCheck(names.length === keys.length && new Set(names).size === keys.length,
    'The signed claims contain duplicate fields.');
  return data;
}

export function parsePassport(text) {
  requireCheck(typeof text === 'string' && new TextEncoder().encode(text).length <= maxProofBytes,
    'Choose a JSON passport smaller than 256 KB.');
  let document;
  try { document = JSON.parse(text); }
  catch { throw new Error('This file does not contain valid JSON.'); }
  if (document && Object.hasOwn(document, 'schema')) {
    requireCheck(hasKeys(document, ['schema', 'attestation']) && document.schema === passportSchema,
      'This passport format is unsupported.');
    return document.attestation;
  }
  return document;
}

export function verifyPassport(attestation, ethers, { lei, now = Date.now() } = {}) {
  const keys = ['recipient','request','reponseResolve','data','attConditions','timestamp',
    'additionParams','attestors','signatures'];
  requireCheck(hasKeys(attestation, keys), 'The Primus attestation is incomplete or uses an unsupported format.');
  const { recipient, request, reponseResolve: rules, attConditions, data, timestamp, additionParams, attestors, signatures } = attestation;
  requireCheck(typeof recipient === 'string' && ethers.isAddress(recipient), 'The proof has an invalid recipient.');
  requireCheck(Array.isArray(attestors) && attestors.length === 1 && hasKeys(attestors[0], ['attestorAddr','url']) &&
    typeof attestors[0].attestorAddr === 'string' && attestors[0].attestorAddr.toLowerCase() === productionSigner &&
    typeof attestors[0].url === 'string' && Array.isArray(signatures) && signatures.length === 1 &&
    /^0x[\da-f]{130}$/i.test(signatures[0]), 'The proof does not identify the trusted Primus production signer.');
  const claims = signedStrings(data, fields);
  requireCheck(validLei(claims.lei), 'The proof contains an invalid LEI.');
  requireCheck(hasKeys(request, ['url','method','header','body']) && request.url === endpoint + claims.lei &&
    request.method === 'GET' && ['', '{}'].includes(request.header) && request.body === '',
    'The proof is not bound to the exact public GLEIF record and request.');
  requireCheck(!lei || claims.lei === lei, 'The proof is for a different LEI than the registry record.');
  requireCheck(Number.isSafeInteger(timestamp) && timestamp >= Date.UTC(2024, 0, 1) &&
    timestamp <= now + 60_000, 'The proof timestamp is missing, unsupported, or in the future.');
  requireCheck(Array.isArray(rules) && rules.length === fields.length && fields.every(key =>
    rules.some(rule => hasKeys(rule, ['keyName','parseType','parsePath']) &&
      rule.keyName === key && rule.parseType === '' && rule.parsePath === fullPath(key))),
    'The signed extraction rules do not match the six required GLEIF fields.');
  requireCheck(typeof attConditions === 'string', 'The proof has missing disclosure rules.');
  const conditions = JSON.parse(attConditions);
  requireCheck(Array.isArray(conditions) && conditions.length === fields.length && fields.every(key =>
    conditions.some(rule => hasKeys(rule, ['op','field','reveal_id']) && rule.op === 'REVEAL_STRING' &&
      rule.field === fullPath(key) && rule.reveal_id === key)), 'The signed disclosure rules do not match the six fields.');
  requireCheck(['proxytls','mpctls'].includes(signedStrings(additionParams, ['algorithmType']).algorithmType),
    'The proof uses an unsupported Primus algorithm.');
  const name = claims.name.replace(/\\u([\da-f]{4})/gi, (_, code) => String.fromCharCode(Number.parseInt(code, 16)));
  const updated = Date.parse(claims.lastUpdateDate);
  const dateMatches = Number.isFinite(updated) &&
    new Date(updated).toISOString().split('.')[0] === claims.lastUpdateDate.split(/[.Z]/)[0];
  requireCheck(name.trim().length >= 1 && name.length <= 510 && !/[\p{C}]/u.test(name) &&
    /^[A-Z]{2}(?:-[A-Z0-9]{1,4})?$/.test(claims.jurisdiction) && token.test(claims.status) && token.test(claims.status1) &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(claims.lastUpdateDate) &&
    dateMatches && updated <= timestamp, 'One or more signed claim values are invalid.');

  const hashStrings = strings => ethers.solidityPackedKeccak256(strings.map(() => 'string'), strings);
  const requestHash = hashStrings([request.url, request.header, request.method, request.body]);
  const extractionHash = hashStrings(rules.flatMap(rule => [rule.keyName, rule.parseType, rule.parsePath]));
  const digest = ethers.solidityPackedKeccak256(
    ['address','bytes32','bytes32','string','string','uint64','string'],
    [recipient, requestHash, extractionHash, data, attConditions, timestamp, additionParams]);
  let signer;
  try { signer = ethers.recoverAddress(digest, signatures[0]).toLowerCase(); }
  catch { throw new Error('The Primus signature could not be verified.'); }
  requireCheck(signer === productionSigner, 'The signature does not match the trusted Primus production signer.');
  return Object.freeze({ ...claims, name, timestamp });
}

export function evaluateEvidence(evidence, policy = 'eea', now = Date.now()) {
  requireCheck(evidence && ['eea','de'].includes(policy), 'Select a valid policy and verify evidence first.');
  const country = evidence.jurisdiction.split('-')[0];
  const rules = [
    { label: 'Entity status', value: evidence.status, pass: evidence.status === 'ACTIVE', expectation: 'Active entity' },
    { label: 'Registration status', value: evidence.status1, pass: evidence.status1 === 'ISSUED', expectation: 'Issued registration' },
    { label: 'Jurisdiction', value: evidence.jurisdiction, pass: (policy === 'de' ? ['DE'] : eea).includes(country), expectation: policy === 'de' ? 'Germany' : 'European Economic Area' },
    { label: 'Evidence age', value: Math.max(0, Math.floor((now - evidence.timestamp) / day)) + ' days',
      pass: evidence.timestamp <= now + 60_000 && now - evidence.timestamp <= monthDays * day, expectation: '30 days or newer' },
  ];
  return { eligible: rules.every(rule => rule.pass), rules };
}

export function serializePassport(attestation) {
  return JSON.stringify({ schema: passportSchema, attestation }, null, 2) + '\n';
}

export async function lookupLei(lei, request = fetch, signal) {
  requireCheck(validLei(lei), 'Enter a valid 20-character LEI.');
  const response = await request(endpoint + lei, { signal, headers: { Accept: 'application/vnd.api+json' } });
  if (response.status === 404) throw new Error('No GLEIF record was found for this LEI.');
  requireCheck(response.ok, 'GLEIF is temporarily unavailable. Try again shortly.');
  const payload = await response.json();
  const a = payload?.data?.attributes;
  const record = { lei: a?.lei, name: a?.entity?.legalName?.name, jurisdiction: a?.entity?.jurisdiction,
    status: a?.entity?.status, status1: a?.registration?.status, lastUpdateDate: a?.registration?.lastUpdateDate };
  requireCheck(record.lei === lei && Object.values(record).every(value => typeof value === 'string' && value.trim()),
    'GLEIF returned an incomplete or mismatched record.');
  return record;
}
