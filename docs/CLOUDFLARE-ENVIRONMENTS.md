# Cloudflare Environments

**Status:** configuration scaffold only. No Cloudflare resources have been created and no deployment has been performed.

## Environment separation

| Environment | Worker | D1 database | Wrangler target |
|---|---|---|---|
| Production | `nawasena-production` | `nawasena-production-db` | default (no `--env`) |
| Staging | `nawasena-staging` | `nawasena-staging-db` | `--env staging` |

Both environments expose the same application binding name, `DB`, but point to different D1 database IDs. Wrangler environment bindings are declared explicitly rather than relying on production binding inheritance.

## Required setup

### Dependency versions checked for this migration

| Package | Version selected | Reason |
|---|---:|---|
| `@opennextjs/cloudflare` | `1.21.2` | Current published adapter; supports Next.js 16. |
| `wrangler` | `4.177.0` | Current published CLI; above the adapter's documented Wrangler minimum. |

Install these from the repository root so npm generates a consistent lockfile:

```bash
npm install @opennextjs/cloudflare@1.21.2 && npm install --save-dev wrangler@4.177.0
```

Commit the resulting `package.json` and `package-lock.json` together; never edit the lockfile by hand.

1. Install the OpenNext adapter and Wrangler using npm in the repository. Commit the resulting `package-lock.json`; never edit it by hand.
2. Create two D1 databases in the intended Cloudflare account:
   - `nawasena-production-db`
   - `nawasena-staging-db`
3. Replace the two `REPLACE_WITH_*_D1_DATABASE_ID` values in `wrangler.jsonc` with the corresponding IDs returned by Cloudflare. Do not use the same ID for both environments.
4. Authenticate Wrangler in the deployment environment using a scoped Cloudflare API token stored as a GitHub Actions secret. Never commit credentials or paste them into source files.
5. Generate Worker types after the real configuration is in place:
   `npx wrangler types --env-interface CloudflareEnv`
6. Apply D1 migrations to staging first. Verify the schema and application smoke tests before applying migrations to production.

## Migration commands

After Wrangler is installed and the database IDs have been configured:

```bash
npx wrangler d1 migrations list nawasena-staging-db --env staging
npx wrangler d1 migrations apply nawasena-staging-db --env staging --remote
npx wrangler d1 migrations list nawasena-production-db
```

Production migration application is deliberately a separate manual operation. Do not add automatic production migration execution to a push workflow.

## Deployment commands

These commands become available after the OpenNext and Wrangler dependencies and package scripts are installed:

```bash
npx opennextjs-cloudflare build
npx wrangler dev --env staging
npx opennextjs-cloudflare deploy --env staging
```

Production deployment must remain behind a protected GitHub Environment approval. The CI/CD workflow is a later batch; this scaffold does not deploy anything.

## Safety rules

- Never point staging at the production D1 database.
- Do not run reset, demo seed, or destructive research scripts against either hosted database.
- Keep `research/v4/**` isolated and unchanged; it remains a MySQL research fixture.
- Keep MySQL available for local scripts until their responsibilities have been separated and tested.
- A successful Next.js build is not proof of a successful Cloudflare Worker deployment.
