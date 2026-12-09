#!/usr/bin/env node
/*
 * Runs the Campaign Finance Hub engine from Node (GitHub Actions or a terminal) using a service principal.
 *
 * Environment variables:
 *   DATAVERSE_URL   e.g. https://orgf22fa3a6.crm11.dynamics.com
 *   AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET   app registration with an application user in Dataverse
 *
 * Usage: node deploy/cli.js <command> [args]
 *   deploy-all | schema | ui | security | seed | seed-sample | plugins
 *   late-returns [YYYY-MM-DD] | publication-prepare | publication-release [out.csv]
 */
const fs = require('fs');
const path = require('path');
const CFH = require('./cfh-engine.js');

const root = path.join(__dirname, '..');
const schema = JSON.parse(fs.readFileSync(path.join(root, 'schema', 'cfh-schema.json'), 'utf8'));

function requireEnv(name) {
  const v = process.env[name];
  if (!v) { console.error(`Missing environment variable ${name}`); process.exit(2); }
  return v;
}

let cached = null;
async function getToken() {
  if (cached && cached.expires > Date.now() + 60000) return cached.token;
  const url = requireEnv('DATAVERSE_URL').replace(/\/$/, '');
  const body = new URLSearchParams({
    client_id: requireEnv('AZURE_CLIENT_ID'),
    client_secret: requireEnv('AZURE_CLIENT_SECRET'),
    scope: url + '/.default',
    grant_type: 'client_credentials',
  });
  const r = await fetch(`https://login.microsoftonline.com/${requireEnv('AZURE_TENANT_ID')}/oauth2/v2.0/token`, { method: 'POST', body });
  const j = await r.json();
  if (!r.ok) throw new Error('Token request failed: ' + (j.error_description || r.status));
  cached = { token: j.access_token, expires: Date.now() + j.expires_in * 1000 };
  return cached.token;
}

async function main() {
  const [cmd, arg] = process.argv.slice(2);
  const known = ['deploy-all', 'schema', 'ui', 'security', 'seed', 'seed-sample', 'plugins', 'late-returns', 'publication-prepare', 'publication-release'];
  if (!known.includes(cmd)) {
    console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(2, 13).join('\n'));
    process.exit(cmd ? 2 : 0);
  }
  CFH.configure({ baseUrl: requireEnv('DATAVERSE_URL').replace(/\/$/, ''), getToken });
  switch (cmd) {
    case 'deploy-all': await CFH.deployAll(schema); break;
    case 'schema': await CFH.deploySchema(schema); break;
    case 'ui': await CFH.deployUi(schema); break;
    case 'security': {
      const app = await CFH.get(`appmodules?$select=appmoduleid&$filter=uniquename eq '${schema.app.uniquename}'`);
      await CFH.deploySecurity(schema, app.value[0] && app.value[0].appmoduleid);
      break;
    }
    case 'seed': await CFH.seedReference(schema); await CFH.seedTestData(schema); break;
    case 'seed-sample': await CFH.seedSampleDonation(schema); break;
    case 'plugins': {
      const manifest = JSON.parse(fs.readFileSync(path.join(root, 'plugins', 'registration.json'), 'utf8'));
      const dll = fs.readFileSync(path.join(root, manifest.assembly.path));
      await CFH.registerPlugins(schema, manifest, dll);
      break;
    }
    case 'late-returns': await CFH.runLateReturns(schema, arg); break;
    case 'publication-prepare': await CFH.preparePublication(schema); break;
    case 'publication-release': {
      const csv = await CFH.releasePublication(schema);
      const out = arg || 'public-register.csv';
      fs.writeFileSync(out, csv);
      console.log('wrote ' + out);
      break;
    }
    default:
      console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(2, 13).join('\n'));
      process.exit(cmd ? 2 : 0);
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
