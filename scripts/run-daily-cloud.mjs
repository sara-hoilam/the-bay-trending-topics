#!/usr/bin/env node
/**
 * Daily GBA Pulse — five cloud runs (Trend Watch, Daily Brief, Happenings, IG Leaderboard, Hotel Press).
 * Default model: latest Cursor Grok in the Cursor Models pool (not Other Models).
 *
 * Env:
 *   CURSOR_API_KEY      — required
 *   CURSOR_CLOUD_MODEL  — optional model id override (e.g. composer-2.5, grok-4.6)
 *   GITHUB_TOKEN        — optional; passed to cloud agent for git push
 *
 * Usage:
 *   node scripts/run-daily-cloud.mjs
 *   node scripts/run-daily-cloud.mjs --run 1|2|3|4|5   # single step
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { Agent, Cursor, CursorAgentError } from "@cursor/sdk";
import {
  isRateLimitError,
  isTransientCloudStartupError,
  printIntegrationHelp,
  withTransientRetry,
} from "./cloud-sdk-errors.mjs";
import {
  DEFAULT_CLOUD_MODEL_ID,
  listModelIds,
  logSdkError,
  normalizeRepoUrl,
  resolveCloudModelId,
  TARGET_REPO,
} from "./cloud-sdk-utils.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");

const REPO_URL = TARGET_REPO;

function readPrompt(name) {
  return fs.readFileSync(path.join(root, "prompts", name), "utf8");
}

function cloudOptions() {
  const opts = {
    repos: [{ url: REPO_URL, startingRef: "main" }],
    autoCreatePR: false,
    skipReviewerRequest: true,
  };
  if (process.env.GITHUB_TOKEN) {
    opts.envVars = { GITHUB_TOKEN: process.env.GITHUB_TOKEN };
  }
  return opts;
}

async function resolveModel(apiKey) {
  try {
    const models = await withTransientRetry(() => Cursor.models.list({ apiKey }), {
      label: "Cursor.models.list",
    });
    const resolved = resolveCloudModelId(listModelIds(models));
    if (resolved.source === "forced-unlisted" || resolved.source === "default-unlisted") {
      console.warn(
        `⚠ Model ${resolved.modelId} not in Cursor.models.list — launching anyway. Available: ${resolved.available.slice(0, 12).join(", ") || "(none)"}`
      );
    } else if (resolved.source.startsWith("fallback")) {
      console.warn(`⚠ ${resolved.source}; using ${resolved.modelId}`);
    }
    return resolved.modelId;
  } catch (err) {
    console.warn(`⚠ Could not list models (${err?.message ?? err}); defaulting to ${DEFAULT_CLOUD_MODEL_ID}`);
    return process.env.CURSOR_CLOUD_MODEL?.trim() || DEFAULT_CLOUD_MODEL_ID;
  }
}

async function preflight(apiKey) {
  const target = normalizeRepoUrl(REPO_URL);
  try {
    await withTransientRetry(() => Cursor.me({ apiKey }), { label: "Cursor.me" });
    const repos = await withTransientRetry(() => Cursor.repositories.list({ apiKey }), {
      label: "Cursor.repositories.list",
    });
    if (!repos.some((r) => normalizeRepoUrl(r.url) === target)) {
      console.error(`Preflight failed: ${REPO_URL} is not in your Cursor-connected repos.`);
      console.error("Connected repos:");
      for (const r of repos.slice(0, 10)) console.error(`  - ${r.url}`);
      printIntegrationHelp();
      process.exit(1);
    }
  } catch (err) {
    logSdkError(err, "Preflight failed");
    printIntegrationHelp(err);
    process.exit(1);
  }
}

const RUN_PROMPTS = {
  1: { file: "gba-pulse-cloud-run1-trendwatch.md", label: "Trend Watch" },
  2: { file: "gba-pulse-cloud-run2-daily-brief.md", label: "Daily Brief" },
  3: { file: "gba-pulse-cloud-run3-happenings.md", label: "Happenings" },
  4: { file: "gba-pulse-cloud-run4-ig-leaderboard.md", label: "IG Leaderboard" },
  5: { file: "gba-pulse-cloud-run5-hotel-press.md", label: "Hotel Press" },
};

async function runStep(step, apiKey, modelId, { optional = false, retries = 0 } = {}) {
  const cfg = RUN_PROMPTS[step];
  if (!cfg) throw new Error(`Unknown run step: ${step}`);
  const prompt = readPrompt(cfg.file);
  const label = cfg.label;
  // Rate-limit (429) is often capacity / short-window; allow a few backed-off retries
  // even when the step itself has retries: 0.
  const rateLimitRetries = Math.max(retries, 2);

  console.log(`\n=== Cloud Run ${step}: ${label}${optional ? " (optional)" : ""} ===`);
  console.log(`Repo: ${REPO_URL}`);
  console.log(`Model: ${modelId} (Cursor Models pool — not Other Models)\n`);

  for (let attempt = 0; ; attempt++) {
    if (attempt > 0) {
      const waitSec = Math.min(180, 45 * attempt);
      console.warn(`Cloud Run ${step} retry ${attempt} in ${waitSec}s…`);
      await new Promise((r) => setTimeout(r, waitSec * 1000));
    }

    const started = Date.now();
    let result;
    try {
      result = await Agent.prompt(prompt, {
        apiKey,
        model: { id: modelId },
        cloud: cloudOptions(),
      });
    } catch (err) {
      if (err instanceof CursorAgentError) {
        logSdkError(err, `Cloud Run ${step} startup failed`);
        printIntegrationHelp(err);
        const rateLimited = isRateLimitError(err);
        const transient = isTransientCloudStartupError(err);
        const maxAttempts = transient ? rateLimitRetries : retries;
        if (attempt < maxAttempts) continue;
        if (optional) {
          console.warn(
            `Cloud Run ${step} skipped — post-pipeline will refresh IG via scripts/run-daily-post.mjs`
          );
          return false;
        }
        if (rateLimited) {
          console.error(
            "\nAborting: Cursor returned resource_exhausted (429). API key/GitHub are OK — check Usage / on-demand spend, then re-run the workflow."
          );
        } else if (transient) {
          console.error(
            "\nAborting: Cursor agent create failed with a retryable network error after retries. API key/GitHub are OK — re-run the workflow or --run=2."
          );
        } else {
          console.error("\nRun: npm run daily:diagnose");
        }
        process.exit(1);
      }
      throw err;
    }

    const elapsed = ((Date.now() - started) / 1000).toFixed(0);
    console.log(`Status: ${result.status} (${elapsed}s)`);
    if (result.durationMs != null) {
      console.log(`Duration (SDK): ${(result.durationMs / 1000).toFixed(0)}s`);
    }
    if (result.git?.branches?.length) {
      for (const b of result.git.branches) {
        console.log(`Git: ${b.repoUrl} branch=${b.branch ?? "—"} pr=${b.prUrl ?? "direct push"}`);
      }
    }
    if (result.status === "error") {
      console.error("Run failed. Check Cursor dashboard for run id:", result.id);
      if (attempt < retries) continue;
      if (optional) {
        console.warn(
          `Cloud Run ${step} failed after ${attempt + 1} attempt(s) — post-pipeline will refresh IG via capture-ig-leaderboard.mjs --refresh`
        );
        return false;
      }
      process.exit(2);
    }
    if (result.result) {
      const tail = result.result.slice(-500);
      console.log("\n--- Agent tail ---\n", tail);
    }
    return true;
  }
  return false;
}

async function main() {
  const apiKey = process.env.CURSOR_API_KEY;
  if (!apiKey?.trim()) {
    console.error("Missing CURSOR_API_KEY");
    process.exit(1);
  }

  let only = null;
  const eq = process.argv.find((a) => a.startsWith("--run="));
  if (eq) only = Number(eq.split("=")[1]);
  const idx = process.argv.indexOf("--run");
  if (idx !== -1 && process.argv[idx + 1]) only = Number(process.argv[idx + 1]);

  const skipPreflight = process.argv.includes("--skip-preflight");
  if (!skipPreflight) {
    console.log("Preflight: API key + connected repos…");
    await preflight(apiKey);
    console.log("Preflight OK.\n");
  }

  const modelId = await resolveModel(apiKey);
  console.log(`Cloud model: ${modelId}`);
  if (process.env.CURSOR_CLOUD_MODEL?.trim()) {
    console.log(`(from CURSOR_CLOUD_MODEL=${process.env.CURSOR_CLOUD_MODEL.trim()})`);
  } else {
    console.log("(Cursor Models pool default — override with CURSOR_CLOUD_MODEL)");
  }

  if (only === 1 || only == null) await runStep(1, apiKey, modelId);

  if (only === 2 || only == null) await runStep(2, apiKey, modelId);
  // Happenings: optional — Cursor sometimes returns status:error in ~5–10s while the
  // agent is still running (or after a transient abort). Do not retry (avoids a second
  // agent racing the first). Post-pipeline regenerates happenings-events.json via
  // generate-happenings-data.mjs either way.
  if (only === 3 || only == null) {
    await runStep(3, apiKey, modelId, { optional: true, retries: 0 });
  }
  if (only === 4 || only == null) {
    await runStep(4, apiKey, modelId, { optional: true, retries: 1 });
  }
  // Hotel Press: optional — post-pipeline regenerates hotel-press-data.json via
  // generate-hotel-press-data.mjs either way.
  if (only === 5 || only == null) {
    await runStep(5, apiKey, modelId, { optional: true, retries: 0 });
  }

  console.log("\nDone. Pull main and open index.html, or wait for GitHub Pages.");
}

main();
