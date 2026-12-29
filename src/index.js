/**
 * tempgmail - Zero-dependency @gmail.com temp mail client & CLI
 * Reverse-engineered Emailnator v2 REST API (Next.js)
 * No browser, no cookies, no XSRF token, no dependencies.
 */

export const BASE_URL = "https://www.emailnator.com";
export const TEN_MINUTE_DOMAIN = "tmpnator.live";

export const EMAIL_TYPES = Object.freeze({
  domain: 1,
  plusGmail: 2,
  dotGmail: 3,
  googleMail: 8,
});

const DEFAULT_TYPE_NAMES = ["domain", "plusGmail", "googleMail", "dotGmail"];
const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const DEFAULT_TIMEOUT_MS = 15_000;

export class EmailnatorError extends Error {
  constructor(message, status = 0, body = null) {
    super(message);
    this.name = "EmailnatorError";
    this.status = status;
    this.body = body;
  }
}

function isSessionObject(val) {
  return (
    val !== null &&
    typeof val === "object" &&
    !Array.isArray(val) &&
    ("cookies" in val || "xsrf" in val || "base" in val || "version" in val)
  );
}

/**
 * Convert type names (e.g. ['dotGmail', 'plusGmail']) or numeric IDs ([2, 3])
 * into Emailnator v2 numeric type IDs.
 */
export function resolveTypeIds(types = DEFAULT_TYPE_NAMES) {
  const list = Array.isArray(types) && types.length > 0 ? types : DEFAULT_TYPE_NAMES;
  const ids = [];
  for (const t of list) {
    if (typeof t === "number" && Object.values(EMAIL_TYPES).includes(t)) {
      ids.push(t);
    } else if (typeof t === "string" && t in EMAIL_TYPES) {
      ids.push(EMAIL_TYPES[t]);
    } else {
      throw new TypeError(
        `Unknown email type "${t}". Valid types: ${Object.keys(EMAIL_TYPES).join(", ")}`
      );
    }
  }
  return [...new Set(ids)];
}

/**
 * Build the web inbox URL for a given Emailnator address.
 */
export function getInboxUrl(email) {
  return `${BASE_URL}/inbox#${encodeURIComponent(email).replace(/%40/g, "@").replace(/%2B/g, "+")}`;
}

/**
 * Strip HTML/CSS/scripts and decode common HTML entities into clean readable text.
 */
export function htmlToText(html = "") {
  if (!html) return "";
  return String(html)
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, " ")
    .replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<\/?(?:b|strong|i|em|u|s|span|a|code|small|sub|sup|font)\b[^>]*>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Extract an OTP / verification code from plain text or HTML.
 * When no custom pattern is provided, prefers codes near OTP keywords before
 * falling back to standalone 4-8 digit numbers (ignoring common years/URLs).
 */
export function extractOTP(input, pattern = null) {
  const clean = htmlToText(input);
  if (!clean) return null;

  if (pattern instanceof RegExp) {
    const m = clean.match(pattern);
    return m ? (m[1] ?? m[0]) : null;
  }

  // Strip URLs so numeric IDs inside links don't false-match
  const withoutUrls = clean.replace(/https?:\/\/\S+/gi, " ");

  // 1. Contextual match near OTP/verification keywords
  const contextPatterns = [
    /(?:verification|verify|security|login|sign[- ]?in|confirmation|one[- ]?time|auth|access|reset)\s*(?:code|pin|passcode|otp|token)?\s*(?:is|:|\s)*\b(\d{4,8})\b/i,
    /\b(?:otp|code|pin|passcode)\s*(?:is|:|\s)+\b(\d{4,8})\b/i,
    /\b(\d{4,8})\b\s*(?:is your|is the)\s*(?:verification|security|login|confirmation|one[- ]?time|otp|code|pin)/i,
  ];
  for (const re of contextPatterns) {
    const m = withoutUrls.match(re);
    if (m?.[1]) return m[1];
  }

  // 2. Fallback: standalone 4-8 digit code, preferring 6-digit codes and skipping 19xx/20xx years
  const candidates = [...withoutUrls.matchAll(/\b(\d{4,8})\b/g)].map((m) => m[1]);
  const filtered = candidates.filter((c) => !/^(?:19\d{2}|20[0-3]\d)$/.test(c));
  const sixDigit = filtered.find((c) => c.length === 6);
  if (sixDigit) return sixDigit;
  return filtered[0] ?? null;
}

