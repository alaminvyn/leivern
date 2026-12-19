import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { evaluateEvidence, lookupLei, parsePassport, serializePassport, verifyPassport } from '../verify.mjs';

const ethers = createRequire(import.meta.url)('../vendor/ethers.min.js');
const path = process.env.LEIVERN_TEST_PROOF;
const fixture = path ? JSON.parse(readFileSync(path, 'utf8')) : undefined;
const lei = '529900W18LQJJN6SJ336';
if (!fixture) throw Error('Point LEIVERN_TEST_PROOF at an owner-approved proof stored outside the public tree.');

test('genuine proof, exact source and six claims, export and import', () => {
  const proof = verifyPassport(fixture, ethers, { lei });
  assert.equal(proof.lei, lei);
  assert.equal(proof.name, 'Société Générale Effekten GmbH');
  assert.equal(proof.jurisdiction, 'DE');
  assert.equal(proof.status, 'ACTIVE');
  assert.equal(proof.status1, 'ISSUED');
  assert.equal(proof.lastUpdateDate, '2026-09-08T08:51:36Z');
  assert.equal(proof.timestamp, fixture.timestamp);
  assert.deepEqual(parsePassport(serializePassport(fixture)), fixture);
  assert.throws(() => verifyPassport(fixture, ethers, { lei: 'different' }), /different LEI/);
  assert.throws(() => verifyPassport(fixture, ethers, { now: fixture.timestamp - 120_000 }), /future/);
});

test('all 14 proof changes rejected', () => {
  const variants = [
    p => p.request.url += '?other=1', p => p.request.method = 'POST', p => p.timestamp++,
    p => p.reponseResolve[0].parsePath += 'x', p => p.signatures[0] = '0x' + '00'.repeat(65),
    p => p.attestors[0].attestorAddr = '0x' + '11'.repeat(20),
    p => p.attConditions += ' ', p => p.additionParams += ' ',
    ...Object.keys(JSON.parse(fixture.data)).map(key => p => {
      const data = JSON.parse(p.data);
      data[key] += 'X';
      p.data = JSON.stringify(data);
    }),
  ];
  for (const mutate of variants) {
    const copy = structuredClone(fixture);
    mutate(copy);
    assert.throws(() => verifyPassport(copy, ethers));
  }
  assert.throws(() => verifyPassport({}, ethers));
  assert.throws(() => parsePassport('{"schema":"other"}'));
  assert.throws(() => parsePassport('x'.repeat(256_001)));
});

test('fresh evidence meets policy; old, inactive, unissued and outside jurisdiction require review', () => {
  const proof = verifyPassport(fixture, ethers);
  assert(evaluateEvidence(proof, 'de', proof.timestamp).eligible);
  assert(!evaluateEvidence(proof, 'de', proof.timestamp + 31 * 86_400_000).eligible);
  for (const update of [{ jurisdiction:'US' }, { status:'INACTIVE' }, { status1:'LAPSED' }]) {
    assert(!evaluateEvidence({ ...proof, ...update }, 'eea', proof.timestamp).eligible);
  }
});

test('GLEIF lookup handles valid, absent, bad LEI, incomplete and mismatched records', async () => {
  const ok = async url => {
    assert.equal(url, 'https://api.gleif.org/api/v1/lei-records/' + lei);
    return { ok:true, json:async () => ({data:{attributes:{
      lei, entity:{ legalName:{ name:'Example' }, jurisdiction:'DE', status:'ACTIVE' },
      registration:{ status:'ISSUED', lastUpdateDate:'2026-01-01' },
    }}}) };
  };
  assert.equal((await lookupLei(lei, ok)).name, 'Example');
  await assert.rejects(lookupLei(lei, async () => ({status:404})), /No GLEIF/);
  await assert.rejects(lookupLei(lei, async () => ({ok:true,json:async () => ({data:{}})})), /incomplete/);
  await assert.rejects(lookupLei(lei.replace(/6$/, '7'), ok), /valid/);
});
