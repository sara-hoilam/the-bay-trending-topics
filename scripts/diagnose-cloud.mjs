#!/usr/bin/env node
/**
 * Preflight for daily cloud runs — auth, models, connected GitHub repos.
 *
 *   export CURSOR_API_KEY="cursor_..."
 *   node scripts/diagnose-cloud.mjs
 *
 * Transient network errors are retried with backoff. If a check still cannot
 * reach Cursor, it is reported as inconclusive (warning, exit 0) so a network
 * blip does not block the refresh; the cloud runner retries its own calls and
 * fails loudly on real problems. Permanent errors (bad key, GitHub not
 * connected, target repo missing) always exit 1.
 */
import { Cursor } from "@cursor/sdk";
import {
  CURSOR_MODELS_POOL_PREFERENCE,
  isTransientCloudStartupError,
  listModelIds,
  logSdkError,
  normalizeRepoUrl,
  printIntegrationHelp,
  resolveCloudModelId,
  TARGET_REPO,
  withTransientRetry,
} from "./cloud-sdk-utils.mjs";

const apiKey = process.env.CURSOR_API_KEY?.trim();
if (!apiKey) {
  console.error("Missing CURSOR_API_KEY");
  process.exit(1);
}

const opts = { apiKey };
const target = normalizeRepoUrl(TARGET_REPO);
const inconclusive = [];

function retrying(label, fn) {
  return withTransientRetry(fn, { label });
}

async function section(title, fn) {
  console.log(`\n── ${title} ──`);
  try {
    await fn();
  } catch (err) {
    logSdkError(err, title);
    printIntegrationHelp(err);
    if (isTransientCloudStartupError(err)) {
      inconclusive.push(title);
      console.warn(`  ⚠ ${title}: inconclusive after retries (transient network error) — continuing`);
      return;
    }
    process.exit(1);
  }
}

await section("API key / account", async () => {
  const me = await retrying("Cursor.me", () => Cursor.me(opts));
  console.log(`  user: ${me.userEmail ?? me.userId ?? "(unknown)"}`);
  if (me.createdAt) console.log(`  key created: ${me.createdAt}`);
});

await section("Models (Cursor Models pool)", async () => {
  const models = await retrying("Cursor.models.list", () => Cursor.models.list(opts));
  const ids = listModelIds(models);
  const resolved = resolveCloudModelId(ids);
  console.log(`  available: ${ids.slice(0, 8).join(", ")}${ids.length > 8 ? "…" : ""}`);
  console.log(`  preference: ${CURSOR_MODELS_POOL_PREFERENCE.join(" → ")}`);
  if (process.env.CURSOR_CLOUD_MODEL?.trim()) {
    console.log(`  CURSOR_CLOUD_MODEL: ${process.env.CURSOR_CLOUD_MODEL.trim()}`);
  }
  const listed = ids.includes(resolved.modelId);
  if (!listed) {
    console.warn(
      `  ⚠ ${resolved.modelId} not listed — cloud run may fail; try a model id from the list above`
    );
  } else {
    console.log(`  ✓ will use ${resolved.modelId} (${resolved.source})`);
  }
});

await section("Connected GitHub repos", async () => {
  const repos = await retrying("Cursor.repositories.list", () => Cursor.repositories.list(opts));
  if (!repos.length) {
    console.error("  ✗ No repos returned — connect GitHub in Cursor dashboard");
    printIntegrationHelp();
    process.exit(1);
  }
  const normalized = repos.map((r) => normalizeRepoUrl(r.url));
  const match = normalized.includes(target);
  console.log(`  connected (${repos.length}):`);
  for (const r of repos.slice(0, 15)) {
    const mark = normalizeRepoUrl(r.url) === target ? " ← TARGET" : "";
    console.log(`    ${r.url}${mark}`);
  }
  if (repos.length > 15) console.log(`    … and ${repos.length - 15} more`);
  if (!match) {
    console.error(`\n  ✗ TARGET not connected: ${TARGET_REPO}`);
    console.error("    Open Cursor → Settings → GitHub → enable this repository.");
    printIntegrationHelp();
    process.exit(1);
  }
  console.log(`\n  ✓ Target repo is connected`);
});

if (inconclusive.length) {
  const msg = `Preflight inconclusive (network) for: ${inconclusive.join(", ")} — continuing; cloud runner retries its own calls.`;
  if (process.env.GITHUB_ACTIONS) console.log(`::warning title=GBA Pulse preflight::${msg}`);
  console.warn(`\n${msg}\n`);
} else {
  console.log("\nPreflight OK. Run: npm run daily:cloud\n");
}
