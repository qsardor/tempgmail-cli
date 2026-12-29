#!/usr/bin/env python3
"""
tempgmail.py - Zero-dependency Python client & CLI for temporary @gmail.com / @tmpnator.live inboxes.
Works out of the box on Google Colab, Linux/cloud sandboxes, Windows, and macOS (Python 3.9+ stdlib only).

Quick Colab usage:
    !curl -sO https://raw.githubusercontent.com/qsardor/tempgmail-cli/master/tempgmail.py
    import tempgmail
    email = tempgmail.generate_10min_email()
    print(email, tempgmail.get_inbox_url(email))
"""

from __future__ import annotations

import argparse
import html as html_lib
import json
import random
import re
import string
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

__version__ = "0.0.1"

BASE_URL = "https://www.emailnator.com"
TEN_MINUTE_DOMAIN = "tmpnator.live"
EMAIL_TYPES = {
    "domain": 1,
    "plusGmail": 2,
    "dotGmail": 3,
    "googleMail": 8,
}
DEFAULT_TYPES = ["domain", "plusGmail", "googleMail", "dotGmail"]
DEFAULT_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


class EmailnatorError(RuntimeError):
    def __init__(self, message: str, status: int = 0, body: Any = None):
        super().__init__(message)
        self.status = status
        self.body = body


def resolve_type_ids(types: list[str | int] | None = None) -> list[int]:
    items = types if types else DEFAULT_TYPES
    ids: list[int] = []
    for t in items:
        if isinstance(t, int) and t in EMAIL_TYPES.values():
            if t not in ids:
                ids.append(t)
        elif isinstance(t, str) and t in EMAIL_TYPES:
            v = EMAIL_TYPES[t]
            if v not in ids:
                ids.append(v)
        else:
            raise ValueError(f"Unknown email type {t!r}. Valid: {', '.join(EMAIL_TYPES)}")
    return ids


def get_inbox_url(email: str) -> str:
    encoded = urllib.parse.quote(email, safe="@+")
    return f"{BASE_URL}/inbox#{encoded}"