/**
 * Extract unique http(s) links from HTML (href attributes) and plain text,
 * filtering out static image/stylesheet/schema URLs.
 */
export function extractLinks(htmlOrText = "") {
  if (!htmlOrText) return [];
  const raw = String(htmlOrText);
  const found = new Set();

  for (const m of raw.matchAll(/href\s*=\s*["'](https?:\/\/[^"'\s<>]+)["']/gi)) {
    found.add(m[1].replace(/&amp;/g, "&"));
  }
  for (const m of htmlToText(raw).matchAll(/https?:\/\/[^\s<>"')]+/gi)) {
    found.add(m[0].replace(/[.,;:!?]+$/, ""));
  }

  return [...found].filter(
    (u) =>
      !/\.(?:png|jpe?g|gif|svg|webp|ico|css|woff2?|ttf)(?:\?|$)/i.test(u) &&
      !/^https?:\/\/(?:www\.)?w3\.org\b/i.test(u) &&
      !/^https?:\/\/fonts\.(?:googleapis|gstatic)\.com\b/i.test(u)
  );
}

async function apiRequest(path, options = {}) {
  const {
    method = "GET",
    body = undefined,
    timeout = DEFAULT_TIMEOUT_MS,
    retries = 2,
    signal = undefined,
    fetchImpl = globalThis.fetch,
  } = options;

  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const signals = [AbortSignal.timeout(timeout)];
    if (signal) signals.push(signal);
    const combinedSignal =
      signals.length > 1 && typeof AbortSignal.any === "function"
        ? AbortSignal.any(signals)
        : signals[0];

    try {
      const res = await fetchImpl(BASE_URL + path, {
        method,
        headers: {
          "User-Agent": DEFAULT_UA,
          Accept: "application/json",
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
          Referer: BASE_URL + "/",
          Origin: BASE_URL,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: combinedSignal,
      });

      let data = null;
      const text = await res.text();
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = { raw: text };
        }
      }

      if (res.ok) return data;

      const msg = data?.message || data?.error || `Request failed (${res.status})`;
      const err = new EmailnatorError(`${path} failed: ${msg} (HTTP ${res.status})`, res.status, data);

      // Retry only on rate-limit or transient server errors
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        lastError = err;
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        continue;
      }
      throw err;
    } catch (err) {
      if (err instanceof EmailnatorError) throw err;
      if (signal?.aborted) throw err;
      lastError = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        continue;
      }
      throw lastError;
    }
  }
  throw lastError;
}

/**
 * Backward-compatible session helper.
 * Emailnator v2 no longer requires cookies or XSRF tokens.
 */
export async function getSession() {
  return { base: BASE_URL, version: 2, cookies: {}, xsrf: null };
}

/**
 * Generate a single disposable email address.
 * Supports both `generateEmail(types?)` and legacy `generateEmail(session, types?)`.
 */
export async function generateEmail(typesOrSession = DEFAULT_TYPE_NAMES, maybeTypes = undefined) {
  const types = isSessionObject(typesOrSession)
    ? (maybeTypes ?? DEFAULT_TYPE_NAMES)
    : typesOrSession;
  const ids = resolveTypeIds(types);
  const data = await apiRequest("/api/generate-email", {
    method: "POST",
    body: { ids },
  });
  if (!data?.email) {
    throw new EmailnatorError("API did not return an email address", 200, data);
  }
  return data.email;
}

/**
 * Generate multiple disposable email addresses in one API request.
 * Supports `generateBulk(count, types?)`.
 */
