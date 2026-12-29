/**
 * Zero-dependency MCP (Model Context Protocol) stdio server for tempgmail.
 * Speaks newline-delimited JSON-RPC 2.0 over stdin/stdout so any AI agent
 * (Claude, Cursor, Gemini CLI, Codex, Windsurf, etc.) can use tempgmail natively.
 */

import readline from "node:readline";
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

const require = createRequire(import.meta.url);
const pkg = require("../package.json");

const TOOLS = [
  {
    name: "generate_email",
    description:
      "Generate one or more disposable @gmail.com / @googlemail.com / custom-domain email addresses (receive-only).",
    inputSchema: {
      type: "object",
      properties: {
        count: { type: "integer", minimum: 1, maximum: 100, default: 1 },
        types: {
          type: "array",
          items: { type: "string", enum: ["domain", "plusGmail", "dotGmail", "googleMail"] },
        },
      },
    },
  },
  {
    name: "generate_10min_email",
    description:
      "Create a fresh, empty 10-minute @tmpnator.live inbox with an optional custom username (receive-only, zero old shared spam).",
    inputSchema: {
      type: "object",
      properties: {
        username: { type: "string", description: "Optional custom username before @tmpnator.live" },
      },
    },
  },
  {
    name: "extend_email",
    description: "Extend a 10-minute @tmpnator.live inbox lifetime by another 10 minutes.",
    inputSchema: {
      type: "object",
      required: ["email"],
      properties: { email: { type: "string" } },
    },
  },
  {
    name: "list_inbox",
    description: "List messages in a disposable email inbox, optionally filtered by sender or subject.",
    inputSchema: {
      type: "object",
      required: ["email"],
      properties: {
        email: { type: "string" },
        limit: { type: "integer", default: 20 },
        from: { type: "string" },
        subject: { type: "string" },
      },
    },
  },
  {
    name: "read_message",
    description: "Read a full email message by ID, including cleaned plain text, extracted OTP code, and extracted links.",
    inputSchema: {
      type: "object",
      required: ["messageId"],
      properties: { messageId: { type: "string" } },
    },
  },
  {
    name: "wait_for_message",
    description: "Poll an inbox until a new matching email arrives and return its text, extracted OTP, and links.",
    inputSchema: {
      type: "object",
      required: ["email"],
      properties: {
        email: { type: "string" },
        timeoutSec: { type: "integer", default: 120 },
        intervalSec: { type: "integer", default: 4 },
        from: { type: "string" },
        subject: { type: "string" },
        includeExisting: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "wait_for_otp",
    description: "Poll an inbox until a new email containing an OTP / verification code arrives and return the code.",
    inputSchema: {
      type: "object",
      required: ["email"],
      properties: {
        email: { type: "string" },
        timeoutSec: { type: "integer", default: 120 },
        intervalSec: { type: "integer", default: 4 },
        from: { type: "string" },
        subject: { type: "string" },
        includeExisting: { type: "boolean", default: false },
      },
    },
  },
  {
    name: "delete_message",
    description: "Delete a message by its ID.",
    inputSchema: {
      type: "object",
      required: ["messageId"],
      properties: { messageId: { type: "string" } },
    },
  },
];

async function callTool(name, args = {}) {
  switch (name) {
    case "generate_email": {
      const count = args.count ?? 1;
      const emails = await generateBulk(count, args.types);
      return { emails, items: emails.map((e) => ({ email: e, inboxUrl: getInboxUrl(e) })) };
    }
    case "generate_10min_email": {
      const email = await generate10MinEmail(args.username);
      return { email, inboxUrl: getInboxUrl(email), ttlMinutes: 10 };
    }
    case "extend_email": {
      const response = await extendEmail(args.email);
      return { email: args.email, extended: true, response };
    }
    case "list_inbox": {
      const messages = await getInbox(args.email, {
        limit: args.limit,
        from: args.from,
        subject: args.subject,
      });
      return { email: args.email, count: messages.length, messages };
    }
    case "read_message": {
      return await getMessage(args.messageId);
    }
    case "wait_for_message": {
      return await waitForMessage(args.email, {
        timeout: (args.timeoutSec ?? 120) * 1000,
        interval: (args.intervalSec ?? 4) * 1000,
        from: args.from,
        subject: args.subject,
        ignoreExisting: !args.includeExisting,
      });
    }
    case "wait_for_otp": {
      return await waitForOTP(args.email, {
        timeout: (args.timeoutSec ?? 120) * 1000,
        interval: (args.intervalSec ?? 4) * 1000,
        from: args.from,
        subject: args.subject,
        ignoreExisting: !args.includeExisting,
        returnMessage: true,
      });
    }
    case "delete_message": {
      const response = await deleteMessage(args.messageId);
      return { deleted: true, id: args.messageId, response };
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

export function startMcpServer() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req;
    try {
      req = JSON.parse(trimmed);
    } catch {
      return;
    }

    const { id, method, params } = req;
    if (id === undefined || id === null) return; // Notification, no response needed

    try {
      if (method === "initialize") {
        send({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: params?.protocolVersion || "2024-11-05",
            capabilities: { tools: {} },
            serverInfo: { name: "tempgmail", version: pkg.version },
          },
        });
        return;
      }

      if (method === "tools/list") {
        send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
        return;
      }

      if (method === "tools/call") {
        const result = await callTool(params?.name, params?.arguments || {});
        send({
          jsonrpc: "2.0",
          id,
          result: { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] },
        });
        return;
      }

      send({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      });
    } catch (err) {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: JSON.stringify({ error: err.message, status: err.status ?? null }) }],
        },
      });
    }
  });
}
