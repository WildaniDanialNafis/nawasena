import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { Miniflare } from "miniflare";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export async function applyMigration(db, path) {
  const sql = await readFile(resolve(root, path), "utf8");
  const statements = [];
  let current = [];
  let inTrigger = false;
  for (const line of sql.replace(/^\s*--.*$/gm, "").split("\n")) {
    if (/^\s*CREATE TRIGGER\b/i.test(line)) inTrigger = true;
    current.push(line);
    if (inTrigger) {
      if (/^\s*END;\s*$/i.test(line)) {
        statements.push(current.join("\n").replace(/;\s*$/, "").trim());
        current = [];
        inTrigger = false;
      }
    } else if (/;\s*$/.test(line)) {
      statements.push(current.join("\n").replace(/;\s*$/, "").trim());
      current = [];
    }
  }
  if (current.join("\n").trim()) statements.push(current.join("\n").trim());

  // 0008 must be atomic, including a rejected historical backfill.
  if (path.endsWith("0008_enforce_complete_room_night_claims.sql")) {
    await db.batch(statements.filter(Boolean).map((statement) => db.prepare(statement)));
  } else {
    for (const statement of statements.filter(Boolean)) {
      await db.prepare(statement).run();
    }
  }
}

/**
 * Create an ephemeral, in-memory Miniflare D1 database and load the real
 * production booking helper. No Wrangler config, account credentials, or
 * remote D1 binding is read by this harness.
 */