def html_to_text(raw_html: str = "") -> str:
    if not raw_html:
        return ""
    s = str(raw_html)
    s = re.sub(r"<!--[\s\S]*?-->", " ", s)
    s = re.sub(r"<style\b[^>]*>[\s\S]*?</style>", " ", s, flags=re.I)
    s = re.sub(r"<script\b[^>]*>[\s\S]*?</script>", " ", s, flags=re.I)
    s = re.sub(r"<head\b[^>]*>[\s\S]*?</head>", " ", s, flags=re.I)
    s = re.sub(r"<(?:br|/p|/div|/tr|/li|/h[1-6])\b[^>]*>", "\n", s, flags=re.I)
    s = re.sub(r"</?(?:b|strong|i|em|u|s|span|a|code|small|sub|sup|font)\b[^>]*>", "", s, flags=re.I)
    s = re.sub(r"<[^>]+>", " ", s)
    s = html_lib.unescape(s)
    s = re.sub(r"[ \t\r\f\v]+", " ", s)
    s = re.sub(r"\n[ \t]+", "\n", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def extract_otp(text_or_html: str, pattern: str | re.Pattern[str] | None = None) -> str | None:
    clean = html_to_text(text_or_html)
    if not clean:
        return None
    if pattern is not None:
        m = re.search(pattern, clean)
        if not m:
            return None
        return m.group(1) if m.lastindex else m.group(0)

    without_urls = re.sub(r"https?://\S+", " ", clean, flags=re.I)
    context_patterns = [
        r"(?:verification|verify|security|login|sign[- ]?in|confirmation|one[- ]?time|auth|access|reset)\s*(?:code|pin|passcode|otp|token)?\s*(?:is|:|\s)*\b(\d{4,8})\b",
        r"\b(?:otp|code|pin|passcode)\s*(?:is|:|\s)+\b(\d{4,8})\b",
        r"\b(\d{4,8})\b\s*(?:is your|is the)\s*(?:verification|security|login|confirmation|one[- ]?time|otp|code|pin)",
    ]
    for pat in context_patterns:
        m = re.search(pat, without_urls, flags=re.I)
        if m:
            return m.group(1)

    candidates = re.findall(r"\b(\d{4,8})\b", without_urls)
    filtered = [c for c in candidates if not re.match(r"^(?:19\d{2}|20[0-3]\d)$", c)]
    for c in filtered:
        if len(c) == 6:
            return c
    return filtered[0] if filtered else None


def extract_links(text_or_html: str = "") -> list[str]:
    if not text_or_html:
        return []
    raw = str(text_or_html)
    found: list[str] = []
    seen: set[str] = set()
    for m in re.finditer(r'href\s*=\s*["\'](https?://[^"\'\s<>]+)["\']', raw, flags=re.I):
        u = html_lib.unescape(m.group(1))
        if u not in seen:
            seen.add(u)
            found.append(u)
    for m in re.finditer(r'https?://[^\s<>"\')]+', html_to_text(raw), flags=re.I):
        u = re.sub(r"[.,;:!?]+$", "", m.group(0))
        if u not in seen:
            seen.add(u)
            found.append(u)
    return [
        u
        for u in found
        if not re.search(r"\.(?:png|jpe?g|gif|svg|webp|ico|css|woff2?|ttf)(?:\?|$)", u, flags=re.I)
        and not re.match(r"^https?://(?:www\.)?w3\.org\b", u, flags=re.I)
        and not re.match(r"^https?://fonts\.(?:googleapis|gstatic)\.com\b", u, flags=re.I)
    ]


def _api_request(
    path: str,
    method: str = "GET",
    body: dict[str, Any] | None = None,
    timeout: float = 15.0,
    retries: int = 2,
) -> Any:
    headers = {
        "User-Agent": DEFAULT_UA,
        "Accept": "application/json",
        "Referer": BASE_URL + "/",
        "Origin": BASE_URL,
    }
    payload = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        payload = json.dumps(body).encode("utf-8")

    last_err: Exception | None = None
    for attempt in range(retries + 1):
        req = urllib.request.Request(BASE_URL + path, data=payload, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8", "replace")
                return json.loads(raw) if raw else None
        except urllib.error.HTTPError as e:
            raw = e.read().decode("utf-8", "replace")
            try:
                data = json.loads(raw) if raw else None
            except json.JSONDecodeError:
                data = {"raw": raw}
            msg = (data or {}).get("message") or (data or {}).get("error") or f"HTTP {e.code}"
            err = EmailnatorError(f"{path} failed: {msg} (HTTP {e.code})", e.code, data)
            if (e.code == 429 or e.code >= 500) and attempt < retries:
                last_err = err
                time.sleep(0.4 * (attempt + 1))
                continue
            raise err from None
        except Exception as e:
            last_err = e
            if attempt < retries:
                time.sleep(0.4 * (attempt + 1))
                continue
            raise
    assert last_err is not None
    raise last_err


def generate_email(types: list[str | int] | None = None) -> str:
    data = _api_request("/api/generate-email", method="POST", body={"ids": resolve_type_ids(types)})
    if not data or not data.get("email"):
        raise EmailnatorError("API did not return an email address", 200, data)
    return data["email"]


def generate_bulk(count: int = 1, types: list[str | int] | None = None) -> list[str]:
    if not isinstance(count, int) or count < 1 or count > 100:
        raise ValueError("count must be an integer between 1 and 100")
    if count == 1:
        return [generate_email(types)]
    data = _api_request(
        "/api/generate-bulk-email",
        method="POST",
        body={"ids": resolve_type_ids(types), "count": count},
    )
    results = [r["email"] for r in (data or {}).get("results", []) if r.get("email")]
    if not results:
        raise EmailnatorError("Bulk API did not return any emails", 200, data)
    return results


def extend_email(email: str) -> Any:
    if not email:
        raise ValueError("email must be a non-empty string")
    return _api_request("/api/extend-email", method="POST", body={"email": email})


def generate_10min_email(username: str | None = None) -> str:
    if username:
        local = re.sub(r"[^a-zA-Z0-9._+-]", "", username.strip().split("@")[0])
        if not local:
            raise ValueError("username must contain valid email characters")
    else:
        local = "".join(random.choices(string.ascii_lowercase + string.digits, k=8))
    email = f"{local}@{TEN_MINUTE_DOMAIN}"
    extend_email(email)
    return email


def get_inbox(
    email: str,
    limit: int = 20,
    sender: str | None = None,
    subject: str | None = None,
) -> list[dict[str, Any]]:
    data = _api_request("/api/message-list", method="POST", body={"email": email, "limit": limit})
    raw = (data or {}).get("messages") or (data or {}).get("messageData") or []
    now = time.time()
    messages = []
    for m in raw:
        mid = m.get("id") or m.get("messageID") or ""
        if mid == "ADSVPN":
            continue
        ts = m.get("timestamp")
        item = {
            "id": mid,
            "from": m.get("from", ""),
            "subject": m.get("subject", ""),
            "timestamp": ts,
            "time_ago": m.get("time_ago") or m.get("time") or "",
            "locked": isinstance(ts, (int, float)) and (now - ts) > 86400,
        }
        if sender and sender.lower() not in item["from"].lower():
            continue
        if subject and subject.lower() not in item["subject"].lower():
            continue
        messages.append(item)
    return messages


def get_message(message_id: str) -> dict[str, Any]:
    encoded = urllib.parse.quote(message_id, safe="")
    data = _api_request(f"/api/message/{encoded}", method="GET")
    raw_html = (data or {}).get("content") or (data or {}).get("html") or ""
    text = (data or {}).get("text") or html_to_text(raw_html)
    subj = (data or {}).get("subject", "")
    return {
        "id": (data or {}).get("id") or message_id,
        "from": (data or {}).get("from", ""),
        "subject": subj,
        "date": (data or {}).get("date"),
        "html": raw_html,
        "text": text,
        "otp": extract_otp(f"{subj}\n{text}"),
        "links": extract_links(raw_html or text),
    }


def delete_message(message_id: str) -> Any:
    encoded = urllib.parse.quote(message_id, safe="")
    return _api_request(f"/api/delete-message/{encoded}", method="DELETE")


def wait_for_message(
    email: str,
    timeout: float = 120.0,
    interval: float = 4.0,
    ignore_existing: bool = True,
    sender: str | None = None,
    subject: str | None = None,
) -> dict[str, Any]:
    seen: set[str] = set()
    if ignore_existing:
        for m in get_inbox(email):
            seen.add(m["id"])
    deadline = time.time() + timeout
    while time.time() < deadline:
        for m in get_inbox(email, sender=sender, subject=subject):
            if m["id"] in seen:
                continue
            seen.add(m["id"])
            return get_message(m["id"])
        remaining = deadline - time.time()
        if remaining <= 0:
            break
        time.sleep(min(interval, remaining))
    raise TimeoutError("No matching message received within timeout")


def wait_for_otp(
    email: str,
    timeout: float = 120.0,
    interval: float = 4.0,
    ignore_existing: bool = True,
    sender: str | None = None,
    subject: str | None = None,
    pattern: str | re.Pattern[str] | None = None,
    return_message: bool = False,
) -> str | dict[str, Any]:
    seen: set[str] = set()
    if ignore_existing:
        for m in get_inbox(email):
            seen.add(m["id"])
    deadline = time.time() + timeout
    while time.time() < deadline:
        for m in get_inbox(email, sender=sender, subject=subject):
            if m["id"] in seen:
                continue
            seen.add(m["id"])
            full = get_message(m["id"])
            code = extract_otp(f"{full['subject']}\n{full['text']}", pattern=pattern)
            if code:
                return {"otp": code, "message": full} if return_message else code
        remaining = deadline - time.time()
        if remaining <= 0:
            break
        time.sleep(min(interval, remaining))
    raise TimeoutError("OTP not received within timeout")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="tempgmail", description="Zero-dependency temporary email CLI (receive-only)")
    parser.add_argument("--version", "-v", action="version", version=__version__)
    sub = parser.add_subparsers(dest="cmd")

    p_new = sub.add_parser("new", help="Generate 1-100 temp email(s)")
    p_new.add_argument("amount", nargs="?", type=int, default=1)
    p_new.add_argument("--dot", action="store_true")
    p_new.add_argument("--plus", action="store_true")
    p_new.add_argument("--google", action="store_true")
    p_new.add_argument("--domain", action="store_true")
    p_new.add_argument("-q", "--quiet", action="store_true")
    p_new.add_argument("--json", dest="as_json", action="store_true")

    p_10 = sub.add_parser("10min", help="Create a fresh 10-min @tmpnator.live inbox")
    p_10.add_argument("username", nargs="?")
    p_10.add_argument("-q", "--quiet", action="store_true")
    p_10.add_argument("--json", dest="as_json", action="store_true")

    p_ext = sub.add_parser("extend", help="Extend a 10-min @tmpnator.live inbox")
    p_ext.add_argument("email")
    p_ext.add_argument("--json", dest="as_json", action="store_true")

    p_in = sub.add_parser("inbox", help="List messages in an inbox")
    p_in.add_argument("email")
    p_in.add_argument("--limit", type=int, default=20)
    p_in.add_argument("--from", dest="sender")
    p_in.add_argument("--subject")
    p_in.add_argument("--json", dest="as_json", action="store_true")

    p_rd = sub.add_parser("read", help="Read a message by ID")
    p_rd.add_argument("message_id")
    p_rd.add_argument("--json", dest="as_json", action="store_true")

    p_wt = sub.add_parser("wait", help="Wait for next new message (returns text, otp, links)")
    p_wt.add_argument("email")
    p_wt.add_argument("--timeout", type=float, default=120.0)
    p_wt.add_argument("--interval", type=float, default=4.0)
    p_wt.add_argument("--from", dest="sender")
    p_wt.add_argument("--subject")
    p_wt.add_argument("--include-existing", action="store_true")
    p_wt.add_argument("--json", dest="as_json", action="store_true")

    p_otp = sub.add_parser("otp", help="Wait for next new message with an OTP")
    p_otp.add_argument("email")
    p_otp.add_argument("--timeout", type=float, default=120.0)
    p_otp.add_argument("--interval", type=float, default=4.0)
    p_otp.add_argument("--from", dest="sender")
    p_otp.add_argument("--subject")
    p_otp.add_argument("--include-existing", action="store_true")
    p_otp.add_argument("-q", "--quiet", action="store_true")
    p_otp.add_argument("--json", dest="as_json", action="store_true")

    p_del = sub.add_parser("delete", help="Delete a message by ID")
    p_del.add_argument("message_id")
    p_del.add_argument("--json", dest="as_json", action="store_true")

    args = parser.parse_args(argv)
    if not args.cmd:
        parser.print_help()
        return 0

    try:
        if args.cmd == "new":
            types = [
                name
                for flag, name in [
                    (args.domain, "domain"),
                    (args.plus, "plusGmail"),
                    (args.google, "googleMail"),
                    (args.dot, "dotGmail"),
                ]
                if flag
            ] or None
            emails = generate_bulk(args.amount, types)
            if args.as_json:
                print(json.dumps({"emails": emails, "items": [{"email": e, "inboxUrl": get_inbox_url(e)} for e in emails]}, indent=2))
            elif args.quiet:
                for e in emails:
                    print(e)
            else:
                for e in emails:
                    print(f"{e} -> {get_inbox_url(e)}")
        elif args.cmd == "10min":
            email = generate_10min_email(args.username)
            if args.as_json:
                print(json.dumps({"email": email, "inboxUrl": get_inbox_url(email), "ttlMinutes": 10}, indent=2))
            elif args.quiet:
                print(email)
            else:
                print(f"{email} -> {get_inbox_url(email)} (10 min)")
        elif args.cmd == "extend":
            res = extend_email(args.email)
            if args.as_json:
                print(json.dumps({"email": args.email, "extended": True, "response": res}, indent=2))
            else:
                print(f"Extended {args.email}")
        elif args.cmd == "inbox":
            msgs = get_inbox(args.email, limit=args.limit, sender=args.sender, subject=args.subject)
            if args.as_json:
                print(json.dumps({"email": args.email, "count": len(msgs), "messages": msgs}, indent=2))
            elif not msgs:
                print("Inbox is empty.")
            else:
                for m in msgs:
                    print(f"{m['id']} | {m['from']} | {m['subject']} ({m['time_ago']})")
        elif args.cmd == "read":
            msg = get_message(args.message_id)
            if args.as_json:
                print(json.dumps(msg, indent=2))
            else:
                print(f"Subject: {msg['subject']}\nFrom:    {msg['from']}\n\n{msg['text']}")
        elif args.cmd == "wait":
            msg = wait_for_message(
                args.email,
                timeout=args.timeout,
                interval=args.interval,
                ignore_existing=not args.include_existing,
                sender=args.sender,
                subject=args.subject,
            )
            if args.as_json:
                print(json.dumps(msg, indent=2))
            else:
                print(f"Subject: {msg['subject']}\nFrom:    {msg['from']}\nOTP:     {msg['otp']}\n\n{msg['text']}")
        elif args.cmd == "otp":
            res = wait_for_otp(
                args.email,
                timeout=args.timeout,
                interval=args.interval,
                ignore_existing=not args.include_existing,
                sender=args.sender,
                subject=args.subject,
                return_message=True,
            )
            if args.as_json:
                print(json.dumps(res, indent=2))
            elif args.quiet:
                print(res["otp"])
            else:
                print(f"OTP: {res['otp']} (from: {res['message']['from']})")
        elif args.cmd == "delete":
            res = delete_message(args.message_id)
            if args.as_json:
                print(json.dumps({"deleted": True, "id": args.message_id, "response": res}, indent=2))
            else:
                print(f"Deleted {args.message_id}")
        return 0
    except Exception as e:
        if getattr(args, "as_json", False):
            print(json.dumps({"error": str(e)}), file=sys.stderr)
        else:
            print(f"Error: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
