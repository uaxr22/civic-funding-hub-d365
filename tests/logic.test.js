const test = require('node:test');
const assert = require('node:assert');
const CFH = require('../deploy/cfh-engine.js');
const schema = require('../schema/cfh-schema.json');
const L = CFH.logic;

test('option values use the publisher prefix and option order', () => {
  assert.strictEqual(L.optionValue(schema, 'cfr_returnstatus', 'Draft'), 104500000);
  assert.strictEqual(L.optionValue(schema, 'cfr_returnstatus', 'Submitted'), 104500001);
  assert.throws(() => L.optionValue(schema, 'cfr_returnstatus', 'Nope'));
});

test('relationship names are prefixed and unique', () => {
  const names = schema.lookups.map(L.relationshipName);
  assert.strictEqual(new Set(names).size, names.length);
  names.forEach((n) => assert.ok(n.startsWith('cfr_')));
});

test('BR-15 redaction keeps only the outward postcode for individuals', () => {
  assert.deepStrictEqual(L.redact('Individual', 'Alan Pierce', 'nv4 7qt'), { name: 'Alan Pierce', postcode: 'NV4' });
  assert.strictEqual(L.outwardPostcode('NV47QT'), 'NV4');
  assert.deepStrictEqual(L.redact('Company', 'Harbour Holdings Ltd', 'NV9 3HH'), { name: 'Harbour Holdings Ltd', postcode: 'NV9 3HH' });
});

test('reminder stages around the due date', () => {
  const due = '2026-07-30';
  assert.strictEqual(L.reminderStage('2026-07-20', due, 7, 14), 0);
  assert.strictEqual(L.reminderStage('2026-07-23', due, 7, 14), 1);
  assert.strictEqual(L.reminderStage('2026-07-30', due, 7, 14), 1);
  assert.strictEqual(L.reminderStage('2026-07-31', due, 7, 14), 2);
  assert.strictEqual(L.reminderStage('2026-08-12', due, 7, 14), 2);
  assert.strictEqual(L.reminderStage('2026-08-13', due, 7, 14), 3);
});

test('CSV escapes commas and quotes', () => {
  assert.strictEqual(L.toCsv([{ a: 'x, y', b: 'say "hi"' }], ['a', 'b']), 'a,b\n"x, y","say ""hi"""\n');
});

test('every column type in the schema has a payload', () => {
  for (const t of schema.tables) for (const c of t.columns) assert.ok(CFH._internal.columnPayload(c)['@odata.type']);
  for (const e of schema.extensions) for (const c of e.columns) assert.ok(CFH._internal.columnPayload(c)['@odata.type']);
});

test('every lookup, subgrid, role and app table refers to a known table', () => {
  const known = new Set(schema.tables.map((t) => t.name).concat(['account', 'contact', 'incident', 'systemuser']));
  schema.lookups.forEach((l) => { assert.ok(known.has(l.table), l.table); assert.ok(known.has(l.target), l.target); });
  schema.subgrids.forEach((s) => { assert.ok(known.has(s.table)); assert.ok(known.has(s.related)); });
  schema.roles.forEach((r) => Object.keys(r.tables).forEach((t) => assert.ok(known.has(t), t)));
  schema.app.areas.forEach((a) => a.groups.forEach((g) => g.tables.forEach((t) => assert.ok(known.has(t), t))));
});

test('sitemap XML is well formed enough to parse', () => {
  const xml = CFH._internal.sitemapXml(schema.app);
  assert.ok(xml.startsWith('<SiteMap') && xml.endsWith('</SiteMap>'));
  assert.strictEqual((xml.match(/<Area /g) || []).length, schema.app.areas.length);
});
