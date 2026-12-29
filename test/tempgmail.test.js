import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  EMAIL_TYPES,
  resolveTypeIds,
  getInboxUrl,
  htmlToText,
  extractOTP,
  getSession,
  generateEmail,
  generateBulk,
  generate10MinEmail,
  extendEmail,
  getInbox,
  getMessage,
} from "../src/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, "../src/cli.js");

test("resolveTypeIds maps names and numeric IDs and deduplicates", () => {
  assert.deepEqual(resolveTypeIds(["dotGmail", "plusGmail", "dotGmail"]), [3, 2]);
  assert.deepEqual(resolveTypeIds([1, 8]), [1, 8]);
  assert.deepEqual(resolveTypeIds(), [1, 2, 8, 3]);
  assert.throws(() => resolveTypeIds(["invalidType"]), TypeError);
});

test("getInboxUrl builds Emailnator v2 hash URL", () => {
  assert.equal(
    getInboxUrl("wipetmp+tkurx@gmail.com"),
    "https://www.emailnator.com/inbox#wipetmp+tkurx@gmail.com"
  );
});

test("htmlToText strips style, script, tags, and decodes entities", () => {
  const html = `
    <html>
      <head><style>body { padding: 123456px; color: #999999; }</style></head>
      <body>
        <script>const secret = 654321;</script>
        <p>Hello &amp; welcome!</p>
        <div>Your verification code is <b>482910</b>.</div>
      </body>
    </html>
  `;
  const text = htmlToText(html);
  assert.doesNotMatch(text, /padding|123456|654321/);
  assert.match(text, /Hello & welcome!/);
  assert.match(text, /Your verification code is 482910\./);
});

test("extractOTP ignores CSS/years/URLs and finds contextual OTP", () => {
  const html = `
    <style>.box { width: 1024px; z-index: 999999; }</style>
    <p>Copyright 2026 Example Inc. Visit https://example.com/verify/777777</p>
    <p>Your security code is: <strong>583920</strong></p>
  `;
  assert.equal(extractOTP(html), "583920");

  const custom = extractOTP("Use token ABC-9942 to continue", /ABC-(\d{4})/);
  assert.equal(custom, "9942");

  const fallback = extractOTP("Copyright 2026. Enter 739104 to confirm.");
  assert.equal(fallback, "739104");
});

test("CLI --version and --help work cleanly", () => {
  const version = execFileSync(process.execPath, [CLI_PATH, "--version"], { encoding: "utf8" }).trim();
  assert.equal(version, "0.0.1");

  const help = execFileSync(process.execPath, [CLI_PATH, "--help"], { encoding: "utf8" });
  assert.match(help, /tempgmail/);
  assert.match(help, /10min/);
  assert.match(help, /watch/);
});

test("LIVE: Emailnator end-to-end (generate, bulk, 10min, extend, inbox, read, CLI --json)", {
  skip: !process.env.LIVE_TEST,
}, async () => {
  const session = await getSession();
  const single = await generateEmail(session, ["dotGmail"]);
  assert.match(single, /@gmail\.com$/);

  const bulk = await generateBulk(2, ["plusGmail", "googleMail"]);
  assert.equal(bulk.length, 2);
  for (const e of bulk) assert.match(e, /@/);

  const tenMin = await generate10MinEmail();
  assert.match(tenMin, /@tmpnator\.live$/);
  const ext = await extendEmail(tenMin);
  assert.equal(ext.status, "success");
  const tenMinInbox = await getInbox(tenMin);
  assert.ok(Array.isArray(tenMinInbox));

  const messages = await getInbox(single, { limit: 5 });
  assert.ok(Array.isArray(messages));

  if (messages.length > 0) {
    const full = await getMessage(messages[0].id);
    assert.equal(full.id, messages[0].id);
    assert.equal(typeof full.text, "string");
  }

  const cliJson = execFileSync(process.execPath, [CLI_PATH, "new", "2", "--dot", "--json"], {
    encoding: "utf8",
  });
  const parsed = JSON.parse(cliJson);
  assert.equal(parsed.emails.length, 2);
  assert.equal(parsed.items.length, 2);
});
