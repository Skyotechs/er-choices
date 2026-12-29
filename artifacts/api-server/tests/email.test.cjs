// No real credentials, network services, or email delivery.
// Loads the actual email module with mocked fetch, logger, and Replit connector.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const RAILWAY_ADMIN = "https://er-choices-production.up.railway.app/api/admin-ui#reports";

function loadEmail({ env = {}, fetchImpl, proxyImpl } = {}) {
  const logs = [];
  const calls = { fetch: [], proxy: [], connectors: 0 };
  const logger = {
    info: (...a) => logs.push(["info", ...a]),
    warn: (...a) => logs.push(["warn", ...a]),
    error: (...a) => logs.push(["error", ...a]),
  };
  class ReplitConnectors {
    constructor() { calls.connectors++; }
    async proxy(name, p, init) {
      calls.proxy.push({ name, path: p, init });
      if (proxyImpl) return proxyImpl();
      return { ok: true, status: 200, text: async () => "" };
    }
  }
  const sandbox = {
    exports: {},
    Buffer, URL, Response,
    process: { env: { ...env } },
    console,
    fetch: async (url, init) => {
      calls.fetch.push({ url, init });
      if (fetchImpl) return fetchImpl(url, init);
      return { ok: true, status: 200, text: async () => "" };
    },
    require(name) {
      if (name === "./logger") return { logger };
      if (name === "@replit/connectors-sdk") return { ReplitConnectors };
      throw new Error(`Unexpected dependency: ${name}`);
    },
  };
  vm.runInNewContext(ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "../src/lib/email.ts"), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } },
  ).outputText, sandbox);
  return { mod: sandbox.exports, logs, calls };
}

const params = {
  reportId: 42,
  hospitalName: "Test <General> & Hospital",
  hospitalId: "node/123",
  issueType: "wrong_phone",
  notes: "Phone rings out",
};

test("sends directly through Resend when RESEND_API_KEY is set", async () => {
  const { mod, calls, logs } = loadEmail({ env: { RESEND_API_KEY: "fixture-key", REPL_ID: "also-replit" } });
  await mod.sendReportAlert(params);
  assert.equal(calls.fetch.length, 1);
  assert.equal(calls.connectors, 0, "must not use the Replit connector when a Resend key is set");
  const { url, init } = calls.fetch[0];
  assert.equal(url, "https://api.resend.com/emails");
  assert.equal(init.method, "POST");
  assert.equal(init.headers.Authorization, "Bearer fixture-key");
  assert.equal(init.headers["Content-Type"], "application/json");
  const body = JSON.parse(init.body);
  assert.deepEqual(body.to, ["jason.deluca@skyotechs.com"]);
  assert.equal(body.from, "ER Choices <alerts@erchoices.com>");
  assert.equal(body.subject, "[ER Choices] Report #42: Wrong Phone — Test <General> & Hospital");
  assert.ok(body.html.includes(`href="${RAILWAY_ADMIN}"`), "HTML links to Railway admin reports");
  assert.ok(body.text.includes(`Review at: ${RAILWAY_ADMIN}`), "text links to Railway admin reports");
  assert.ok(!body.html.includes("erchoices.com/api/admin-ui"), "no legacy Replit admin link");
  assert.ok(body.html.includes("Test &lt;General&gt; &amp; Hospital"), "hospital name is HTML-escaped");
  assert.ok(logs.some((l) => l[0] === "info" && l[2] === "Report alert email sent"));
});

test("honors REPORT_ALERT_FROM, REPORT_ALERT_TO, and ADMIN_REPORTS_URL overrides", async () => {
  const { mod, calls } = loadEmail({ env: {
    RESEND_API_KEY: "fixture-key",
    REPORT_ALERT_FROM: "ER Choices <alerts@example-verified.test>",
    REPORT_ALERT_TO: "alerts-recipient@example.test",
    ADMIN_REPORTS_URL: "https://admin.example.test/reports",
  } });
  await mod.sendReportAlert(params);
  const body = JSON.parse(calls.fetch[0].init.body);
  assert.equal(body.from, "ER Choices <alerts@example-verified.test>");
  assert.deepEqual(body.to, ["alerts-recipient@example.test"]);
  assert.ok(body.html.includes("https://admin.example.test/reports"));
  assert.ok(body.text.includes("https://admin.example.test/reports"));
});

test("logs and resolves when Resend returns a non-OK status", async () => {
  const { mod, logs } = loadEmail({
    env: { RESEND_API_KEY: "fixture-key" },
    fetchImpl: async () => ({ ok: false, status: 403, text: async () => "{\"message\":\"domain is not verified\"}" }),
  });
  await assert.doesNotReject(mod.sendReportAlert(params));
  const warn = logs.find((l) => l[0] === "warn");
  assert.ok(warn, "non-OK response is logged as a warning");
  assert.equal(warn[1].status, 403);
});

test("logs and resolves when the Resend request throws", async () => {
  const { mod, logs } = loadEmail({
    env: { RESEND_API_KEY: "fixture-key" },
    fetchImpl: async () => { throw new Error("network down"); },
  });
  await assert.doesNotReject(mod.sendReportAlert(params));
  assert.ok(logs.some((l) => l[0] === "error" && l[2] === "Failed to send report alert email"));
});

test("falls back to the Replit connector only without a key and on a Replit runtime", async () => {
  const { mod, calls } = loadEmail({ env: { REPLIT_DEPLOYMENT: "1" } });
  await mod.sendReportAlert(params);
  assert.equal(calls.fetch.length, 0);
  assert.equal(calls.proxy.length, 1);
  assert.equal(calls.proxy[0].name, "resend");
  const body = JSON.parse(calls.proxy[0].init.body);
  assert.deepEqual(body.to, ["jason.deluca@skyotechs.com"]);
});

test("skips with a warning when no key is set and not on Replit", async () => {
  const { mod, calls, logs } = loadEmail({ env: {} });
  await assert.doesNotReject(mod.sendReportAlert(params));
  assert.equal(calls.fetch.length, 0);
  assert.equal(calls.connectors, 0);
  assert.ok(logs.some((l) => l[0] === "warn" && /RESEND_API_KEY is not set/.test(l[2])));
});
