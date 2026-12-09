# Setup

Your environment: `https://orgf22fa3a6.crm11.dynamics.com`. Any Dataverse environment with Dynamics 365 Customer Service works, because the app uses the Case table.

## Option A: deploy from GitHub Actions (service principal)

1. **Register an app in Microsoft Entra ID.** Go to [Entra admin centre](https://entra.microsoft.com) > App registrations > New registration. Name it `cfh-github-deploy` and keep the defaults.
   Copy the **Application (client) ID** and the **Directory (tenant) ID**.
2. **Create a client secret.** In the app, go to Certificates & secrets > New client secret. Copy the secret **Value**.
3. **Create an application user in Dataverse.** Go to [Power Platform admin centre](https://admin.powerplatform.microsoft.com) > Environments > your environment > Settings > Users + permissions > Application users > New app user.
   Pick the app from step 1, choose the root business unit, and give it the **System Administrator** security role.
4. **Add repository secrets.** In GitHub, go to Settings > Secrets and variables > Actions > New repository secret, and add:

   | Secret | Value |
   | --- | --- |
   | `DATAVERSE_URL` | `https://orgf22fa3a6.crm11.dynamics.com` |
   | `AZURE_TENANT_ID` | Directory (tenant) ID |
   | `AZURE_CLIENT_ID` | Application (client) ID |
   | `AZURE_CLIENT_SECRET` | Client secret value |

5. **Run the deployment.** Go to Actions > *Deploy to Dataverse* > Run workflow > `deploy-all`. Then run it again with `plugins`, and optionally `seed-sample`. Every step is idempotent, so it is safe to run again.

Once the secrets exist, *Scheduled regulatory jobs* also runs every night.

## Option B: deploy from your browser

This uses your own sign-in, so you don't need a service principal. You need the System Administrator role.

1. Sign in to Dynamics, then open `https://orgf22fa3a6.crm11.dynamics.com/api/data/v9.2/WhoAmI` in the same browser.
2. Open developer tools (F12) > Console and paste:

   ```js
   const base = 'https://raw.githubusercontent.com/uaxr22/civic-funding-hub-d365/main/';
   (0, eval)(await (await fetch(base + 'deploy/cfh-engine.js')).text());
   const schema = await (await fetch(base + 'schema/cfh-schema.json')).json();
   await CFH.deployAll(schema);
   const manifest = await (await fetch(base + 'plugins/registration.json')).json();
   const dll = await (await fetch(base + 'dist/Cfh.Plugins.dll')).arrayBuffer();
   await CFH.registerPlugins(schema, manifest, dll);
   ```

3. Leave the tab open until the console shows `deployment complete` and every plugin step is ready. Creating each table takes a few minutes.

You can run the jobs the same way: `await CFH.runLateReturns(schema)`, `await CFH.preparePublication(schema)`, `await CFH.releasePublication(schema)`.

## After deployment: give people access

1. Go to Power Platform admin centre > your environment > Users. For each user, assign **Basic User** plus one CFR role, for example *CFR Case Officer*.
2. To let investigators see investigation notes, go to Settings > Advanced settings > Security > Field Security Profiles > **CFR Investigation Notes**, and add the investigators and team managers. System administrators can always see secured fields.
3. Open the app: [make.powerapps.com](https://make.powerapps.com) > Apps > **Campaign Finance Hub** > Play.
