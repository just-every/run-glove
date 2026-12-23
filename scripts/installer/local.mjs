import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { operatorInstaller, developmentTarget, previewTarget } from '@runeditrun/rer/operator-installer';
import { selectLocalState } from '@runeditrun/rer/local/state';
import { commandAdapter as createCommandAdapter } from '@runeditrun/rer/adapter';
import { ownerDeploy } from '@runeditrun/rer/deploy';
import { localPortability } from '@runeditrun/rer/portability';
import { accentInk } from '../../src/modules/operator-auth/branding.mjs';
import { keepErased } from './restore.mjs';
import * as model from './ui/seed.mjs';

export { selectLocalState };
const lifecycle = operatorInstaller({
 database: 'field-service-glove', features: model.features,
 async prepare({ root, input, store }) {
  // export and import run prepare without answers; the saved branding stays.
  if (input.APP_NAME === undefined && input.PRIMARY_COLOR === undefined) return;
  await store.step('Saving application branding');
  const brandingPath = join(root, 'src/branding.json');
  const current = JSON.parse(await readFile(brandingPath, 'utf8'));
  const branding = { ...current, name: input.APP_NAME ?? current.name, primaryColor: input.PRIMARY_COLOR ?? current.primaryColor };
  const seedColor = '#fd4b07';
  const usesSeedColor = branding.primaryColor.toLowerCase() === seedColor;
  if (!usesSeedColor || current.primaryColor.toLowerCase() !== seedColor) {
   // Base frames read the declared theme tokens before their identity fallback.
   // The stock button colour is darker than the stock brand for contrast.
   const accent = usesSeedColor ? '#df3600' : branding.primaryColor;
   const foreground = usesSeedColor ? '#ffffff' : accentInk(accent);
   const path = join(root, 'public/rer-theme.css');
   const css = await readFile(path, 'utf8');
   const next = css.replace(/^([ \t]*--rer-accent:\s*)#[0-9a-f]{3,6};/im, `$1${accent};`)
    .replace(/^([ \t]*--rer-accent-text:\s*)#[0-9a-f]{3,6};/im, `$1${foreground};`);
   if (next !== css) await writeFile(path, next);
  }
  await writeFile(brandingPath, JSON.stringify(branding, null, 2) + '\n');
 },
});
export const adapter = lifecycle;
export const { install } = lifecycle;
export const commandAdapter = createCommandAdapter(lifecycle, {
 dev: developmentTarget, preview: previewTarget, verify: ['pnpm', ['run', 'verify:app']], deploy: ownerDeploy('deploy.json', lifecycle),
 mailOffSignIn: 'rer signin',
 // Glove's records, timeline, photos, command outcomes and the move-in journal
 // (ik_*) travel in the archive; only the transient batch guard stays behind.
 portability: keepErased(localPortability({ database: 'field-service-glove', policy: { includeTables: ['oa_operators','oa_bootstrap','oa_external_identities','oa_invitation_cancellations','oa_tokens','oa_auth_settings','oa_auth_audit','oa_domain_rules','oa_logout_events','oc_owner_claims','oc_idp_grants'], excludeTables: ['rer_first_run','glove_company_action_policy','glove_location_delegates','glove_status_photo_links','glove_fleet_credentials','glove_live_locations','glove_calendar_credentials','glove_calendar_work','glove_calendar_events','glove_email_stop_secrets','glove_sms_attempts','glove_sms_receipts','glove_visit_reply_secrets','glove_customer_hub_secrets','glove_payment_attempts','glove_privacy_guard','glove_mail_callback_auth','glove_quote_secrets','glove_booking_secrets','glove_report_secrets','rer_dependency_keys','rer_dependency_pending','rer_dependency_codes','glove_guard','glove_secrets','glove_lead_secrets','glove_tool_links','glove_phone_line_keys','glove_provider_keys','glove_push_subscriptions','glove_tokens'], replaceableTables: ['glove_meta'], product: 'field-service-glove', requiredConfiguration: ['OWNER_EMAIL', 'SESSION_SECRET', 'SETUP_TOKEN', 'AUTH_ORIGIN', 'MAIL_PROVIDER', 'MAIL_FROM'] }, transient: ['local runtime caches and logs'] })),
 setup: { manifestFile: 'rer-setup.json' }, browserModule: 'scripts/installer/ui/seed.mjs',
 // The run site (rer build --site, rer deploy --site, RER_SITE): the homepage, /run and the docs from
 // docs/*.md, written to an ignored folder; its domain is in deploy-site.json.
 site: { entry: 'src/site/pages.tsx', output: 'dist/site', declaration: 'deploy-site.json', config: 'vite.site.config.ts' },
 // Local dev identity: the local-only Worker entry and the build output rer build
 // scans for the dev layer.
 devIdentity: { entry: 'src/server.dev.ts', output: ['dist'] },
 localOnlyKeys: ['RER_DEV_ORIGIN', 'RER_DEV_IDENTITY'],
 product: model.product.name, input: { names: { email: 'OWNER_EMAIL', name: 'displayName' }, async defaults(root) { const branding = JSON.parse(await readFile(join(root, 'src/branding.json'), 'utf8')); return { APP_NAME: branding.name, PRIMARY_COLOR: branding.primaryColor }; } },
});
