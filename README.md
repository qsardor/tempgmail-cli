# tempgmail

Zero-dependency disposable `@gmail.com` and `@tmpnator.live` inbox client for Node.js, Python / Google Colab, and AI agents (MCP). Receive-only, powered by Emailnator's REST API.

## Install

**Node.js (≥ 18):**
```sh
npm install -g github:qsardor/tempgmail-cli
```

**Python / Google Colab (≥ 3.9, stdlib only):**
```sh
pip install git+https://github.com/qsardor/tempgmail-cli.git
```
Or grab the single file in Colab:
```python
!curl -sO https://raw.githubusercontent.com/qsardor/tempgmail-cli/master/tempgmail.py
```

## CLI

```sh
tempgmail new [amount] [--dot|--plus|--google|--domain] [-q] [--json]
tempgmail 10min [username] [-q] [--json]
tempgmail extend <email>
tempgmail inbox <email> [--limit=20] [--from=STR] [--subject=STR] [--json]
tempgmail read <msgId> [--raw] [--json]
tempgmail links <msgId> [--json]
tempgmail wait <email> [--timeout=120] [--from=STR] [--subject=STR] [--include-existing] [--json]
tempgmail otp <email> [--timeout=120] [--from=STR] [--subject=STR] [--include-existing] [-q] [--json]
tempgmail watch <email> [--interval=4] [--from=STR] [--subject=STR] [--json]
tempgmail delete <msgId>
tempgmail list [--json]
tempgmail clear
tempgmail schema
tempgmail mcp
```

Python CLI (`tempgmail-py` or `python tempgmail.py`) supports `new`, `10min`, `extend`, `inbox`, `read`, `wait`, `otp`, and `delete` with `--json`.

## MCP Server (AI Agents)

Runs over stdio with zero dependencies:

```json
{
  "mcpServers": {
    "tempgmail": {
      "command": "tempgmail",
      "args": ["mcp"]
    }
  }
}
```

Tools: `generate_email`, `generate_10min_email`, `extend_email`, `list_inbox`, `read_message`, `wait_for_message`, `wait_for_otp`, `delete_message`.

## Code Usage

**JavaScript / TypeScript** (`src/index.d.ts` included):
```js
import { generateEmail, waitForMessage, waitForOTP } from "tempgmail";

const email = await generateEmail(["dotGmail"]);
const msg = await waitForMessage(email, { timeout: 120_000, from: "deepseek" });
console.log(msg.otp, msg.links);
```

**Python / Colab:**
```python
import tempgmail

email = tempgmail.generate_email(["dotGmail"])
msg = tempgmail.wait_for_message(email, timeout=120, sender="deepseek")
print(msg["otp"], msg["links"])
```

## Notes

- **Receive-only:** Emailnator has no send-mail endpoint.
- **Address types:** Use `--dot` (`dot.in.address@gmail.com`) for services that drop `+` aliases. `@tmpnator.live` (`10min`) starts empty but may be slower or rejected by some mailers.
- **Polling:** `wait` and `otp` ignore messages already in the inbox before polling starts (pass `--include-existing` to scan older messages).

## License

MIT