export async function createD1BookingHarness({ includeAdminDashboard = false, includeAdminAccess = false, includeAdminRoles = false, includeBookingRoutes = false, legacySchema = false } = {}) {
  const tempDir = await mkdtemp(join(tmpdir(), "nawasena-d1-booking-"));
  const miniflare = new Miniflare({
    workers: [{
      config: {
        name: "nawasena-d1-booking-test",
        compatibilityDate: "2026-12-30",
        manifest: {
          mainModule: "index.mjs",
          modules: {
            "index.mjs": {
              type: "esm",
              contents: "export default { fetch() { return new Response('test'); } };",
            },
          },
        },
        env: {
          DB: { type: "d1", id: "nawasena-booking-integration-test" },
        },
      },
    }],
  });

  try {
    const db = await miniflare.getD1Database("DB");
    await applyMigration(db, "db/d1/migrations/0001_initial_schema.sql");
    await applyMigration(db, "db/d1/migrations/0002_booking_night_claims.sql");
    await applyMigration(db, "db/d1/migrations/0003_booking_integrity_and_fk_indexes.sql");
    await applyMigration(db, "db/d1/migrations/0004_payment_reservation_lifecycle_integrity.sql");
    await applyMigration(db, "db/d1/migrations/0005_payment_refund_ledger.sql");
    await applyMigration(db, "db/d1/migrations/0006_reconcile_booking_claims_ledger.sql");
    await applyMigration(db, "db/d1/migrations/0007_limit_booking_duration.sql");
    if (!legacySchema) await applyMigration(db, "db/d1/migrations/0008_enforce_complete_room_night_claims.sql");

    const bundled = await build({
      entryPoints: [resolve(root, "lib/d1-booking.ts")],
      bundle: true,
      platform: "node",
      format: "esm",
      target: "node22",
      write: false,
      alias: { "@": root },
    });
    const helperPath = join(tempDir, "d1-booking-helper.mjs");
    await writeFile(helperPath, bundled.outputFiles[0].text, "utf8");
    const helper = await import(pathToFileURL(helperPath).href);

    const reconciliationBundle = await build({
      entryPoints: [resolve(root, "app/payment/reconciliation.ts")],
      bundle: true, platform: "node", format: "esm", target: "node22",
      write: false, alias: { "@": root },
    });
    const reconciliationPath = join(tempDir, "payment-reconciliation.mjs");
    await writeFile(reconciliationPath, reconciliationBundle.outputFiles[0].text, "utf8");
    const reconciliation = await import(pathToFileURL(reconciliationPath).href);

    // Bundle the actual notification route with only its framework context adapters stubbed.
    const notificationBundle = await build({
      entryPoints: [resolve(root, "app/payment/notification/route.ts")],
      bundle: true,
      platform: "node",
      format: "esm",
      target: "node22",
      write: false,
      alias: { "@": root },
      plugins: [{
        name: "nawasena-notification-test-adapters",
        setup(buildApi) {
          buildApi.onResolve({ filter: new RegExp("^next/server$") }, () => ({ path: "next-server", namespace: "nawasena-test" }));
          buildApi.onResolve({ filter: new RegExp("^@opennextjs/cloudflare$") }, () => ({ path: "cloudflare-context", namespace: "nawasena-test" }));
          buildApi.onLoad({ filter: /.*/, namespace: "nawasena-test" }, (args) => ({
            loader: "js",
            contents: args.path === "next-server"
              ? 'export const NextResponse = { json(body, init = {}) { return new Response(JSON.stringify(body), { ...init, headers: { "content-type": "application/json", ...(init.headers ?? {}) } }); } };'
              : 'export async function getCloudflareContext() { return { env: { DB: globalThis.__NAWASENA_TEST_D1 } }; }',
          }));
        },
      }],
    });
    const notificationPath = join(tempDir, "payment-notification-route.mjs");
    await writeFile(notificationPath, notificationBundle.outputFiles[0].text, "utf8");
    const notification = await import(pathToFileURL(notificationPath).href);

    // Bundle actual admin routes with only Next.js/auth/request-context adapters stubbed.
    const bundleAdminRoute = async (route, prefix = "admin/") => {
      const bundle = await build({
        entryPoints: [resolve(root, `app/api/${prefix}${route}/route.ts`)],
        bundle: true,
        platform: "node",
        format: "esm",
        target: "node22",
        write: false,
        alias: { "@": root },
        plugins: [{
          name: "nawasena-admin-research-test-adapters",
          setup(buildApi) {
            buildApi.onResolve({ filter: new RegExp("^next/server$") }, () => ({ path: "next-server", namespace: "nawasena-research-test" }));
            buildApi.onResolve({ filter: new RegExp("^@/lib/admin-auth$") }, () => ({ path: "admin-auth", namespace: "nawasena-research-test" }));
            buildApi.onResolve({ filter: new RegExp("^@/lib/d1-context$") }, () => ({ path: "d1-context", namespace: "nawasena-research-test" }));
            buildApi.onLoad({ filter: /.*/, namespace: "nawasena-research-test" }, (args) => ({
              loader: "js",
              contents: args.path === "next-server"
                ? 'export const NextResponse = { json(body, init = {}) { return new Response(JSON.stringify(body), { ...init, headers: { "content-type": "application/json", ...(init.headers ?? {}) } }); } };'
                : args.path === "admin-auth"
                  ? 'export async function getCurrentAdmin() { return globalThis.__NAWASENA_TEST_ADMIN ?? null; } export function adminHasPermission(admin, permission) { return Boolean(admin?.permissions?.includes(permission)); }'
                  : 'export async function getRequestD1() { return globalThis.__NAWASENA_TEST_D1; }',
            }));
          },
        }],
      });
      const routePath = join(tempDir, `admin-${route}-route.mjs`);
      await writeFile(routePath, bundle.outputFiles[0].text, "utf8");
      return import(pathToFileURL(routePath).href);
    };
    const researchRoute = await bundleAdminRoute("research");
    const overviewRoute = includeAdminDashboard ? await bundleAdminRoute("overview") : null;
    const usersRoute = includeAdminDashboard ? await bundleAdminRoute("users") : null;
    const accessRoute = includeAdminAccess ? await bundleAdminRoute("access") : null;
    const rolesRoute = includeAdminRoles ? await bundleAdminRoute("roles") : null;
    const bookingRoute = includeBookingRoutes ? await bundleAdminRoute("booking", "") : null;
    const availabilityRoute = includeBookingRoutes ? await bundleAdminRoute("availability", "") : null;

    const userResult = await db.prepare(
      "INSERT INTO users (name, email, status) VALUES (?, ?, 'active')",
    ).bind("D1 Integration User", "d1-booking-integration@example.invalid").run();
    const roomResult = await db.prepare(
      "INSERT INTO rooms (name, type, capacity, status) VALUES (?, ?, 2, 'available')",
    ).bind("D1 Integration Room", "standard").run();

    return {
      db,
      userId: userResult.meta.last_row_id,
      roomId: roomResult.meta.last_row_id,
      createConfirmedBooking: helper.createConfirmedBooking,
      cancelConfirmedBooking: helper.cancelConfirmedBooking,
      reconcileMidtransPayment: reconciliation.reconcileMidtransPayment,
      notificationPost: notification.POST,
      adminResearchGet: researchRoute.GET,
      adminOverviewGet: overviewRoute?.GET,
      adminUsersGet: usersRoute?.GET,
      adminAccessPost: accessRoute?.POST,
      adminRolesPost: rolesRoute?.POST,
      bookingPost: bookingRoute?.POST,
      availabilityGet: availabilityRoute?.GET,
      async dispose() {
        await miniflare.dispose();
        await rm(tempDir, { recursive: true, force: true });
      },
    };
  } catch (error) {
    await miniflare.dispose();
    await rm(tempDir, { recursive: true, force: true });
    throw error;
  }
}
