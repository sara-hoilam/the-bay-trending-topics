import test from "node:test";
import assert from "node:assert/strict";
import {
  isPermanentCloudError,
  isRateLimitError,
  isTransientCloudStartupError,
  withTransientRetry,
} from "./cloud-sdk-errors.mjs";

test("isRateLimitError matches 429 / resource_exhausted only", () => {
  assert.equal(isRateLimitError({ status: 429 }), true);
  assert.equal(isRateLimitError({ code: "resource_exhausted" }), true);
  assert.equal(isRateLimitError({ name: "RateLimitError" }), true);
  assert.equal(isRateLimitError({ name: "NetworkError", message: "Network request failed" }), false);
});

test("isTransientCloudStartupError retries SDK NetworkError / fetch failed", () => {
  const networkErr = {
    name: "NetworkError",
    message: "Network request failed",
    isRetryable: true,
    operation: "agent.send",
    endpoint: "POST /v1/agents",
    cause: { message: "fetch failed" },
  };
  assert.equal(isTransientCloudStartupError(networkErr), true);
  assert.equal(isRateLimitError(networkErr), false);
});

test("isTransientCloudStartupError honors isRetryable even without NetworkError name", () => {
  assert.equal(isTransientCloudStartupError({ isRetryable: true, message: "timeout" }), true);
  assert.equal(isTransientCloudStartupError({ isRetryable: false, message: "bad key" }), false);
});

test("isTransientCloudStartupError includes rate limits", () => {
  assert.equal(isTransientCloudStartupError({ status: 429 }), true);
});

test("isTransientCloudStartupError never retries permanent config/auth errors", () => {
  for (const name of ["AuthenticationError", "ConfigurationError", "IntegrationNotConnectedError"]) {
    assert.equal(isPermanentCloudError({ name }), true, name);
    assert.equal(isTransientCloudStartupError({ name, message: "fetch failed", isRetryable: true }), false, name);
  }
  assert.equal(isTransientCloudStartupError({ status: 401, message: "Network request failed" }), false);
});

test("isTransientCloudStartupError matches the run-213 repositories.list failure", () => {
  const err = {
    name: "NetworkError",
    message: "Network request failed",
    isRetryable: true,
    operation: "Cursor.repositories.list",
    endpoint: "GET /v1/repositories",
    cause: { message: "fetch failed" },
  };
  assert.equal(isTransientCloudStartupError(err), true);
});

const quiet = { sleep: async () => {}, log: () => {} };

test("withTransientRetry retries transient errors then succeeds", async () => {
  let calls = 0;
  const delays = [];
  const result = await withTransientRetry(
    async () => {
      calls++;
      if (calls < 3) throw { name: "NetworkError", message: "Network request failed", isRetryable: true };
      return "ok";
    },
    { ...quiet, baseDelayMs: 1000, sleep: async (ms) => delays.push(ms) },
  );
  assert.equal(result, "ok");
  assert.equal(calls, 3);
  assert.deepEqual(delays, [1000, 2000]);
});

test("withTransientRetry gives up after max attempts", async () => {
  let calls = 0;
  await assert.rejects(
    withTransientRetry(
      async () => {
        calls++;
        throw { name: "NetworkError", message: "fetch failed" };
      },
      { ...quiet, attempts: 3 },
    ),
    (err) => err.name === "NetworkError",
  );
  assert.equal(calls, 3);
});

test("withTransientRetry does not retry an invalid API key", async () => {
  let calls = 0;
  await assert.rejects(
    withTransientRetry(async () => {
      calls++;
      throw { name: "AuthenticationError", status: 401, message: "Invalid API key" };
    }, quiet),
    (err) => err.name === "AuthenticationError",
  );
  assert.equal(calls, 1);
});
