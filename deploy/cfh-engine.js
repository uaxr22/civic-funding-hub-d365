/*
 * Campaign Finance Hub - Dataverse deployment engine.
 *
 * One engine, two hosts:
 *  - Browser: open https://<org>.crm11.dynamics.com/api/data/v9.2/WhoAmI while signed in,
 *    load this file in the console, then run CFH.deployAll(schema). Uses your session cookie.
 *  - Node 20+ (GitHub Actions): deploy/cli.js sets a base URL and a bearer-token provider.
 *
 * Every step is idempotent: re-running skips anything that already exists.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CFH = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------------------------------------------------------- config
  const cfg = {
    baseUrl: '',            // '' in the browser (same origin); 'https://org.crm11.dynamics.com' in Node
    getToken: null,         // async () => 'eyJ...' in Node; null in the browser
    log: (m) => console.log('[CFH] ' + m),
  };
  const API = '/api/data/v9.2/';
  const LANG = 1033;
  const DEFAULT_APP_ICON = '953b9fac-1e5e-e611-80d6-00155ded156f';

  function configure(opts) { Object.assign(cfg, opts || {}); }
  const log = (m) => cfg.log(m);
  const label = (t) => ({ LocalizedLabels: [{ Label: t, LanguageCode: LANG }] });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const esc = (s) => String(s).replace(/'/g, "''");
  const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const guid = () => {
    const c = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : require('crypto').randomUUID();
    return '{' + c.toUpperCase() + '}';
  };

  // ---------------------------------------------------------------- http
  async function req(method, path, body, headers) {
    const url = cfg.baseUrl + (path.startsWith('/') ? path : API + path);
    const h = {
      'Accept': 'application/json',
      'OData-MaxVersion': '4.0',
      'OData-Version': '4.0',
      'Prefer': 'odata.include-annotations="*"',
      ...(body !== undefined ? { 'Content-Type': 'application/json; charset=utf-8' } : {}),
      ...(headers || {}),
    };
    if (cfg.getToken) h['Authorization'] = 'Bearer ' + (await cfg.getToken());
    for (let attempt = 0; attempt < 6; attempt++) {
      const r = await fetch(url, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined, credentials: 'include' });
      if (r.status === 429 || r.status === 503 || r.status === 502) {
        const wait = Number(r.headers.get('Retry-After') || 5);
        log(`throttled (${r.status}), waiting ${wait}s`);
        await sleep(wait * 1000);
        continue;
      }
      const text = await r.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch (e) { json = null; }
      if (!r.ok) {
        const msg = (json && json.error && json.error.message) || text.slice(0, 400);
        const err = new Error(`${method} ${path} -> ${r.status}: ${msg}`);
        err.status = r.status;
        throw err;
      }
      const eid = r.headers.get('OData-EntityId') || '';
      const m = eid.match(/\(([0-9a-fA-F-]{36})\)\s*$/);
      return { status: r.status, json, id: m ? m[1] : null };
    }
    throw new Error(`Gave up after retries: ${method} ${path}`);
  }
  async function get(path) {
    try { return (await req('GET', path)).json; }
    catch (e) { if (e.status === 404) return null; throw e; }
  }
  async function getAll(path) {
    let out = [];
    let next = path;
    while (next) {
      const page = (await req('GET', next, undefined, { Prefer: 'odata.maxpagesize=5000,odata.include-annotations="*"' })).json;
      out = out.concat(page.value || []);
      next = page['@odata.nextLink'] ? page['@odata.nextLink'].replace(/^https:\/\/[^/]+/, '') : null;
    }
    return out;
  }
  const post = (p, b, h) => req('POST', p, b, h);
  const patch = (p, b, h) => req('PATCH', p, b, h);

  // ---------------------------------------------------------------- pure logic (unit tested)
  const logic = {
    optionValue(schema, choiceName, optionLabel) {
      const ch = schema.choices.find((c) => c.name === choiceName);
      if (!ch) throw new Error('Unknown choice ' + choiceName);
      const i = ch.options.indexOf(optionLabel);
      if (i < 0) throw new Error(`Unknown option "${optionLabel}" in ${choiceName}`);
      return schema.publisher.optionvalueprefix * 10000 + i;
    },
    primaryKey(table) { return table + 'id'; },
    relationshipName(l) {
      const s = (n) => n.replace(/^cfr_/, '');
      return `cfr_${s(l.target)}_${s(l.table)}_${s(l.name)}`.slice(0, 100);
    },
    outwardPostcode(pc) {
      if (!pc) return '';
      const p = String(pc).trim().toUpperCase().replace(/\s+/g, ' ');
      if (p.includes(' ')) return p.split(' ')[0];
      return p.length > 3 ? p.slice(0, -3) : p;
    },
    redact(donorTypeLabel, name, postcode) {
      // BR-15: individuals' addresses are never published; only the outward code.
      if (donorTypeLabel === 'Individual') return { name, postcode: logic.outwardPostcode(postcode) };
      return { name, postcode: (postcode || '').toUpperCase() };
    },
    daysBetween(a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / 864e5); },
    addDays(d, n) { return new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10); },
    // 0 = nothing due, 1 = pre-due reminder, 2 = late, 3 = escalate to enforcement
    reminderStage(today, due, daysBefore, daysAfter) {
      if (!due) return 0;
      const d = logic.daysBetween(today, due); // positive = days until due
      if (-d >= daysAfter) return 3;
      if (d < 0) return 2;
      if (d <= daysBefore) return 1;
      return 0;
    },
    toCsv(rows, columns) {
      const q = (v) => {
        const s = v === null || v === undefined ? '' : String(v);
        return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      };
      return [columns.join(',')].concat(rows.map((r) => columns.map((c) => q(r[c])).join(','))).join('\n') + '\n';
    },
  };

  // ---------------------------------------------------------------- metadata helpers
  function solutionHeader(schema) { return { 'MSCRM.SolutionUniqueName': schema.solution.uniquename }; }

  function columnPayload(c) {
    const base = {
      SchemaName: c.name,
      DisplayName: label(c.label),
      Description: label(c.description || c.label),
      RequiredLevel: { Value: c.required ? 'ApplicationRequired' : 'None' },
    };
    switch (c.type) {
      case 'string':
        return Object.assign(base, { '@odata.type': 'Microsoft.Dynamics.CRM.StringAttributeMetadata', MaxLength: c.maxLength || 100, FormatName: { Value: 'Text' } },
          c.autonumber ? { AutoNumberFormat: c.autonumber, RequiredLevel: { Value: 'None' } } : {}, c.secured ? { IsSecured: true } : {});
      case 'memo':
        return Object.assign(base, { '@odata.type': 'Microsoft.Dynamics.CRM.MemoAttributeMetadata', Format: 'TextArea', MaxLength: c.maxLength || 4000 }, c.secured ? { IsSecured: true } : {});
      case 'money':
        return Object.assign(base, { '@odata.type': 'Microsoft.Dynamics.CRM.MoneyAttributeMetadata', PrecisionSource: 2, MinValue: 0, MaxValue: 1000000000 });
      case 'decimal':
        return Object.assign(base, { '@odata.type': 'Microsoft.Dynamics.CRM.DecimalAttributeMetadata', Precision: 2, MinValue: c.min ?? 0, MaxValue: c.max ?? 1000000000 });
      case 'integer':
        return Object.assign(base, { '@odata.type': 'Microsoft.Dynamics.CRM.IntegerAttributeMetadata', Format: 'None', MinValue: c.min ?? 0, MaxValue: c.max ?? 2147483647 });
      case 'date':
        return Object.assign(base, { '@odata.type': 'Microsoft.Dynamics.CRM.DateTimeAttributeMetadata', Format: 'DateOnly', DateTimeBehavior: { Value: 'DateOnly' } });
      case 'boolean':
        return Object.assign(base, {
          '@odata.type': 'Microsoft.Dynamics.CRM.BooleanAttributeMetadata',
          DefaultValue: !!c.default,
          OptionSet: { TrueOption: { Value: 1, Label: label('Yes') }, FalseOption: { Value: 0, Label: label('No') }, OptionSetType: 'Boolean' },
        });
      case 'choice':
        // The bind must use the global choice's MetadataId; ensureColumns fills it in via resolveChoiceIds.
        return Object.assign(base, { '@odata.type': 'Microsoft.Dynamics.CRM.PicklistAttributeMetadata', 'GlobalOptionSet@odata.bind': `/GlobalOptionSetDefinitions(${c.choiceId || '00000000-0000-0000-0000-000000000000'})` });
      default:
        throw new Error('Unsupported column type ' + c.type);
    }
  }

  const entityMetaCache = {};
  async function entityMeta(logicalName, refresh) {
    if (!refresh && entityMetaCache[logicalName]) return entityMetaCache[logicalName];
    const m = await get(`EntityDefinitions(LogicalName='${logicalName}')?$select=LogicalName,SchemaName,EntitySetName,MetadataId,ObjectTypeCode,OwnershipType,PrimaryIdAttribute,PrimaryNameAttribute`);
    if (m) entityMetaCache[logicalName] = m;
    return m;
  }
  async function attributeTypes(logicalName) {
    const rows = await getAll(`EntityDefinitions(LogicalName='${logicalName}')/Attributes?$select=LogicalName,AttributeType,DisplayName`);
    const map = {};
    for (const a of rows) {
      const dl = a.DisplayName && a.DisplayName.UserLocalizedLabel ? a.DisplayName.UserLocalizedLabel.Label : a.LogicalName;
      map[a.LogicalName] = { type: a.AttributeType, label: dl };
    }
    return map;
  }

  // ---------------------------------------------------------------- deploy steps
  async function ensurePublisher(schema) {
    const p = schema.publisher;
    const found = (await get(`publishers?$select=publisherid&$filter=uniquename eq '${esc(p.uniquename)}'`)).value[0];
    if (found) { log('publisher exists'); return found.publisherid; }
    const r = await post('publishers', { uniquename: p.uniquename, friendlyname: p.friendlyname, customizationprefix: p.prefix, customizationoptionvalueprefix: p.optionvalueprefix });
    log('publisher created');
    return r.id;
  }

  async function ensureSolution(schema, publisherId) {
    const s = schema.solution;
    const found = (await get(`solutions?$select=solutionid&$filter=uniquename eq '${esc(s.uniquename)}'`)).value[0];
    if (found) { log('solution exists'); return found.solutionid; }
    const r = await post('solutions', { uniquename: s.uniquename, friendlyname: s.friendlyname, version: s.version, description: s.description, 'publisherid@odata.bind': `/publishers(${publisherId})` });
    log('solution created');
    return r.id;
  }

  async function ensureChoices(schema) {
    for (const ch of schema.choices) {
      const found = await get(`GlobalOptionSetDefinitions(Name='${ch.name}')?$select=Name`);
      if (found) continue;
      await post('GlobalOptionSetDefinitions', {
        '@odata.type': 'Microsoft.Dynamics.CRM.OptionSetMetadata',
        Name: ch.name,
        DisplayName: label(ch.label),
        Description: label(ch.label),
        OptionSetType: 'Picklist',
        IsGlobal: true,
        Options: ch.options.map((o, i) => ({ Value: schema.publisher.optionvalueprefix * 10000 + i, Label: label(o) })),
      }, solutionHeader(schema));
      log('choice created: ' + ch.name);
    }
  }

  async function ensureTables(schema) {
    for (const t of schema.tables) {
      if (await entityMeta(t.name)) { log('table exists: ' + t.name); continue; }
      const primary = Object.assign(columnPayload({ name: t.primary.name, type: 'string', label: t.primary.label, maxLength: 100, required: !t.primary.autonumber, autonumber: t.primary.autonumber }), { IsPrimaryName: true });
      await post('EntityDefinitions', {
        '@odata.type': 'Microsoft.Dynamics.CRM.EntityMetadata',
        SchemaName: t.name,
        DisplayName: label(t.label),
        DisplayCollectionName: label(t.plural),
        Description: label(t.description || t.label),
        OwnershipType: t.ownership,
        IsActivity: false,
        HasActivities: false,
        HasNotes: true,
        Attributes: [primary],
      }, solutionHeader(schema));
      log('table created: ' + t.name);
    }
  }

  const choiceIds = {};
  async function choiceId(name) {
    if (!choiceIds[name]) {
      const m = await get(`GlobalOptionSetDefinitions(Name='${name}')?$select=MetadataId`);
      if (!m) throw new Error('Global choice not found: ' + name);
      choiceIds[name] = m.MetadataId;
    }
    return choiceIds[name];
  }

  async function ensureColumns(schema) {
    const groups = schema.tables.map((t) => ({ table: t.name, columns: t.columns })).concat(schema.extensions);
    for (const g of groups) {
      const existing = await attributeTypes(g.table);
      for (const c of g.columns) {
        if (existing[c.name]) continue;
        const col = c.type === 'choice' ? Object.assign({}, c, { choiceId: await choiceId(c.choice) }) : c;
        await post(`EntityDefinitions(LogicalName='${g.table}')/Attributes`, columnPayload(col), solutionHeader(schema));
        log(`column created: ${g.table}.${c.name}`);
      }
    }
  }

  async function ensureLookups(schema) {
    for (const l of schema.lookups) {
      const name = logic.relationshipName(l);
      const found = await get(`RelationshipDefinitions(SchemaName='${name}')?$select=SchemaName`);
      if (found) continue;
      await post('RelationshipDefinitions', {
        '@odata.type': 'Microsoft.Dynamics.CRM.OneToManyRelationshipMetadata',
        SchemaName: name,
        ReferencedEntity: l.target,
        ReferencedAttribute: logic.primaryKey(l.target),
        ReferencingEntity: l.table,
        CascadeConfiguration: { Assign: 'NoCascade', Delete: 'RemoveLink', Merge: 'NoCascade', Reparent: 'NoCascade', Share: 'NoCascade', Unshare: 'NoCascade' },
        Lookup: {
          AttributeType: 'Lookup',
          AttributeTypeName: { Value: 'LookupType' },
          SchemaName: l.name,
          DisplayName: label(l.label),
          Description: label(l.label),
          RequiredLevel: { Value: l.required ? 'ApplicationRequired' : 'None' },
        },
      }, solutionHeader(schema));
      log(`lookup created: ${l.table}.${l.name} -> ${l.target}`);
    }
  }

  async function addExistingTablesToSolution(schema) {
    for (const t of Array.from(new Set(schema.extensions.map((e) => e.table)))) {
      const m = await entityMeta(t);
      await post('AddSolutionComponent', { ComponentId: m.MetadataId, ComponentType: 1, SolutionUniqueName: schema.solution.uniquename, AddRequiredComponents: false, DoNotIncludeSubcomponents: true });
    }
    log('standard tables added to solution');
  }

  async function publishAll() {
    log('publishing customisations (can take a minute)...');
    await post('PublishAllXml', {});
    log('published');
  }

  // ---------------------------------------------------------------- forms and views
  const CLASS = {
    String: '{4273EDBD-AC1D-40d3-9FB2-095C621B552D}',
    Memo: '{E0DECE4B-6FC8-4a8f-A065-082708572369}',
    Money: '{533B9E00-756B-4312-95A0-DC888637AC78}',
    Decimal: '{C3EFE0C3-0EC6-42be-8349-CBD9079DFD8E}',
    Integer: '{C6D124CA-7EDA-4a60-AEA9-7FB8D318B68F}',
    DateTime: '{5B773807-9FB2-42db-97C3-7A91EFF8ADFF}',
    Boolean: '{67FAC785-CD58-4f9f-ABB3-4B7DDC6ED5ED}',
    Picklist: '{3EF39988-22BB-4f0b-BBBE-64B5A3748AEE}',
    State: '{3EF39988-22BB-4f0b-BBBE-64B5A3748AEE}',
    Status: '{3EF39988-22BB-4f0b-BBBE-64B5A3748AEE}',
    Lookup: '{270BD3DB-D9AF-4782-9025-509E298DEC0A}',
    Customer: '{270BD3DB-D9AF-4782-9025-509E298DEC0A}',
    Owner: '{270BD3DB-D9AF-4782-9025-509E298DEC0A}',
    Subgrid: '{E7A81278-8635-4d9e-8D4D-59480B391C5B}',
  };

  function fieldCell(field, attrs) {
    const a = attrs[field];
    if (!a) return '';
    const cls = CLASS[a.type] || CLASS.String;
    return `<row><cell id="${guid()}"><labels><label description="${xmlEsc(a.label)}" languagecode="${LANG}"/></labels>` +
      `<control id="${field}" classid="${cls}" datafieldname="${field}" disabled="false"/></cell></row>`;
  }
  function section(name, title, rowsXml) {
    return `<section name="${name}" showlabel="true" showbar="false" id="${guid()}" IsUserDefined="0" columns="1" layout="varwidth">` +
      `<labels><label description="${xmlEsc(title)}" languagecode="${LANG}"/></labels><rows>${rowsXml}</rows></section>`;
  }
  function subgridRows(sg, viewId) {
    let x = `<row><cell id="${guid()}" rowspan="6" colspan="1" showlabel="true"><labels><label description="${xmlEsc(sg.label)}" languagecode="${LANG}"/></labels>` +
      `<control id="sg_${sg.related}" classid="${CLASS.Subgrid}" indicationOfSubgrid="true"><parameters>` +
      `<ViewId>{${viewId}}</ViewId><IsUserView>false</IsUserView><RelationshipName>${logic.relationshipName({ table: sg.related, name: sg.lookup, target: sg.table })}</RelationshipName>` +
      `<TargetEntityType>${sg.related}</TargetEntityType><AutoExpand>Fixed</AutoExpand><EnableQuickFind>false</EnableQuickFind>` +
      `<EnableViewPicker>false</EnableViewPicker><EnableJumpBar>false</EnableJumpBar><ChartGridMode>Grid</ChartGridMode><VisualizationId/>` +
      `<IsUserChart>false</IsUserChart><EnableChartPicker>false</EnableChartPicker><RecordsPerPage>10</RecordsPerPage></parameters></control></cell></row>`;
    for (let i = 0; i < 5; i++) x += '<row/>';
    return x;
  }
  function formXml(fields, attrs, subgrids) {
    const details = section('sec_details', 'Details', fields.map((f) => fieldCell(f, attrs)).join(''));
    const grids = (subgrids || []).map((s, i) => section('sec_grid_' + i, s.sg.label, subgridRows(s.sg, s.viewId))).join('');
    return `<form><tabs><tab name="tab_general" id="${guid()}" IsUserDefined="0" verticallayout="true" showlabel="true" expanded="true">` +
      `<labels><label description="General" languagecode="${LANG}"/></labels><columns><column width="100%"><sections>${details}${grids}</sections></column></columns></tab></tabs></form>`;
  }
  function tableFields(schema, table) {
    const t = schema.tables.find((x) => x.name === table);
    const lookups = schema.lookups.filter((l) => l.table === table).map((l) => l.name);
    return [t.primary.name].concat(lookups, t.columns.map((c) => c.name), t.ownership === 'UserOwned' ? ['ownerid'] : []);
  }
  async function defaultViewId(table) {
    const v = (await get(`savedqueries?$select=savedqueryid&$filter=returnedtypecode eq '${table}' and querytype eq 0 and isdefault eq true`)).value[0];
    return v ? v.savedqueryid : null;
  }

  async function ensureViews(schema) {
    for (const t of schema.tables) {
      const m = await entityMeta(t.name);
      const view = (await get(`savedqueries?$select=savedqueryid,name&$filter=returnedtypecode eq '${t.name}' and querytype eq 0 and isdefault eq true`)).value[0];
      if (!view) continue;
      const cols = t.viewColumns || [t.primary.name].concat(schema.lookups.filter((l) => l.table === t.name).slice(0, 2).map((l) => l.name), t.columns.slice(0, 5).map((c) => c.name));
      const layout = `<grid name="resultset" object="${m.ObjectTypeCode}" jump="${t.primary.name}" select="1" icon="1" preview="1"><row name="result" id="${m.PrimaryIdAttribute}">` +
        cols.map((c) => `<cell name="${c}" width="${c === t.primary.name ? 200 : 150}"/>`).join('') + '</row></grid>';
      const fetch = `<fetch version="1.0" mapping="logical"><entity name="${t.name}">` + cols.map((c) => `<attribute name="${c}"/>`).join('') +
        `<attribute name="${m.PrimaryIdAttribute}"/><order attribute="${t.primary.name}" descending="true"/><filter type="and"><condition attribute="statecode" operator="eq" value="0"/></filter></entity></fetch>`;
      await patch(`savedqueries(${view.savedqueryid})`, { layoutxml: layout, fetchxml: fetch }, solutionHeader(schema));
    }
    log('default views updated');
  }

  async function ensureForms(schema) {
    const formIds = {};
    for (const t of schema.tables) {
      const attrs = await attributeTypes(t.name);
      const form = (await get(`systemforms?$select=formid,name&$filter=objecttypecode eq '${t.name}' and type eq 2`)).value[0];
      if (!form) { log('no main form for ' + t.name); continue; }
      const sgs = [];
      for (const sg of schema.subgrids.filter((s) => s.table === t.name)) {
        const vid = await defaultViewId(sg.related);
        if (vid) sgs.push({ sg, viewId: vid });
      }
      await patch(`systemforms(${form.formid})`, { formxml: formXml(tableFields(schema, t.name), attrs, sgs) }, solutionHeader(schema));
      formIds[t.name] = form.formid;
    }
    for (const cf of schema.customForms) {
      const attrs = await attributeTypes(cf.table);
      const xml = formXml(cf.fields, attrs, []);
      const existing = (await get(`systemforms?$select=formid&$filter=objecttypecode eq '${cf.table}' and type eq 2 and name eq '${esc(cf.name)}'`)).value[0];
      if (existing) {
        await patch(`systemforms(${existing.formid})`, { formxml: xml }, solutionHeader(schema));
        formIds[cf.table] = existing.formid;
      } else {
        const r = await post('systemforms', { name: cf.name, objecttypecode: cf.table, type: 2, formxml: xml, description: 'Campaign Finance Hub form' }, solutionHeader(schema));
        formIds[cf.table] = r.id;
      }
    }
    log('forms updated');
    return formIds;
  }

  // ---------------------------------------------------------------- app
  function sitemapXml(app) {
    const t = (s) => `<Titles><Title LCID="${LANG}" Title="${xmlEsc(s)}"/></Titles>`;
    return '<SiteMap IntroducedVersion="7.0.0.0">' + app.areas.map((a) =>
      `<Area Id="cfr_${a.id}" ShowGroups="true">${t(a.title)}` + a.groups.map((g) =>
        `<Group Id="cfr_${g.id}" IsProfile="false">${t(g.title)}` + g.tables.map((tb) =>
          `<SubArea Id="cfr_sub_${tb}" Entity="${tb}"/>`).join('') + '</Group>').join('') + '</Area>').join('') + '</SiteMap>';
  }

  async function ensureApp(schema, formIds) {
    const app = schema.app;
    let sitemap = (await get(`sitemaps?$select=sitemapid&$filter=sitemapnameunique eq '${esc(app.uniquename)}'`)).value[0];
    let sitemapId;
    if (sitemap) {
      sitemapId = sitemap.sitemapid;
      await patch(`sitemaps(${sitemapId})`, { sitemapxml: sitemapXml(app) }, solutionHeader(schema));
    } else {
      sitemapId = (await post('sitemaps', { sitemapname: app.name, sitemapnameunique: app.uniquename, sitemapxml: sitemapXml(app), isappaware: true }, solutionHeader(schema))).id;
    }
    let mod = (await get(`appmodules?$select=appmoduleid&$filter=uniquename eq '${esc(app.uniquename)}'`)).value[0];
    let appId = mod ? mod.appmoduleid : null;
    if (!appId) {
      appId = (await post('appmodules', { name: app.name, uniquename: app.uniquename, description: app.description, webresourceid: DEFAULT_APP_ICON, clienttype: 4 }, solutionHeader(schema))).id;
      log('app created');
    } else {
      await patch(`appmodules(${appId})`, { clienttype: 4 }); // 4 = Unified Interface
    }
    const tables = Array.from(new Set(app.areas.flatMap((a) => a.groups.flatMap((g) => g.tables))));
    const components = [{ '@odata.type': 'Microsoft.Dynamics.CRM.sitemap', sitemapid: sitemapId }];
    for (const tb of tables) components.push({ '@odata.type': 'Microsoft.Dynamics.CRM.entity', entityid: (await entityMeta(tb)).MetadataId });
    for (const cf of schema.customForms) if (formIds[cf.table]) components.push({ '@odata.type': 'Microsoft.Dynamics.CRM.systemform', formid: formIds[cf.table] });
    await post('AddAppComponents', { AppId: appId, Components: components });
    const v = (await req('GET', `ValidateApp(AppModuleId=${appId})`)).json;
    const issues = (v.AppValidationResponse && v.AppValidationResponse.ValidationIssueList) || [];
    issues.forEach((i) => log(`app validation ${i.ErrorType}: ${i.Message}`));
    await post('PublishXml', { ParameterXml: `<importexportxml><appmodules><appmodule>${appId}</appmodule></appmodules><sitemaps><sitemap>${sitemapId}</sitemap></sitemaps></importexportxml>` });
    log('app published: ' + appId);
    return appId;
  }

  // ---------------------------------------------------------------- security
  const PROFILES = {
    read: { Read: 'Global', Append: 'Global', AppendTo: 'Global' },
    edit: { Create: 'Local', Read: 'Global', Write: 'Local', Append: 'Global', AppendTo: 'Global', Assign: 'Local', Share: 'Local' },
    full: { Create: 'Global', Read: 'Global', Write: 'Global', Delete: 'Global', Append: 'Global', AppendTo: 'Global', Assign: 'Global', Share: 'Global' },
  };
  async function rootBusinessUnit() {
    return (await get('businessunits?$select=businessunitid&$filter=_parentbusinessunitid_value eq null')).value[0].businessunitid;
  }
  async function ensureRoles(schema, appId) {
    const bu = await rootBusinessUnit();
    const roleIds = {};
    for (const role of schema.roles) {
      let r = (await get(`roles?$select=roleid&$filter=name eq '${esc(role.name)}' and _businessunitid_value eq ${bu}`)).value[0];
      let roleId = r ? r.roleid : (await post('roles', { name: role.name, 'businessunitid@odata.bind': `/businessunits(${bu})` }, solutionHeader(schema))).id;
      roleIds[role.name] = roleId;
      const wanted = [];
      for (const [table, profile] of Object.entries(role.tables)) {
        const m = await entityMeta(table);
        const orgOwned = m.OwnershipType === 'OrganizationOwned';
        for (const [action, depth] of Object.entries(PROFILES[profile])) {
          if (orgOwned && (action === 'Assign' || action === 'Share')) continue;
          wanted.push({ name: `prv${action}${m.SchemaName}`, depth: orgOwned ? 'Global' : depth });
        }
      }
      const privs = [];
      for (let i = 0; i < wanted.length; i += 25) {
        const chunk = wanted.slice(i, i + 25);
        const filter = chunk.map((w) => `name eq '${w.name}'`).join(' or ');
        const found = (await get(`privileges?$select=privilegeid,name&$filter=${encodeURIComponent(filter)}`)).value;
        for (const f of found) privs.push({ Depth: chunk.find((w) => w.name === f.name).depth, PrivilegeId: f.privilegeid, BusinessUnitId: bu });
      }
      await post(`roles(${roleId})/Microsoft.Dynamics.CRM.AddPrivilegesRole`, { Privileges: privs });
      if (appId) {
        try {
          await post(`appmodules(${appId})/appmoduleroles_association/$ref`, { '@odata.id': `${cfg.baseUrl || location.origin}${API}roles(${roleId})` });
        } catch (e) { if (!/duplicate|already/i.test(e.message)) log('app-role link: ' + e.message); }
      }
      log(`role ready: ${role.name} (${privs.length} privileges)`);
    }
    return roleIds;
  }
  async function ensureFieldSecurity(schema) {
    for (const p of schema.fieldSecurity) {
      let prof = (await get(`fieldsecurityprofiles?$select=fieldsecurityprofileid&$filter=name eq '${esc(p.name)}'`)).value[0];
      const id = prof ? prof.fieldsecurityprofileid : (await post('fieldsecurityprofiles', { name: p.name, description: 'Campaign Finance Hub secured fields' }, solutionHeader(schema))).id;
      for (const f of p.fields) {
        const ex = (await get(`fieldpermissions?$select=fieldpermissionid&$filter=_fieldsecurityprofileid_value eq ${id} and attributelogicalname eq '${f.column}'`)).value[0];
        if (ex) continue;
        await post('fieldpermissions', { entityname: f.table, attributelogicalname: f.column, canread: 4, cancreate: 4, canupdate: 4, 'fieldsecurityprofileid@odata.bind': `/fieldsecurityprofiles(${id})` });
      }
      log('field security profile ready: ' + p.name);
    }
  }

  // ---------------------------------------------------------------- data helpers
  async function setName(table) { return (await entityMeta(table)).EntitySetName; }
  async function findOne(table, filter, select) {
    const set = await setName(table);
    const r = await get(`${set}?$select=${select || (await entityMeta(table)).PrimaryIdAttribute}&$filter=${encodeURIComponent(filter)}&$top=1`);
    return r.value[0] || null;
  }
  async function create(table, body) {
    const set = await setName(table);
    return (await post(set, body)).id;
  }
  async function upsertByName(table, nameAttr, name, body) {
    const m = await entityMeta(table);
    const ex = await findOne(table, `${nameAttr} eq '${esc(name)}'`);
    if (ex) return ex[m.PrimaryIdAttribute];
    return create(table, Object.assign({ [nameAttr]: name }, body));
  }
  const bind = async (table, id) => `/${await setName(table)}(${id})`;

  // ---------------------------------------------------------------- seed
  const RULES = [
    ['MIN_DONATION_VALUE', 500, 'A donation counts only above this value (BR-01).'],
    ['CENTRAL_REPORTING_THRESHOLD', 11000, 'Central party reporting threshold per donor per calendar year (BR-02).'],
    ['AU_REPORTING_THRESHOLD', 2200, 'Accounting unit reporting threshold (BR-03).'],
    ['IMPERMISSIBLE_RETURN_DAYS', 30, 'Days to return an impermissible donation (BR-07).'],
    ['QUARTERLY_DUE_DAYS', 30, 'Days after quarter end that a report is due (BR-08).'],
    ['SPEND_RETURN_DAYS_LOW', 90, 'Days after polling for spending returns up to the high threshold (BR-09).'],
    ['SPEND_RETURN_DAYS_HIGH', 180, 'Days after polling for spending returns above the high threshold (BR-09).'],
    ['SPEND_RETURN_HIGH_THRESHOLD', 250000, 'Spending total above which the longer deadline applies (BR-09).'],
    ['SPEND_WARNING_PERCENT', 90, 'Warn at this percentage of the spending limit (BR-10).'],
    ['SANCTION_APPROVAL_THRESHOLD', 1000, 'Sanctions above this amount need manager approval (BR-16).'],
    ['REMINDER_DAYS_BEFORE', 7, 'Days before the due date to send a reminder.'],
    ['REMINDER_DAYS_AFTER', 14, 'Days after the due date to escalate to enforcement.'],
    ['SANCTION_PAYMENT_DAYS', 28, 'Days to pay a sanction after it is issued.'],
  ];

  async function seedReference(schema) {
    const ov = (c, o) => logic.optionValue(schema, c, o);
    for (const [key, value, desc] of RULES) {
      await upsertByName('cfr_ruleconfiguration', 'cfr_name', key, { cfr_value: value, cfr_effectivefrom: '2020-01-01', cfr_description: desc });
    }
    const reg = [
      ['Alan Pierce', 'Electoral Register', 'NV4 7QT', null, 'Active'],
      ['Priya Shah', 'Electoral Register', 'NV1 2AA', null, 'Active'],
      ['Harbour Holdings Ltd', 'Company Register', null, '01234567', 'Active'],
      ['Old Mill Trading Ltd', 'Company Register', null, '09876543', 'Dissolved'],
    ];
    for (const [name, type, pc, co, st] of reg) {
      await upsertByName('cfr_registerentry', 'cfr_name', name, { cfr_registertype: ov('cfr_registertype', type), cfr_postcode: pc, cfr_companynumber: co, cfr_registerstatus: ov('cfr_registerstatus', st) });
    }
    const periods = [['2026 Q1', '2026-01-01', '2026-03-31'], ['2026 Q2', '2026-04-01', '2026-06-30'], ['2026 Q3', '2026-07-01', '2026-09-30'], ['2026 Q4', '2026-10-01', '2026-12-31']];
    for (const [n, s, e] of periods) {
      await upsertByName('cfr_reportingperiod', 'cfr_name', n, { cfr_periodtype: ov('cfr_periodtype', 'Quarterly'), cfr_startdate: s, cfr_enddate: e, cfr_duedate: logic.addDays(e, 30) });
    }
    await upsertByName('cfr_election', 'cfr_name', 'Northvale Mayoral Election 2026', { cfr_electiontype: ov('cfr_electiontype', 'Mayoral'), cfr_pollingdate: '2026-05-07', cfr_regulatedperiodstart: '2026-01-07', cfr_spendinglimit: 50000 });
    log('reference data seeded');
  }

  async function seedTestData(schema) {
    const ov = (c, o) => logic.optionValue(schema, c, o);
    const party = (name, type) => ({ cfr_entitytype: ov('cfr_entitytype', type), cfr_registrationstatus: ov('cfr_registrationstatus', 'Registered'), cfr_registereddate: '2025-06-01' });
    const ftp = await upsertByName('account', 'name', 'Forward Together Party', party('Forward Together Party', 'Registered Party'));
    await upsertByName('account', 'name', 'Green Valley Independents', party('x', 'Registered Party'));
    await upsertByName('account', 'name', 'Forward Together Northvale', Object.assign(party('x', 'Accounting Unit'), { 'parentaccountid@odata.bind': await bind('account', ftp) }));
    const cra = await upsertByName('account', 'name', 'Clean Rivers Alliance', party('x', 'Non-party Campaigner'));

    const contact = async (first, last) => {
      const ex = await findOne('contact', `firstname eq '${esc(first)}' and lastname eq '${esc(last)}'`);
      return ex ? ex.contactid : create('contact', { firstname: first, lastname: last, cfr_electoralregisterverified: true });
    };
    const priya = await contact('Priya', 'Shah');
    const tom = await contact('Tom', 'Reilly');
    const appoint = async (name, acc, con, role) => upsertByName('cfr_officerappointment', 'cfr_name', name, {
      cfr_role: ov('cfr_officerrole', role), cfr_startdate: '2025-06-01', cfr_isactive: true,
      'cfr_entityid@odata.bind': await bind('account', acc), 'cfr_contactid@odata.bind': await bind('contact', con),
    });
    await appoint('Priya Shah - Treasurer - Forward Together Party', ftp, priya, 'Treasurer');
    await appoint('Tom Reilly - Delegate - Forward Together Party', ftp, tom, 'Delegate');

    const donors = [
      ['Alan Pierce', 'Individual', '12 Mill Lane, Northvale', 'NV4 7QT', null],
      ['Maria Kent', 'Individual', '3 Station Road, Northvale', 'NV2 1AB', null],
      ['Harbour Holdings Ltd', 'Company', '1 Quay Street, Northvale', 'NV9 3HH', '01234567'],
      ['Old Mill Trading Ltd', 'Company', 'Unit 4, Old Mill, Northvale', 'NV7 5OM', '09876543'],
    ];
    for (const [n, t, a, pc, co] of donors) {
      await upsertByName('cfr_donor', 'cfr_name', n, { cfr_donortype: ov('cfr_donortype', t), cfr_addressline: a, cfr_postcode: pc, cfr_companynumber: co, cfr_permissibilitystatus: ov('cfr_permissibilityresult', 'Not Checked') });
    }
    const q1 = await findOne('cfr_reportingperiod', "cfr_name eq '2026 Q1'");
    const q2 = await findOne('cfr_reportingperiod', "cfr_name eq '2026 Q2'");
    const el = await findOne('cfr_election', "cfr_name eq 'Northvale Mayoral Election 2026'");
    const returns = [
      { key: 'FTP-2026-Q1', acc: ftp, type: 'Donation Report', period: q1.cfr_reportingperiodid, due: '2026-04-30' },
      { key: 'FTP-2026-Q2', acc: ftp, type: 'Donation Report', period: q2.cfr_reportingperiodid, due: '2026-07-30' },
      { key: 'CRA-2026-MAYORAL', acc: cra, type: 'Spending Return', election: el.cfr_electionid, due: '2026-08-05' },
    ];
    for (const r of returns) {
      const filter = `_cfr_entityid_value eq ${r.acc} and cfr_returntype eq ${ov('cfr_returntype', r.type)}` +
        (r.period ? ` and _cfr_reportingperiodid_value eq ${r.period}` : ` and _cfr_electionid_value eq ${r.election}`);
      if (await findOne('cfr_return', filter)) continue;
      const body = { cfr_returntype: ov('cfr_returntype', r.type), cfr_returnstatus: ov('cfr_returnstatus', 'Draft'), cfr_duedate: r.due, cfr_version: 1, 'cfr_entityid@odata.bind': await bind('account', r.acc) };
      if (r.period) body['cfr_reportingperiodid@odata.bind'] = await bind('cfr_reportingperiod', r.period);
      if (r.election) body['cfr_electionid@odata.bind'] = await bind('cfr_election', r.election);
      await create('cfr_return', body);
    }
    log('test data seeded');
  }

  // Creates one donation so the aggregation scenario (TC-214) can be run by hand.
  async function seedSampleDonation(schema) {
    const ov = (c, o) => logic.optionValue(schema, c, o);
    const ftp = (await findOne('account', "name eq 'Forward Together Party'")).accountid;
    const q1 = (await findOne('cfr_reportingperiod', "cfr_name eq '2026 Q1'")).cfr_reportingperiodid;
    const ret = await findOne('cfr_return', `_cfr_entityid_value eq ${ftp} and _cfr_reportingperiodid_value eq ${q1}`);
    const donor = (await findOne('cfr_donor', "cfr_name eq 'Harbour Holdings Ltd'")).cfr_donorid;
    if (await findOne('cfr_donation', `_cfr_returnid_value eq ${ret.cfr_returnid} and _cfr_donorid_value eq ${donor}`)) { log('sample donation exists'); return; }
    await create('cfr_donation', {
      cfr_value: 6000, cfr_receiveddate: '2026-02-10', cfr_accepteddate: '2026-02-12', cfr_nature: ov('cfr_donationnature', 'Cash'),
      'cfr_returnid@odata.bind': await bind('cfr_return', ret.cfr_returnid), 'cfr_donorid@odata.bind': await bind('cfr_donor', donor),
    });
    log('sample donation created');
  }

  // ---------------------------------------------------------------- plugins
  async function sha256Hex(bytes) {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const h = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    return require('crypto').createHash('sha256').update(Buffer.from(bytes)).digest('hex');
  }
  function toBase64(bytes) {
    if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
    let s = '';
    const u = new Uint8Array(bytes);
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(s);
  }

  /**
   * manifest = plugins/registration.json; assemblyBytes = ArrayBuffer of Cfh.Plugins.dll
   */
  async function registerPlugins(schema, manifest, assemblyBytes) {
    const content = toBase64(assemblyBytes);
    const a = manifest.assembly;
    let asm = (await get(`pluginassemblies?$select=pluginassemblyid&$filter=name eq '${esc(a.name)}'`)).value[0];
    let asmId;
    if (asm) {
      asmId = asm.pluginassemblyid;
      await patch(`pluginassemblies(${asmId})`, { content, version: a.version });
      log('plugin assembly updated');
    } else {
      asmId = (await post('pluginassemblies', {
        name: a.name, content, isolationmode: 2, sourcetype: 0, culture: 'neutral', version: a.version, publickeytoken: a.publicKeyToken,
      }, solutionHeader(schema))).id;
      log('plugin assembly registered');
    }
    const types = {};
    for (const t of manifest.types) {
      let pt = (await get(`plugintypes?$select=plugintypeid&$filter=typename eq '${t}' and _pluginassemblyid_value eq ${asmId}`)).value[0];
      types[t] = pt ? pt.plugintypeid : (await post('plugintypes', { typename: t, name: t, friendlyname: t.split('.').pop(), 'pluginassemblyid@odata.bind': `/pluginassemblies(${asmId})` })).id;
    }
    const msgIds = {};
    for (const s of manifest.steps) {
      if (!msgIds[s.message]) msgIds[s.message] = (await get(`sdkmessages?$select=sdkmessageid&$filter=name eq '${s.message}'`)).value[0].sdkmessageid;
      const filter = (await get(`sdkmessagefilters?$select=sdkmessagefilterid&$filter=primaryobjecttypecode eq '${s.table}' and _sdkmessageid_value eq ${msgIds[s.message]}`)).value[0];
      const name = `${s.type.split('.').pop()}: ${s.message} of ${s.table} (${s.stage === 20 ? 'Pre' : 'Post'}${s.mode === 1 ? ', async' : ''})`;
      const body = {
        name, mode: s.mode || 0, rank: s.rank || 1, stage: s.stage, supporteddeployment: 0, asyncautodelete: s.mode === 1,
        filteringattributes: s.filteringAttributes || null,
        'sdkmessageid@odata.bind': `/sdkmessages(${msgIds[s.message]})`,
        'eventhandler_plugintype@odata.bind': `/plugintypes(${types[s.type]})`,
        'sdkmessagefilterid@odata.bind': `/sdkmessagefilters(${filter.sdkmessagefilterid})`,
      };
      let step = (await get(`sdkmessageprocessingsteps?$select=sdkmessageprocessingstepid&$filter=name eq '${esc(name)}'`)).value[0];
      let stepId;
      if (step) { stepId = step.sdkmessageprocessingstepid; await patch(`sdkmessageprocessingsteps(${stepId})`, body); }
      else stepId = (await post('sdkmessageprocessingsteps', body, solutionHeader(schema))).id;
      if (s.preImage) {
        const img = (await get(`sdkmessageprocessingstepimages?$select=sdkmessageprocessingstepimageid&$filter=_sdkmessageprocessingstepid_value eq ${stepId}`)).value[0];
        if (!img) {
          await post('sdkmessageprocessingstepimages', {
            name: 'PreImage', entityalias: 'PreImage', imagetype: 0, messagepropertyname: 'Target',
            'sdkmessageprocessingstepid@odata.bind': `/sdkmessageprocessingsteps(${stepId})`,
          });
        }
      }
      log('step ready: ' + name);
    }
    return asmId;
  }

  // ---------------------------------------------------------------- jobs
  async function getRule(key, fallback) {
    const r = await findOne('cfr_ruleconfiguration', `cfr_name eq '${key}' and statecode eq 0`, 'cfr_value');
    return r ? Number(r.cfr_value) : fallback;
  }
  async function addNote(table, id, subject, text) {
    const set = await setName(table);
    await post('annotations', { subject, notetext: text, [`objectid_${table}@odata.bind`]: `/${set}(${id})` });
  }
  async function openCase(schema, { title, category, accountId, returnId, donationId, description }) {
    const ov = (c, o) => logic.optionValue(schema, c, o);
    const body = {
      title, description, cfr_casecategory: ov('cfr_casecategory', category),
      'customerid_account@odata.bind': `/accounts(${accountId})`,
    };
    if (returnId) body['cfr_returnid@odata.bind'] = await bind('cfr_return', returnId);
    if (donationId) body['cfr_donationid@odata.bind'] = await bind('cfr_donation', donationId);
    return create('incident', body);
  }

  async function runLateReturns(schema, today) {
    today = today || new Date().toISOString().slice(0, 10);
    const ov = (c, o) => logic.optionValue(schema, c, o);
    const before = await getRule('REMINDER_DAYS_BEFORE', 7);
    const after = await getRule('REMINDER_DAYS_AFTER', 14);
    const set = await setName('cfr_return');
    const rows = await getAll(`${set}?$select=cfr_returnid,cfr_name,cfr_duedate,cfr_reminderstage,_cfr_entityid_value&$filter=cfr_returnstatus eq ${ov('cfr_returnstatus', 'Draft')} and cfr_duedate ne null`);
    const summary = { checked: rows.length, reminders: 0, late: 0, escalated: 0 };
    for (const r of rows) {
      const stage = logic.reminderStage(today, r.cfr_duedate, before, after);
      const current = r.cfr_reminderstage || 0;
      if (stage <= current) continue;
      const acc = r._cfr_entityid_value;
      if (stage >= 1 && current < 1) {
        await addNote('cfr_return', r.cfr_returnid, 'Reminder sent', `Return ${r.cfr_name} is due on ${r.cfr_duedate}.`);
        summary.reminders++;
      }
      if (stage >= 2 && current < 2) {
        await openCase(schema, { title: `Late submission: ${r.cfr_name}`, category: 'Late Submission', accountId: acc, returnId: r.cfr_returnid, description: `Return was due on ${r.cfr_duedate} and has not been submitted.` });
        summary.late++;
      }
      if (stage >= 3) {
        await openCase(schema, { title: `Enforcement: ${r.cfr_name} still outstanding`, category: 'Investigation', accountId: acc, returnId: r.cfr_returnid, description: `Return still outstanding ${after} days after its due date (${r.cfr_duedate}).` });
        summary.escalated++;
      }
      await patch(`${set}(${r.cfr_returnid})`, { cfr_reminderstage: stage, cfr_lastreminderdate: today, cfr_islate: stage >= 2 });
    }
    log('late returns: ' + JSON.stringify(summary));
    return summary;
  }

  async function preparePublication(schema, today) {
    today = today || new Date().toISOString().slice(0, 10);
    const ov = (c, o) => logic.optionValue(schema, c, o);
    const accepted = [ov('cfr_returnstatus', 'Accepted'), ov('cfr_returnstatus', 'Accepted with Amendments')];
    const retSet = await setName('cfr_return');
    const returns = await getAll(`${retSet}?$select=cfr_returnid,_cfr_entityid_value&$filter=cfr_returnstatus eq ${accepted[0]} or cfr_returnstatus eq ${accepted[1]}`);
    const already = new Set((await getAll(`${await setName('cfr_publicationrecord')}?$select=cfr_sourceid`)).map((x) => x.cfr_sourceid));
    const donorTypes = schema.choices.find((c) => c.name === 'cfr_donortype').options;
    const records = [];
    for (const r of returns) {
      const acc = await get(`accounts(${r._cfr_entityid_value})?$select=name,cfr_registrationnumber`);
      const dons = await getAll(`${await setName('cfr_donation')}?$select=cfr_donationid,cfr_value,cfr_receiveddate&$expand=cfr_donorid($select=cfr_name,cfr_postcode,cfr_donortype)&$filter=_cfr_returnid_value eq ${r.cfr_returnid} and cfr_isreportable eq true`);
      for (const d of dons) {
        if (already.has(d.cfr_donationid)) continue;
        const donor = d.cfr_donorid || {};
        const typeLabel = donorTypes[(donor.cfr_donortype || 0) - schema.publisher.optionvalueprefix * 10000] || 'Other';
        const red = logic.redact(typeLabel, donor.cfr_name, donor.cfr_postcode);
        records.push({ type: 'Donation', id: d.cfr_donationid, acc, name: red.name, postcode: red.postcode, donorType: typeLabel, value: d.cfr_value, date: d.cfr_receiveddate });
      }
      const loans = await getAll(`${await setName('cfr_loan')}?$select=cfr_loanid,cfr_amount,cfr_startdate&$expand=cfr_lenderid($select=cfr_name,cfr_postcode,cfr_donortype)&$filter=_cfr_returnid_value eq ${r.cfr_returnid}`);
      for (const l of loans) {
        if (already.has(l.cfr_loanid)) continue;
        const lender = l.cfr_lenderid || {};
        const typeLabel = donorTypes[(lender.cfr_donortype || 0) - schema.publisher.optionvalueprefix * 10000] || 'Other';
        const red = logic.redact(typeLabel, lender.cfr_name, lender.cfr_postcode);
        records.push({ type: 'Loan', id: l.cfr_loanid, acc, name: red.name, postcode: red.postcode, donorType: typeLabel, value: l.cfr_amount, date: l.cfr_startdate });
      }
      const spend = await getAll(`${await setName('cfr_spenditem')}?$select=cfr_spenditemid,cfr_amount,cfr_supplier,cfr_paiddate&$filter=_cfr_returnid_value eq ${r.cfr_returnid}`);
      for (const s of spend) {
        if (already.has(s.cfr_spenditemid)) continue;
        records.push({ type: 'Spend', id: s.cfr_spenditemid, acc, name: s.cfr_supplier, postcode: '', donorType: 'Supplier', value: s.cfr_amount, date: s.cfr_paiddate });
      }
    }
    if (!records.length) { log('publication: nothing new to publish'); return { batch: null, records: 0 }; }
    const batchId = await create('cfr_publicationbatch', { cfr_batchdate: today, cfr_status: ov('cfr_publicationstatus', 'Pending Approval'), cfr_recordcount: records.length });
    for (const x of records) {
      await create('cfr_publicationrecord', {
        cfr_name: `${x.type} ${x.acc.cfr_registrationnumber || ''} ${x.date || ''}`.trim(),
        cfr_sourcetype: x.type, cfr_sourceid: x.id, cfr_entityname: x.acc.name, cfr_registrationnumber: x.acc.cfr_registrationnumber,
        cfr_publisheddonorname: x.name, cfr_donortypelabel: x.donorType, cfr_publishedpostcode: x.postcode, cfr_value: x.value,
        cfr_transactiondate: x.date, cfr_ispublic: false, cfr_withdrawn: false,
        'cfr_publicationbatchid@odata.bind': await bind('cfr_publicationbatch', batchId),
      });
    }
    log(`publication batch created with ${records.length} records, awaiting approval`);
    return { batch: batchId, records: records.length };
  }

  async function releasePublication(schema) {
    const ov = (c, o) => logic.optionValue(schema, c, o);
    const bSet = await setName('cfr_publicationbatch');
    const rSet = await setName('cfr_publicationrecord');
    const batches = await getAll(`${bSet}?$select=cfr_publicationbatchid&$filter=cfr_status eq ${ov('cfr_publicationstatus', 'Approved')}`);
    const srcSet = { Donation: await setName('cfr_donation'), Loan: await setName('cfr_loan'), Spend: await setName('cfr_spenditem') };
    for (const b of batches) {
      const recs = await getAll(`${rSet}?$select=cfr_publicationrecordid,cfr_sourcetype,cfr_sourceid&$filter=_cfr_publicationbatchid_value eq ${b.cfr_publicationbatchid}`);
      for (const r of recs) {
        await patch(`${rSet}(${r.cfr_publicationrecordid})`, { cfr_ispublic: true });
        if (srcSet[r.cfr_sourcetype]) await patch(`${srcSet[r.cfr_sourcetype]}(${r.cfr_sourceid})`, { cfr_published: true });
      }
      await patch(`${bSet}(${b.cfr_publicationbatchid})`, { cfr_status: ov('cfr_publicationstatus', 'Published') });
    }
    const pub = await getAll(`${rSet}?$select=cfr_sourcetype,cfr_entityname,cfr_registrationnumber,cfr_publisheddonorname,cfr_donortypelabel,cfr_publishedpostcode,cfr_value,cfr_transactiondate&$filter=cfr_ispublic eq true and cfr_withdrawn ne true`);
    log(`publication: ${batches.length} batch(es) released, ${pub.length} public records`);
    return logic.toCsv(pub, ['cfr_sourcetype', 'cfr_entityname', 'cfr_registrationnumber', 'cfr_publisheddonorname', 'cfr_donortypelabel', 'cfr_publishedpostcode', 'cfr_value', 'cfr_transactiondate']);
  }

  // ---------------------------------------------------------------- orchestration
  async function deploySchema(schema) {
    const pub = await ensurePublisher(schema);
    await ensureSolution(schema, pub);
    await ensureChoices(schema);
    await ensureTables(schema);
    await ensureColumns(schema);
    await ensureLookups(schema);
    await addExistingTablesToSolution(schema);
    await publishAll();
  }
  async function deployUi(schema) {
    await ensureViews(schema);
    const forms = await ensureForms(schema);
    await publishAll();
    return ensureApp(schema, forms);
  }
  async function deploySecurity(schema, appId) {
    await ensureRoles(schema, appId);
    await ensureFieldSecurity(schema);
  }
  async function deployAll(schema) {
    await deploySchema(schema);
    const appId = await deployUi(schema);
    await deploySecurity(schema, appId);
    await seedReference(schema);
    await seedTestData(schema);
    log('deployment complete');
    return appId;
  }

  return {
    configure, logic, req, get, getAll,
    ensurePublisher, ensureSolution, ensureChoices, ensureTables, ensureColumns, ensureLookups, addExistingTablesToSolution, publishAll,
    ensureViews, ensureForms, ensureApp, ensureRoles, ensureFieldSecurity,
    seedReference, seedTestData, seedSampleDonation, registerPlugins,
    runLateReturns, preparePublication, releasePublication,
    deploySchema, deployUi, deploySecurity, deployAll,
    _internal: { columnPayload, formXml, sitemapXml, entityMeta },
  };
});
