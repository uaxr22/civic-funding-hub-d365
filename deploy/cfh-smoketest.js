/*
 * End-to-end smoke test against a deployed environment. Load cfh-engine.js first.
 * Uses the Green Valley Independents test party so the Forward Together data stays clean for manual testing.
 *   const results = await CFH_SMOKE.run(schema);
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./cfh-engine.js'));
  else root.CFH_SMOKE = factory(root.CFH);
})(typeof self !== 'undefined' ? self : this, function (CFH) {
  'use strict';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function run(S) {
    const ov = (c, o) => CFH.logic.optionValue(S, c, o);
    const sets = {};
    for (const t of ['account', 'cfr_return', 'cfr_donation', 'cfr_donor', 'cfr_spenditem', 'cfr_permissibilitycheck', 'cfr_sanction', 'cfr_reportingperiod', 'cfr_election', 'incident']) {
      sets[t] = (await CFH.get(`EntityDefinitions(LogicalName='${t}')?$select=EntitySetName`)).EntitySetName;
    }
    const one = async (t, q) => ((await CFH.get(`${sets[t]}?${q}`)).value || [])[0];
    const create = async (t, body) => (await CFH.req('POST', sets[t], body)).id;
    const update = (t, id, body) => CFH.req('PATCH', `${sets[t]}(${id})`, body);
    const read = (t, id, cols) => CFH.get(`${sets[t]}(${id})?$select=${cols}`);
    const bind = (t, id) => `/${sets[t]}(${id})`;
    const expectError = async (fn, pattern) => {
      try { await fn(); return { ok: false, detail: 'no error raised' }; }
      catch (e) { return { ok: pattern.test(e.message), detail: e.message.replace(/^.*?: /, '').slice(0, 160) }; }
    };
    const results = [];
    const check = (id, ok, detail) => { results.push({ id, ok: !!ok, detail }); };

    const gvi = (await one('account', "$select=accountid&$filter=name eq 'Green Valley Independents'")).accountid;
    const q1 = (await one('cfr_reportingperiod', "$select=cfr_reportingperiodid&$filter=cfr_name eq '2026 Q1'")).cfr_reportingperiodid;
    const q2 = (await one('cfr_reportingperiod', "$select=cfr_reportingperiodid&$filter=cfr_name eq '2026 Q2'")).cfr_reportingperiodid;
    const election = (await one('cfr_election', "$select=cfr_electionid&$filter=cfr_name eq 'Northvale Mayoral Election 2026'")).cfr_electionid;
    const donor = async (n) => (await one('cfr_donor', `$select=cfr_donorid&$filter=cfr_name eq '${n}'`)).cfr_donorid;
    const harbour = await donor('Harbour Holdings Ltd');
    const oldMill = await donor('Old Mill Trading Ltd');
    const maria = await donor('Maria Kent');
    const alan = await donor('Alan Pierce');

    const newReturn = (type, extra) => create('cfr_return', Object.assign({ cfr_returntype: ov('cfr_returntype', type), 'cfr_entityid@odata.bind': bind('account', gvi) }, extra));
    const donate = (ret, d, value, date) => create('cfr_donation', {
      cfr_value: value, cfr_receiveddate: date, 'cfr_returnid@odata.bind': bind('cfr_return', ret), 'cfr_donorid@odata.bind': bind('cfr_donor', d),
    });
    const donationCols = 'cfr_isrelevant,cfr_isreportable,cfr_donoryeartotal,cfr_permissibilityresult';

    // Returns: defaults from ReturnPrePlugin
    const r1 = await newReturn('Donation Report', { 'cfr_reportingperiodid@odata.bind': bind('cfr_reportingperiod', q1) });
    const r2 = await newReturn('Donation Report', { 'cfr_reportingperiodid@odata.bind': bind('cfr_reportingperiod', q2) });
    const r2row = await read('cfr_return', r2, 'cfr_returnstatus,cfr_version,cfr_duedate');
    check('Return defaults (status, version, due date)', r2row.cfr_returnstatus === ov('cfr_returnstatus', 'Draft') && r2row.cfr_version === 1 && r2row.cfr_duedate === '2026-07-30',
      `status Draft, version ${r2row.cfr_version}, due ${r2row.cfr_duedate}`);

    // TC-214 aggregation
    const d1 = await donate(r1, harbour, 6000, '2026-02-10');
    const d2 = await donate(r2, harbour, 5000.01, '2026-05-20');
    let a = await read('cfr_donation', d1, donationCols); let b = await read('cfr_donation', d2, donationCols);
    check('TC-214-1 crossing threshold: both reportable', a.cfr_isreportable && b.cfr_isreportable && b.cfr_donoryeartotal === 11000.01, `year total ${b.cfr_donoryeartotal}`);
    await update('cfr_donation', d2, { cfr_value: 5000 });
    a = await read('cfr_donation', d1, donationCols); b = await read('cfr_donation', d2, donationCols);
    check('TC-214-2 exactly at threshold: not reportable', !a.cfr_isreportable && !b.cfr_isreportable && a.cfr_donoryeartotal === 11000, `year total ${a.cfr_donoryeartotal}`);
    await update('cfr_donation', d2, { cfr_value: 5000.01 });

    // BR-01
    const small = await donate(r2, alan, 500, '2026-05-01');
    const s = await read('cfr_donation', small, donationCols);
    check('BR-01 £500.00 is not relevant', s.cfr_isrelevant === false, 'relevant = ' + s.cfr_isrelevant);

    // Future date
    const future = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
    let e = await expectError(() => donate(r2, alan, 1000, future), /future/i);
    check('Received date in the future is rejected', e.ok, e.detail);

    // TC-302 permissibility (async)
    const bad = await donate(r2, oldMill, 2000, '2026-05-02');
    const unreg = await donate(r2, maria, 1000, '2026-05-03');
    let p1, p2, pAlan;
    for (let i = 0; i < 20; i++) {
      await sleep(3000);
      p1 = await read('cfr_donation', bad, donationCols); p2 = await read('cfr_donation', unreg, donationCols); pAlan = await read('cfr_donation', small, donationCols);
      if (p1.cfr_permissibilityresult !== ov('cfr_permissibilityresult', 'Not Checked') && p2.cfr_permissibilityresult !== ov('cfr_permissibilityresult', 'Not Checked') && pAlan.cfr_permissibilityresult !== ov('cfr_permissibilityresult', 'Not Checked')) break;
    }
    let caseForBad = null;
    for (let i = 0; i < 10 && !caseForBad; i++) {
      caseForBad = await one('incident', `$select=title&$filter=_cfr_donationid_value eq ${bad}`);
      if (!caseForBad) await sleep(2000);
    }
    check('TC-302-1 dissolved company is impermissible, case opened', p1.cfr_permissibilityresult === ov('cfr_permissibilityresult', 'Impermissible') && !!caseForBad, caseForBad ? caseForBad.title : 'no case');
    check('BR-05 unregistered individual is impermissible', p2.cfr_permissibilityresult === ov('cfr_permissibilityresult', 'Impermissible'), 'result ' + p2.cfr_permissibilityresult);
    check('BR-05 registered individual is permissible', pAlan.cfr_permissibilityresult === ov('cfr_permissibilityresult', 'Permissible'), 'result ' + pAlan.cfr_permissibilityresult);

    // BR-17 override
    const chk = await one('cfr_permissibilitycheck', `$select=cfr_permissibilitycheckid&$filter=_cfr_donationid_value eq ${unreg}`);
    if (chk) {
      e = await expectError(() => update('cfr_permissibilitycheck', chk.cfr_permissibilitycheckid, { cfr_result: ov('cfr_permissibilityresult', 'Overridden') }), /BR-17/);
      check('BR-17 override without reason is blocked', e.ok, e.detail);
      await update('cfr_permissibilitycheck', chk.cfr_permissibilitycheckid, { cfr_result: ov('cfr_permissibilityresult', 'Overridden'), cfr_overridereason: 'Smoke test: donor confirmed on register by phone.' });
      const after = await read('cfr_donation', unreg, 'cfr_permissibilityresult');
      const c2 = await read('cfr_permissibilitycheck', chk.cfr_permissibilitycheckid, '_cfr_overriddenbyid_value');
      check('BR-17 override with reason records user and updates donation', after.cfr_permissibilityresult === ov('cfr_permissibilityresult', 'Overridden') && !!c2._cfr_overriddenbyid_value, 'donation now Overridden');
    } else check('BR-17 override', false, 'no permissibility check found');

    // BR-13 / BR-14 / submit / BR-12
    e = await expectError(() => update('cfr_return', r2, { cfr_returnstatus: ov('cfr_returnstatus', 'Submitted') }), /BR-13/);
    check('BR-13 submit without declaration is blocked', e.ok, e.detail);
    e = await expectError(() => update('cfr_return', r2, { cfr_returnstatus: ov('cfr_returnstatus', 'Submitted'), cfr_declarationaccepted: true, cfr_nilreturn: true }), /BR-14/);
    check('BR-14 nil return with transactions is blocked', e.ok, e.detail);
    await update('cfr_return', r2, { cfr_returnstatus: ov('cfr_returnstatus', 'Submitted'), cfr_declarationaccepted: true });
    const sub = await read('cfr_return', r2, 'cfr_submitteddate,cfr_islate,cfr_name');
    const review = await one('incident', `$select=title&$filter=_cfr_returnid_value eq ${r2} and cfr_casecategory eq ${ov('cfr_casecategory', 'Return Review')}`);
    check('TC-231 submit stamps date, late flag and opens Return Review case', !!sub.cfr_submitteddate && sub.cfr_islate === true && !!review, `submitted ${sub.cfr_submitteddate}, late ${sub.cfr_islate}, case "${review && review.title}"`);
    e = await expectError(() => update('cfr_donation', d2, { cfr_value: 9999 }), /BR-12/);
    check('TC-240 editing a donation on a submitted return is blocked', e.ok, e.detail);
    e = await expectError(() => donate(r2, alan, 700, '2026-05-05'), /BR-12/);
    check('TC-240 adding a donation to a submitted return is blocked', e.ok, e.detail);
    e = await expectError(() => update('cfr_return', r2, { cfr_nilreturn: true }), /BR-12/);
    check('TC-240 editing a submitted return is blocked', e.ok, e.detail);
    await update('cfr_return', r2, { cfr_returnstatus: ov('cfr_returnstatus', 'Under Review') });
    check('Staff can still move a submitted return to Under Review', true, 'status changed');

    // TC-420 spending
    const sr = await newReturn('Spending Return', { 'cfr_electionid@odata.bind': bind('cfr_election', election) });
    const srDue = await read('cfr_return', sr, 'cfr_duedate');
    check('BR-09 spending return due 90 days after polling', srDue.cfr_duedate === '2026-08-05', 'due ' + srDue.cfr_duedate);
    const spend = (amt) => create('cfr_spenditem', { cfr_category: ov('cfr_spendcategory', 'Advertising'), cfr_amount: amt, cfr_supplier: 'Northvale Print Co', 'cfr_returnid@odata.bind': bind('cfr_return', sr) });
    await spend(44999.99);
    let sp = await read('cfr_return', sr, 'cfr_totalspend,cfr_limitwarning');
    check('BR-10 below 90% has no warning', sp.cfr_limitwarning === false && sp.cfr_totalspend === 44999.99, `total ${sp.cfr_totalspend}`);
    await spend(0.01);
    sp = await read('cfr_return', sr, 'cfr_totalspend,cfr_limitwarning');
    check('BR-10 warning at 90% of limit', sp.cfr_limitwarning === true, `total ${sp.cfr_totalspend}`);
    await spend(5000.01);
    const over = await one('incident', `$select=title&$filter=_cfr_returnid_value eq ${sr} and cfr_casecategory eq ${ov('cfr_casecategory', 'Spending Over Limit')}`);
    check('BR-10 breach above limit opens case', !!over, over ? over.title : 'no case');

    // TC-510 sanctions
    const caseId = (await one('incident', `$select=incidentid&$filter=_cfr_returnid_value eq ${r2}`)).incidentid;
    const san = await create('cfr_sanction', { cfr_sanctiontype: ov('cfr_sanctiontype', 'Fixed Monetary Penalty'), cfr_amount: 1000.01, 'cfr_caseid@odata.bind': bind('incident', caseId) });
    const sRow = await read('cfr_sanction', san, 'cfr_status');
    check('Sanction defaults to Proposed', sRow.cfr_status === ov('cfr_sanctionstatus', 'Proposed'), 'status ' + sRow.cfr_status);
    e = await expectError(() => update('cfr_sanction', san, { cfr_status: ov('cfr_sanctionstatus', 'Issued') }), /BR-16/);
    check('BR-16 issuing an unapproved £1,000.01 sanction is blocked', e.ok, e.detail);
    await update('cfr_sanction', san, { cfr_status: ov('cfr_sanctionstatus', 'Approved') });
    await update('cfr_sanction', san, { cfr_status: ov('cfr_sanctionstatus', 'Issued') });
    const issued = await read('cfr_sanction', san, 'cfr_issueddate,cfr_paymentduedate,_cfr_approvedbyid_value');
    check('BR-16 approved sanction can be issued; payment due set', !!issued._cfr_approvedbyid_value && !!issued.cfr_paymentduedate, `issued ${issued.cfr_issueddate}, due ${issued.cfr_paymentduedate}`);

    const passed = results.filter((r) => r.ok).length;
    return { passed, failed: results.length - passed, results };
  }

  return { run };
});
