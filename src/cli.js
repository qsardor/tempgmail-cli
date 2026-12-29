#!/usr/bin/env node
/**
 * tempgmail CLI v2
 * Zero-dependency temporary @gmail.com CLI powered by Emailnator v2 API.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import {
  generateBulk,
  generate10MinEmail,
  extendEmail,
  getInbox,
  getInboxUrl,
  getMessage,
  deleteMessage,
  waitForMessage,
  waitForOTP,
} from "./index.js";
import { startMcpServer } from "./mcp.js";

const require = createRequire(import.meta.url);
const pkg = require("../package.json");

const historyFile = path.join(os.homedir(), ".tempgmail-history.json");

const useColor =
  process.stdout.isTTY && !process.env.NO_COLOR && !process.argv.includes("--json");

const c = {
  reset: useColor ? "\x1b[0m" : "",
  green: useColor ? "\x1b[32m" : "",
  yellow: useColor ? "\x1b[33m" : "",
  cyan: useColor ? "\x1b[36m" : "",
  red: useColor ? "\x1b[31m" : "",
  dim: useColor ? "\x1b[2m" : "",
  bold: useColor ? "\x1b[1m" : "",
};

function getFlagValue(args, name) {
  const prefix = `--${name}=`;
  const eq = args.find((a) => a.startsWith(prefix));
  if (eq) return eq.slice(prefix.length);
  const idx = args.indexOf(`--${name}`);
  if (idx !== -1 && args[idx + 1] && !args[idx + 1].startsWith("-")) {
    return args[idx + 1];
  }
  return undefined;
}

function getPositionalArgs(args) {
  const result = [];
  const valueFlags = new Set(["limit", "timeout", "interval", "from", "subject"]);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--")) {
      const name = a.slice(2).split("=")[0];
      if (!a.includes("=") && valueFlags.has(name)) i++;
      continue;
    }
    if (a.startsWith("-") && a.length > 1) continue;
    result.push(a);
  }
  return result;
}

function getHistory() {
  if (!fs.existsSync(historyFile)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(historyFile, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveToHistory(emails) {
  const history = getHistory();
  const now = new Date().toISOString();
  for (const email of emails) {
    history.push({ email, created_at: now });
  }
  fs.writeFileSync(historyFile, JSON.stringify(history, null, 2));
}

function clearHistory() {
  if (fs.existsSync(historyFile)) fs.unlinkSync(historyFile);
}

function printHelp() {
  console.log(`
${c.cyan}${c.bold}tempgmail${c.reset} ${c.dim}v${pkg.version}${c.reset} — Zero-dependency temporary @gmail.com CLI

${c.bold}Usage:${c.reset}
  tempgmail new [amount] [options]       Generate 1–100 temp email(s)
  tempgmail 10min [username] [options]   Create a fresh 10-min @tmpnator.live inbox
  tempgmail extend <email>               Extend a 10-min inbox by another 10 min
  tempgmail list [--json]                Show generated email history
  tempgmail clear                        Clear email history
  tempgmail inbox <email> [options]      List messages in an inbox
  tempgmail read [email] <msgId>         Read a specific message
  tempgmail links [email] <msgId>        Extract links from a message
  tempgmail delete <msgId>               Delete a specific message
  tempgmail wait <email> [options]       Wait for next new message (text + OTP + links)
  tempgmail otp <email> [options]        Wait and extract OTP code
  tempgmail watch <email> [options]      Live-watch inbox for new messages
  tempgmail schema                       Print machine-readable JSON command schema
  tempgmail mcp                          Start stdio MCP server for AI agents

${c.bold}Options for 'new':${c.reset}
  --dot                  dot.in.address@gmail.com style
  --plus                 address+suffix@gmail.com style
  --google               address@googlemail.com style
  --domain               custom domain address
  -q, --quiet            Print only email address(es), one per line
  --json                 Output pure JSON

${c.bold}Options for 'inbox' / 'otp' / 'watch':${c.reset}
  --limit=<n>            Max messages to fetch (default: 20)
  --from=<text>          Filter messages by sender substring
  --subject=<text>       Filter messages by subject substring
  --timeout=<sec>        OTP timeout in seconds (default: 120)
  --interval=<sec>       Polling interval in seconds (default: 4)
  --include-existing     Also scan already-present messages for OTP
  --raw                  Print raw HTML body (for 'read')
  --json                 Output pure JSON

${c.bold}Examples:${c.reset}
  tempgmail new
  tempgmail new 5 --dot --plus
  tempgmail new -q
  tempgmail inbox user@gmail.com --limit=5
  tempgmail read <msgId>
  tempgmail otp user@gmail.com --from=google --timeout=60
  tempgmail watch user@gmail.com
`);
}

async function main() {
  const [, , cmd, ...args] = process.argv;
  const jsonMode = args.includes("--json");
  const quietMode = args.includes("--quiet") || args.includes("-q");

  try {
    if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
      printHelp();
      return;
    }

    if (cmd === "--version" || cmd === "-v" || cmd === "version") {
      console.log(jsonMode ? JSON.stringify({ version: pkg.version }) : pkg.version);
      return;
    }

    if (cmd === "mcp") {
      startMcpServer();
      return;
    }

    if (cmd === "schema" || cmd === "--describe") {
      console.log(
        JSON.stringify(
          {
            name: pkg.name,
            version: pkg.version,
            receiveOnly: true,
            commands: {
              new: { args: "[amount]", flags: ["--dot", "--plus", "--google", "--domain", "-q", "--json"] },
              "10min": { args: "[username]", flags: ["-q", "--json"] },
              extend: { args: "<email>", flags: ["--json"] },
              inbox: { args: "<email>", flags: ["--limit=N", "--from=STR", "--subject=STR", "--json"] },
              read: { args: "[email] <msgId>", flags: ["--raw", "--json"] },
              links: { args: "[email] <msgId>", flags: ["--json"] },
              wait: { args: "<email>", flags: ["--timeout=SEC", "--interval=SEC", "--from=STR", "--subject=STR", "--include-existing", "--json"] },
              otp: { args: "<email>", flags: ["--timeout=SEC", "--interval=SEC", "--from=STR", "--subject=STR", "--include-existing", "-q", "--json"] },
              delete: { args: "<msgId>", flags: ["--json"] },
              watch: { args: "<email>", flags: ["--interval=SEC", "--from=STR", "--subject=STR", "--json"] },
              mcp: { description: "Run stdio JSON-RPC 2.0 MCP server" },
            },
          },
          null,
          2
        )
      );
      return;
    }

    if (cmd === "new") {
      const positional = getPositionalArgs(args);
      const amount = positional[0] ? parseInt(positional[0], 10) : 1;
      if (!Number.isInteger(amount) || amount < 1 || amount > 100) {
        throw new Error("Amount must be a whole number between 1 and 100.");
      }

      const selectedTypes = [];
      if (args.includes("--domain")) selectedTypes.push("domain");
      if (args.includes("--plus")) selectedTypes.push("plusGmail");
      if (args.includes("--google")) selectedTypes.push("googleMail");
      if (args.includes("--dot")) selectedTypes.push("dotGmail");
      const types =
        selectedTypes.length > 0
          ? selectedTypes
          : ["domain", "plusGmail", "googleMail", "dotGmail"];

      if (!jsonMode && !quietMode) {
        process.stderr.write(`Creating ${amount} email(s)... `);
      }

      const emails = await generateBulk(amount, types);
      saveToHistory(emails);

      if (jsonMode) {
        console.log(
          JSON.stringify(
            {
              emails,
              items: emails.map((email) => ({ email, inboxUrl: getInboxUrl(email) })),
            },
            null,
            2
          )
        );
        return;
      }

      if (quietMode) {
        for (const email of emails) console.log(email);
        return;
      }

      process.stderr.write(`${c.green}✓${c.reset}\n`);
      for (const email of emails) {
        console.log(`  ${c.cyan}${email}${c.reset} -> ${c.yellow}${getInboxUrl(email)}${c.reset}`);
      }
      return;
    }

    if (cmd === "10min" || cmd === "10m") {
      const positional = getPositionalArgs(args);
      const username = positional[0] || null;
      if (!jsonMode && !quietMode) {
        process.stderr.write("Creating 10-minute inbox... ");
      }
      const email = await generate10MinEmail(username);
      saveToHistory([email]);

      if (jsonMode) {
        console.log(JSON.stringify({ email, inboxUrl: getInboxUrl(email), ttlMinutes: 10 }, null, 2));
        return;
      }
      if (quietMode) {
        console.log(email);
        return;
      }
      process.stderr.write(`${c.green}✓${c.reset}\n`);
      console.log(`  ${c.cyan}${email}${c.reset} -> ${c.yellow}${getInboxUrl(email)}${c.reset} ${c.dim}(10 min)${c.reset}`);
      return;
    }

    if (cmd === "extend") {
      const positional = getPositionalArgs(args);
      const email = positional[0];
      if (!email) {
        throw new Error("Usage: tempgmail extend <email>");
      }
      const res = await extendEmail(email);
      if (jsonMode) {
        console.log(JSON.stringify({ email, extended: true, response: res }, null, 2));
      } else {
        console.log(`${c.green}✓ Extended 10-minute inbox:${c.reset} ${c.cyan}${email}${c.reset}`);
      }
      return;
    }

    if (cmd === "list" || cmd === "l") {
      const history = getHistory();
      if (jsonMode) {
        console.log(JSON.stringify(history, null, 2));
        return;
      }
      if (history.length === 0) {
        console.log(`${c.yellow}No email history found.${c.reset}`);
        return;
      }
      console.log(`\n${c.bold}Generated Emails (${history.length}):${c.reset}\n`);
      history.forEach((h, i) => {
        console.log(
          `  ${i + 1}. ${c.cyan}${h.email}${c.reset} ${c.dim}(${new Date(h.created_at).toLocaleString()})${c.reset} -> ${c.yellow}${getInboxUrl(h.email)}${c.reset}`
        );
      });
      console.log("");
      return;
    }

    if (cmd === "clear" || cmd === "c") {
      clearHistory();
      if (jsonMode) {
        console.log(JSON.stringify({ cleared: true }));
      } else {
        console.log(`${c.green}✓ Email history cleared.${c.reset}`);
      }
      return;
    }

    if (cmd === "inbox") {
      const positional = getPositionalArgs(args);
      const email = positional[0];
      if (!email) {
        throw new Error("Usage: tempgmail inbox <email> [--limit=20] [--from=...] [--subject=...] [--json]");
      }
      const limit = parseInt(getFlagValue(args, "limit") || "20", 10);
      const from = getFlagValue(args, "from");
      const subject = getFlagValue(args, "subject");

      if (!jsonMode) process.stderr.write(`Fetching inbox for ${email}... `);
      const messages = await getInbox(email, { limit, from, subject });

      if (jsonMode) {
        console.log(JSON.stringify({ email, count: messages.length, messages }, null, 2));
        return;
      }

      if (messages.length === 0) {
        process.stderr.write("\n");
        console.log(`${c.yellow}Inbox is empty.${c.reset}`);
        return;
      }

      process.stderr.write(`${c.green}✓ ${messages.length} message(s)${c.reset}\n\n`);
      for (const m of messages) {
        console.log(`  ${c.bold}ID:${c.reset}      ${c.cyan}${m.id}${c.reset}`);
        console.log(`  ${c.bold}From:${c.reset}    ${m.from}`);
        console.log(`  ${c.bold}Subject:${c.reset} ${m.subject}`);
        console.log(`  ${c.bold}Time:${c.reset}    ${m.time_ago}`);
        console.log("");
      }
      return;
    }

    if (cmd === "read") {
      const positional = getPositionalArgs(args);
      // Support both `tempgmail read <msgId>` and legacy `tempgmail read <email> <msgId>`
      const messageId = positional.length >= 2 ? positional[1] : positional[0];
      if (!messageId) {
        throw new Error("Usage: tempgmail read [email] <msgId> [--raw] [--json]");
      }
      const msg = await getMessage(messageId);
      if (jsonMode) {
        console.log(JSON.stringify(msg, null, 2));
        return;
      }
      if (args.includes("--raw")) {
        console.log(msg.html);
        return;
      }
      console.log(`\n${c.bold}Subject:${c.reset} ${msg.subject}`);
      console.log(`${c.bold}From:${c.reset}    ${msg.from}`);
      if (msg.date) {
        console.log(`${c.bold}Date:${c.reset}    ${new Date(msg.date * 1000).toLocaleString()}`);
      }
      console.log(`\n${msg.text}\n`);
      return;
    }

    if (cmd === "links") {
      const positional = getPositionalArgs(args);
      const messageId = positional.length >= 2 ? positional[1] : positional[0];
      if (!messageId) {
        throw new Error("Usage: tempgmail links [email] <msgId> [--json]");
      }
      const msg = await getMessage(messageId);
      if (jsonMode) {
        console.log(JSON.stringify({ id: msg.id, links: msg.links }, null, 2));
      } else if (msg.links.length === 0) {
        console.log(`${c.yellow}No links found.${c.reset}`);
      } else {
        for (const u of msg.links) console.log(u);
      }
      return;
    }

    if (cmd === "wait") {
      const positional = getPositionalArgs(args);
      const email = positional[0];
      if (!email) {
        throw new Error("Usage: tempgmail wait <email> [--timeout=120] [--from=...] [--subject=...] [--json]");
      }
      const timeout = parseInt(getFlagValue(args, "timeout") || "120", 10) * 1000;
      const interval = parseInt(getFlagValue(args, "interval") || "4", 10) * 1000;
      const from = getFlagValue(args, "from");
      const subject = getFlagValue(args, "subject");
      const ignoreExisting = !args.includes("--include-existing");

      if (!jsonMode) {
        process.stderr.write(`Waiting for new message in ${c.cyan}${email}${c.reset} (timeout: ${timeout / 1000}s)...\n`);
      }

      const msg = await waitForMessage(email, { timeout, interval, from, subject, ignoreExisting });
      if (jsonMode) {
        console.log(JSON.stringify(msg, null, 2));
        return;
      }
      console.log(`\n${c.bold}Subject:${c.reset} ${msg.subject}`);
      console.log(`${c.bold}From:${c.reset}    ${msg.from}`);
      if (msg.otp) console.log(`${c.bold}OTP:${c.reset}     ${c.green}${msg.otp}${c.reset}`);
      if (msg.links.length > 0) console.log(`${c.bold}Links:${c.reset}   ${msg.links.join(", ")}`);
      console.log(`\n${msg.text}\n`);
      return;
    }

    if (cmd === "delete" || cmd === "rm") {
      const positional = getPositionalArgs(args);
      const messageId = positional.length >= 2 ? positional[1] : positional[0];
      if (!messageId) {
        throw new Error("Usage: tempgmail delete <msgId>");
      }
      const res = await deleteMessage(messageId);
      if (jsonMode) {
        console.log(JSON.stringify({ deleted: true, id: messageId, response: res }, null, 2));
      } else {
        console.log(`${c.green}✓ Deleted message ${messageId}${c.reset}`);
      }
      return;
    }

    if (cmd === "otp") {
      const positional = getPositionalArgs(args);
      const email = positional[0];
      if (!email) {
        throw new Error("Usage: tempgmail otp <email> [--timeout=120] [--from=...] [--subject=...] [--json]");
      }
      const timeout = parseInt(getFlagValue(args, "timeout") || "120", 10) * 1000;
      const interval = parseInt(getFlagValue(args, "interval") || "4", 10) * 1000;
      const from = getFlagValue(args, "from");
      const subject = getFlagValue(args, "subject");
      const ignoreExisting = !args.includes("--include-existing");

      if (!jsonMode && !quietMode) {
        process.stderr.write(
          `Waiting for OTP in ${c.cyan}${email}${c.reset} (timeout: ${timeout / 1000}s)...\n`
        );
      }

      const result = await waitForOTP(email, {
        timeout,
        interval,
        from,
        subject,
        ignoreExisting,
        returnMessage: true,
      });

      if (jsonMode) {
        console.log(JSON.stringify(result, null, 2));
      } else if (quietMode) {
        console.log(result.otp);
      } else {
        console.log(`${c.green}✓ OTP:${c.reset} ${c.bold}${result.otp}${c.reset} ${c.dim}(from: ${result.message.from})${c.reset}`);
      }
      return;
    }

    if (cmd === "watch") {
      const positional = getPositionalArgs(args);
      const email = positional[0];
      if (!email) {
        throw new Error("Usage: tempgmail watch <email> [--interval=4] [--from=...] [--subject=...]");
      }
      const interval = parseInt(getFlagValue(args, "interval") || "4", 10) * 1000;
      const from = getFlagValue(args, "from");
      const subject = getFlagValue(args, "subject");

      const seen = new Set();
      const initial = await getInbox(email, { from, subject });
      for (const m of initial) seen.add(m.id);

      if (!jsonMode) {
        console.log(`Watching ${c.cyan}${email}${c.reset} for new messages (Ctrl+C to stop)...`);
      }

      while (true) {
        await new Promise((r) => setTimeout(r, interval));
        const messages = await getInbox(email, { from, subject });
        for (const m of messages) {
          if (seen.has(m.id)) continue;
          seen.add(m.id);
          if (jsonMode) {
            console.log(JSON.stringify(m));
          } else {
            console.log(`\n${c.green}★ New message${c.reset} (${m.time_ago})`);
            console.log(`  ${c.bold}ID:${c.reset}      ${c.cyan}${m.id}${c.reset}`);
            console.log(`  ${c.bold}From:${c.reset}    ${m.from}`);
            console.log(`  ${c.bold}Subject:${c.reset} ${m.subject}`);
          }
        }
      }
    }

    throw new Error(`Unknown command: ${cmd}. Run "tempgmail --help" for usage.`);
  } catch (err) {
    if (jsonMode) {
      console.error(JSON.stringify({ error: err.message, status: err.status ?? null }));
    } else {
      console.error(`\n${c.red}✗ Error:${c.reset} ${err.message}`);
    }
    process.exit(1);
  }
}

main();