export async function generateBulk(count = 1, types = DEFAULT_TYPE_NAMES) {
  const n = Number(count);
  if (!Number.isInteger(n) || n < 1 || n > 100) {
    throw new RangeError("count must be an integer between 1 and 100");
  }
  if (n === 1) {
    return [await generateEmail(types)];
  }
  const ids = resolveTypeIds(types);
  const data = await apiRequest("/api/generate-bulk-email", {
    method: "POST",
    body: { ids, count: n },
  });
  const results = Array.isArray(data?.results) ? data.results.map((r) => r.email).filter(Boolean) : [];
  if (results.length === 0) {
    throw new EmailnatorError("Bulk API did not return any email addresses", 200, data);
  }
  return results;
}

/**
 * Create a fresh 10-minute inbox on tmpnator.live (optionally with a custom username)
 * and register/activate it via /api/extend-email.
 */
export async function generate10MinEmail(username = null) {
  const localPart = username
    ? String(username).trim().replace(/@.*$/, "").replace(/[^a-zA-Z0-9._+-]/g, "")
    : (Math.random() + 1).toString(36).slice(2, 10);
  if (!localPart) {
    throw new TypeError("username must contain valid email characters");
  }
  const email = `${localPart}@${TEN_MINUTE_DOMAIN}`;
  await extendEmail(email);
  return email;
}

/**
 * Extend the 10-minute lifetime of a tmpnator.live address.
 */
export async function extendEmail(arg1, arg2 = undefined) {
  const email = isSessionObject(arg1) ? arg2 : arg1;
  if (!email || typeof email !== "string") {
    throw new TypeError("email must be a non-empty string");
  }
  return await apiRequest("/api/extend-email", {
    method: "POST",
    body: { email },
  });
}

/**
 * List inbox messages for an email address.
 * Supports both `getInbox(email, options?)` and legacy `getInbox(session, email, options?)`.
 */
export async function getInbox(emailOrSession, emailOrOptions = {}, maybeOptions = {}) {
  const isLegacy = isSessionObject(emailOrSession);
  const email = isLegacy ? emailOrOptions : emailOrSession;
  const options = isLegacy ? maybeOptions : (emailOrOptions || {});

  if (!email || typeof email !== "string") {
    throw new TypeError("email must be a non-empty string");
  }

  const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : 20;
  const data = await apiRequest("/api/message-list", {
    method: "POST",
    body: { email, limit },
    signal: options.signal,
  });

  const raw = Array.isArray(data?.messages)
    ? data.messages
    : Array.isArray(data?.messageData)
      ? data.messageData
      : [];

  const now = Date.now();
  let messages = raw
    .filter((m) => (m.id ?? m.messageID) !== "ADSVPN")
    .map((m) => {
      const id = m.id ?? m.messageID ?? "";
      const ts = typeof m.timestamp === "number" ? m.timestamp : null;
      return {
        id,
        messageID: id,
        from: m.from ?? "",
        subject: m.subject ?? "",
        timestamp: ts,
        time_ago: m.time_ago ?? m.time ?? "",
        time: m.time_ago ?? m.time ?? "",
        locked: ts !== null && now - ts * 1000 > 86_400_000,
      };
    });

  if (options.from) {
    const needle = String(options.from).toLowerCase();
    messages = messages.filter((m) => m.from.toLowerCase().includes(needle));
  }
  if (options.subject) {
    const needle = String(options.subject).toLowerCase();
    messages = messages.filter((m) => m.subject.toLowerCase().includes(needle));
  }

  return messages;
}

/**
 * Fetch a full message by ID.
 * Supports `getMessage(messageId)` and legacy `getMessage(session, email, messageId)` or `getMessage(email, messageId)`.
 */
export async function getMessage(arg1, arg2 = undefined, arg3 = undefined) {
  let messageId;
  if (isSessionObject(arg1)) {
    messageId = arg3 ?? arg2;
  } else if (arg2 !== undefined && typeof arg2 === "string") {
    messageId = arg2;
  } else {
    messageId = arg1;
  }

  if (!messageId || typeof messageId !== "string") {
    throw new TypeError("messageId must be a non-empty string");
  }

  const data = await apiRequest(`/api/message/${encodeURIComponent(messageId)}`, {
    method: "GET",
  });

  const html = data?.content ?? data?.html ?? "";
  const text = data?.text ?? htmlToText(html);
  const subject = data?.subject ?? "";

  return {
    id: data?.id ?? messageId,
    from: data?.from ?? "",
    subject,
    date: data?.date ?? null,
    content: html,
    html,
    text,
    otp: extractOTP(`${subject}\n${text}`),
    links: extractLinks(html || text),
  };
}

/**
 * Delete a message by ID.
 */
export async function deleteMessage(arg1, arg2 = undefined) {
  const messageId = isSessionObject(arg1) ? arg2 : arg1;
  if (!messageId || typeof messageId !== "string") {
    throw new TypeError("messageId must be a non-empty string");
  }
  return await apiRequest(`/api/delete-message/${encodeURIComponent(messageId)}`, {
    method: "DELETE",
  });
}

/**
 * Poll inbox until a new matching message arrives and return its full content.
 * By default (`ignoreExisting: true`), ignores messages already in the inbox before polling starts.
 */
export async function waitForMessage(emailOrSession, emailOrOptions = {}, maybeOptions = {}) {
  const isLegacy = isSessionObject(emailOrSession);
  const email = isLegacy ? emailOrOptions : emailOrSession;
  const options = isLegacy ? maybeOptions : (emailOrOptions || {});

  const {
    timeout = 120_000,
    interval = 4_000,
    ignoreExisting = true,
    from = undefined,
    subject = undefined,
    signal = undefined,
  } = options;

  const seen = new Set();
  if (ignoreExisting) {
    const initial = await getInbox(email, { signal });
    for (const m of initial) seen.add(m.id);
  }

  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error("Aborted while waiting for message");

    const messages = await getInbox(email, { from, subject, signal });
    for (const msg of messages) {
      if (seen.has(msg.id)) continue;
      seen.add(msg.id);
      return await getMessage(msg.id);
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await new Promise((r) => setTimeout(r, Math.min(interval, remaining)));
  }

  throw new Error("No matching message received within timeout");
}

/**
 * Wait for an email containing an OTP code and return the extracted code.
 * Supports both `waitForOTP(email, options?)` and legacy `waitForOTP(session, email, options?)`.
 */
export async function waitForOTP(emailOrSession, emailOrOptions = {}, maybeOptions = {}) {
  const isLegacy = isSessionObject(emailOrSession);
  const email = isLegacy ? emailOrOptions : emailOrSession;
  const options = isLegacy ? maybeOptions : (emailOrOptions || {});

  const {
    timeout = 120_000,
    interval = 4_000,
    pattern = null,
    ignoreExisting = true,
    from = undefined,
    subject = undefined,
    returnMessage = false,
    signal = undefined,
  } = options;

  const seen = new Set();
  if (ignoreExisting) {
    const initial = await getInbox(email, { signal });
    for (const m of initial) seen.add(m.id);
  }

  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new Error("Aborted while waiting for OTP");

    const messages = await getInbox(email, { from, subject, signal });
    for (const msg of messages) {
      if (seen.has(msg.id)) continue;
      seen.add(msg.id);
      const full = await getMessage(msg.id);
      const code = extractOTP(`${full.subject}\n${full.text}`, pattern);
      if (code) {
        return returnMessage ? { otp: code, message: full } : code;
      }
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await new Promise((r) => setTimeout(r, Math.min(interval, remaining)));
  }

  throw new Error("OTP not received within timeout");
}

/**
 * Convenience helper: create a fresh disposable email and return bound helpers.
 */
export async function createAndWaitOTP(options = {}) {
  const session = await getSession();
  const email = await generateEmail(options.types);
  return {
    email,
    session,
    inboxUrl: getInboxUrl(email),
    getInbox: (opts) => getInbox(email, opts),
    waitForMessage: (opts) => waitForMessage(email, { ...options, ...opts }),
    waitForOTP: (opts) => waitForOTP(email, { ...options, ...opts }),
  };
}
