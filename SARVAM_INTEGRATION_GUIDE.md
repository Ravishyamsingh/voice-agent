# Sarvam AI Voice Integration Guide

This guide explains how Rapida Frontdesk runs a **Sarvam AI voice agent as a parallel voice channel** alongside the existing Twilio/TwiML flow.

- Existing Twilio code, TwiML, and webhook routes (`/webhooks/twilio/voice`, `/webhooks/twilio/turn`, `/webhooks/twilio/status`) are **unchanged** and continue to work exactly as before.
- Sarvam hosts the live voice conversation (speech-to-text, LLM, text-to-speech, telephony). Its HTTPS API tools call our backend mid-call for business logic: availability, bookings, menu, orders, and callback messages.
- When the call ends, Sarvam's signed post-call webhook finalizes the call record in our dashboard and records call usage.
- Every tenant keeps its own workspace, agents, bookings, orders, messages, and call history. Sarvam tool and webhook URLs are tenant-scoped.

---

## 1. Architecture

```
Caller -> Sarvam phone number / deployment -> Sarvam Voice Agent (live conversation)
                                                |
                                                | HTTPS API tool calls (mid-call)
                                                v
                     API Gateway -> Lambda/Hono (/webhooks/sarvam/:tenantId/tools/:toolName)
                                                |
                                                +-> existing VoiceToolbox logic
                                                +-> DynamoDB calls, appointments, reservations,
                                                    menu, orders, messages, tenant usage

Sarvam post-call webhook (signed)
   -> POST /webhooks/sarvam/:tenantId/call-completed
   -> verify HMAC-SHA256, upsert/finalize Call, store transcript, record usage
```

The integration reuses the same validated tool logic as the Twilio receptionist (`backend/src/voice/tools.ts`), so business rules (business hours, provider availability, stock, order totals, message routing, privacy redaction) are identical across both channels.

---

## 2. New server configuration

Add these environment variables locally or as GitHub Actions secrets/variables (the SAM template and workflow already pass them through):

| Variable | AWS SAM parameter | Purpose |
| --- | --- | --- |
| `SARVAM_TOOL_SECRET` | `SarvamToolSecret` | Shared secret that Sarvam HTTPS tools send in `X-Sarvam-Tool-Secret` (or `Authorization: Bearer` / `X-API-Key`). |
| `SARVAM_TOOL_SECRETS` | `SarvamToolSecrets` | Optional JSON map of per-tenant tool secrets, e.g. `{"ten_abc123":"secret-for-that-tenant"}`. Generate with `openssl rand -hex 32`. |
| `SARVAM_WEBHOOK_SECRET` | `SarvamWebhookSecret` | Signing secret from the Sarvam post-call webhook configuration (`Sarvam-Signature`). |
| `SARVAM_WEBHOOK_SECRETS` | `SarvamWebhookSecrets` | Optional JSON map of per-tenant signing secrets, e.g. `{"ten_abc123":"signing-secret-from-sarvam"}`. |
| `SARVAM_SKIP_SIGNATURE_VALIDATION` | hardcoded `"false"` in template | Local only. Never allowed when `NODE_ENV=production`. |

Notes:

- `SARVAM_TOOL_SECRET` can be a single random secret shared by all tenants; tenant path scoping still prevents one tenant's URL from touching another tenant's data. Use `SARVAM_TOOL_SECRETS` when each tenant's Sarvam workspace should hold a distinct tool secret.
- Webhook verification uses the tenant's entry in `SARVAM_WEBHOOK_SECRETS` first, then `SARVAM_WEBHOOK_SECRET`.
- Never commit real secrets to `.env` or the repository. Rotate any provider credential that was ever pasted into chat or shared over an insecure channel.

Generate a tool secret:

```bash
openssl rand -hex 32
```

---

## 3. Endpoints

All endpoints below are served by the existing API Gateway/Lambda stack.

### 3.1 Tenant manifest (authenticated dashboard user)

```http
GET /api/sarvam/manifest
Authorization: Bearer <dashboard token>
```

Returns the tenant's exact URLs, configured-secret status (booleans only, never secret values), available tool names, and examples. Requires `agent:read` permission and a workspace; the Super Admin without a workspace gets `403`.

### 3.2 HTTPS API tools (called by Sarvam mid-call)

Preferred per-tenant URL:

```text
POST /webhooks/sarvam/{tenantId}/tools/{toolName}
X-Sarvam-Tool-Secret: <SARVAM_TOOL_SECRET or tenant secret>
Content-Type: application/json
```

Generic alias (tenant supplied in query, header, or body):

```text
POST /webhooks/sarvam/tools/{toolName}?tenantId={tenantId}
```

Supported `{toolName}` values:

- `check_availability`
- `book_appointment`
- `book_reservation`
- `check_menu`
- `place_order`
- `take_message`
- `end_call`
- `transfer_to_human`

Aliases such as `book_table`, `create_appointment`, `get_menu`, `save_message` are accepted and mapped to the canonical names.

#### Request format

Sarvam's public docs do not pin down a single request-body JSON shape for HTTPS tools, so the endpoint accepts flexible, normalized input:

- camelCase or snake_case keys (`startsAt` / `starts_at`, `patientName` / `patient_name`)
- tool fields nested under `arguments`, `args`, `parameters`, `params`, `input`, or sent at the top level
- JSON strings inside fields (for example a stringified `arguments` object or `items` array)
- JSON or `application/x-www-form-urlencoded` request bodies
- call context fields sent at the top level, under `call_context`, `context`, `variables`, `metadata`, etc.

Call context fields used for call linking:

| Purpose | Accepted field names |
| --- | --- |
| Call / interaction ID | `interaction_id`, `interactionId`, `call_id`, `callId`, `conversation_id`, `conversationId` |
| Caller phone | `user_phone_number`, `userPhoneNumber`, `user_identifier` (when it is a phone number), `caller_phone`, `caller_phone_number`, `phone_number`, `from_number`, `customer_phone`, `from` |
| Agent phone | `agent_phone_number`, `agentPhoneNumber`, `agent_phone`, `to_number`, `to` |
| Local agent ID (optional) | `agentId`, `local_agent_id`; ignored if it does not match an agent in the tenant |
| Start time (optional) | `start_datetime`, `started_at`, `start_time`, `call_start_time` |

Recommended body shape for each Sarvam HTTPS tool (use Sarvam's body builder or variables available in your Sarvam agent configuration):

```json
{
  "interaction_id": "<Sarvam Interaction ID variable>",
  "user_phone_number": "<caller phone variable, if available>",
  "arguments": {
    "startsAt": "2026-06-02T10:00:00+05:30"
  }
}
```

If the Sarvam dashboard only lets you send flat fields, send tool fields at the top level together with `interaction_id` and `user_phone_number`. If it cannot include `interaction_id` and `user_phone_number`, tool calls still execute and create an internal call record, but the call may not correlate with the post-call webhook transcript; include them whenever possible.

#### Tool fields

| Tool | Required | Optional |
| --- | --- | --- |
| `check_availability` | `startsAt` (ISO 8601 with timezone offset) | `durationMinutes`, `partySize`, `providerName` |
| `book_appointment` | `patientName`, `startsAt` | `patientPhone`, `durationMinutes`, `reason`, `providerName` |
| `book_reservation` | `guestName`, `startsAt`, `partySize` | `guestPhone`, `notes` |
| `check_menu` | none | `query` |
| `place_order` | `customerName`, `items` (array of `{name, quantity}` or strings like `"2 x Paneer Tikka"`), `fulfillment` (`pickup` or `delivery`) | `customerPhone`, `address` (required for delivery), `notes` |
| `take_message` | `name`, `message` | `phone`, `department` (`admin`, `handover`, `supplier`, `general`), `reference` |
| `end_call` | none | `reason` |
| `transfer_to_human` | none | none (uses the tenant agent's `transferNumber` when configured) |

Phone numbers are normalized best-effort: `00` prefixes become `+`, 10-digit numbers become `+91XXXXXXXXXX`, and E.164 numbers are preserved. Always ask the agent to output ISO 8601 times with a timezone offset.

#### Tool response

Every tool returns HTTP `200` with a JSON body containing the same text in several convenient fields for Sarvam response templates:

```json
{
  "success": true,
  "ok": true,
  "status": "success",
  "tool": "book_appointment",
  "content": "Success: appointment confirmed for Maya Patel ...",
  "message": "Success: appointment confirmed for Maya Patel ...",
  "reply": "Success: appointment confirmed for Maya Patel ...",
  "result": "Success: appointment confirmed for Maya Patel ...",
  "outcome": "Appointment booked for Maya Patel",
  "booking_id": "apt_...",
  "bookingId": "apt_...",
  "call_id": "sarvam-interaction-id",
  "end_call": false,
  "transfer_to_human": false
}
```

- In the Sarvam tool response template, use `{{content}}` (or `{{message}}`) so the agent reads the returned text back to the caller.
- Business-level failures (for example, time slot unavailable, invalid arguments, no agent configured) also return `200` with `"success": false` and a human-readable `content` that instructs the agent. This lets the agent apologize, offer alternatives, or take a message instead of playing a generic failure fallback.
- HTTP errors are reserved for configuration/security problems: `401` invalid tool secret, `404` unknown workspace/tool, `409` call belongs to another workspace, `503` server has no Sarvam secret configured.

#### Tool-side call recording

On each tool call the backend:

1. Looks up the call by `interaction_id` (or creates it with `status: "in_progress"` if this is the first tool call of the call).
2. Executes the shared `VoiceToolbox` business logic (availability, booking/reservation, order + stock decrement, message, usage bookings increment).
3. Appends a tool entry to the call transcript and stores `outcome`, `bookingId`, and/or `messageId` on the call.

### 3.3 Post-call webhook (called by Sarvam after the call)

```text
POST /webhooks/sarvam/{tenantId}/call-completed
POST /webhooks/sarvam/{tenantId}/webhook        (alias)
```

Configure this as the post-call webhook URL in a **stored Sarvam webhook configuration** (or deployment webhook setting) so Sarvam signs the delivery. Inline/unstored URLs are not signed by Sarvam.

The backend verifies:

- `Sarvam-Signature` (accepts `sha256=<hex>`, raw hex, or base64 HMAC digest)
- `Sarvam-Timestamp` (Unix seconds; rejects timestamps more than 300 seconds from server time)
- HMAC-SHA256 over `` `${Sarvam-Timestamp}.${rawRequestBody}` `` using the tenant's webhook signing secret

Behavior:

- Payload fields supported (snake_case or camelCase): `interaction_id`, `user_phone_number`, `agent_phone_number`, `duration`, `start_datetime`, `end_datetime`, `interaction_transcript` (`{role, en_text, indic_text?}`), `final_agent_variables`, `output_agent_variables`, `metadata`, and common status/outcome aliases.
- Creates the call if no tool call created it earlier; otherwise updates the existing call.
- Sets `status: "completed"` (or maps failure/no-answer/busy aliases), `durationSeconds`, `startedAt`/`endedAt`, normalized transcript (`role: "agent"` → `assistant`, `role: "user"` → `caller`), and `outcome` (from payload/final variables, preserving a tool-recorded outcome when the webhook has none).
- Preserves `bookingId`/`messageId` set by tools, and fills them from `final_agent_variables` only if the referenced record belongs to the tenant.
- Records tenant usage (`calls + 1`, `minutes` rounded up for completed calls) **once**; replaying the same webhook returns `{ "ok": true, "duplicate": true }` without double-counting.
- Rejects a payload whose `interaction_id` already exists under a different tenant (`409`).

Example payload:

```json
{
  "app_id": "app_xxx",
  "app_version": 1,
  "deployment_id": "dep_xxx",
  "interaction_id": "sarvam-interaction-id",
  "user_phone_number": "+919876543210",
  "agent_phone_number": "+911234567890",
  "duration": 95,
  "start_datetime": "2026-06-01T13:58:00.000Z",
  "end_datetime": "2026-06-01T13:59:35.000Z",
  "interaction_transcript": [
    { "role": "agent", "en_text": "Hello, how can I help?" },
    { "role": "user", "en_text": "I need an appointment tomorrow." }
  ],
  "final_agent_variables": {},
  "metadata": {}
}
```

---

## 4. Configure Sarvam

Sarvam agent/tool authoring is only available through the Sarvam dashboard or its MCP server (`https://mcp.sarvam.ai/voice-agents`, OAuth SSO) — the public Sarvam API does not expose agent/tool CRUD endpoints. Use the steps below in Sarvam's dashboard (or MCP with your own account login).

1. **Deploy the updated stack** with `SarvamToolSecret` and `SarvamWebhookSecret` (see section 6). Sign in to Rapida Frontdesk as the tenant owner and open `GET /api/sarvam/manifest` (or call it with your dashboard token) to copy the tenant's exact URLs and agent IDs.
2. **Create one HTTPS tool per action** in the Sarvam agent's Tools section (for example, `check_availability`, `book_appointment`, `book_reservation`, `check_menu`, `place_order`, `take_message`, `end_call`):
   - Method: `POST`
   - URL: `https://<ApiUrl>/webhooks/sarvam/<tenantId>/tools/<toolName>`
   - Auth/headers: custom header `X-Sarvam-Tool-Secret: <SARVAM_TOOL_SECRET>` (or API key/Bearer with the same secret) and `Content-Type: application/json`
   - Body: send the tool's parameters plus call context (`interaction_id`, `user_phone_number`) using the variables available in the Sarvam tool builder; both nested `arguments` and flat fields are accepted
   - Response template: `{{content}}`
   - Configure a friendly failure fallback message such as "I'm having trouble checking that right now. I can take a message instead."
   - Only allow Sarvam's documented egress IPs if you add an allowlist/WAF in front of API Gateway (`4.213.167.70`, `35.154.84.150`), noting custom allowlists are optional since the tool secret is already required.
3. **Instruct the agent** in its system prompt to always call `check_availability` before `book_appointment`/`book_reservation`, always call `check_menu` before quoting dishes or calling `place_order`, read back bookings/orders, never collect payment credentials, and use `take_message` when unsure. You can reuse the business context from the tenant's agent settings via `GET /api/sarvam/manifest` and the dashboard.
4. **Create a stored webhook config** in Sarvam for the post-call event:
   - URL: `https://<ApiUrl>/webhooks/sarvam/<tenantId>/call-completed`
   - Copy the signing secret Sarvam shows into `SARVAM_WEBHOOK_SECRET` (or the tenant entry in `SARVAM_WEBHOOK_SECRETS`) and redeploy/update the Lambda environment.
   - Attach that webhook config to the agent deployment.
5. **Telephony / deployment**:
   - Create or connect an inbound deployment/number in Sarvam (Indian landline numbers from Sarvam are rented per number, currently listed at about ₹59 per 30 days; KYC is required; agent minutes are pay-as-you-go around ₹3.50/min plus telephony pulse charges around ₹0.20 per 30 seconds — confirm current Sarvam pricing before launch).
   - If you use Sarvam's telephony, the number routes to the Sarvam agent, not to our Twilio webhook. Existing Twilio numbers continue to route to `/webhooks/twilio/...` untouched.
   - To control cost during initial testing, use a low volume test number/agent and short prompt; monitor Sarvam usage and set billing alerts.

---

## 5. Testing

### 5.1 Automated tests

```powershell
npm run typecheck
npm run test
npm run check:template
```

`backend/test/sarvam.test.ts` covers tool auth, per-tenant isolation, flexible payload parsing, appointment booking, ordering, form-encoded messages, webhook signature verification, usage idempotency, and the manifest endpoint.

### 5.2 Local smoke test (with `AUTH_MODE=dev`/`STORE_MODE=memory`)

Set local `.env` values:

```env
SARVAM_TOOL_SECRET=local-test-tool-secret
SARVAM_WEBHOOK_SECRET=local-test-webhook-secret
SEED_DEMO_DATA=true
```

Start the backend and check a tool call (replace `<tenantId>` with a real tenant ID from the seeded data or the manifest):

```powershell
curl.exe -X POST "http://localhost:3001/webhooks/sarvam/<tenantId>/tools/check_availability" `
  -H "Content-Type: application/json" `
  -H "X-Sarvam-Tool-Secret: local-test-tool-secret" `
  -d '{"interaction_id":"local_test_call_1","user_phone_number":"+919876543210","arguments":{"startsAt":"2026-06-02T14:00:00.000Z"}}'
```

Signed webhook smoke test example (Linux/macOS shell; adjust body/timestamp):

```bash
BODY='{"interaction_id":"local_test_call_1","duration":60,"interaction_transcript":[{"role":"agent","en_text":"Hello"},{"role":"user","en_text":"Hi"}]}'
TS=$(date +%s)
SIG=$(printf '%s.%s' "$TS" "$BODY" | openssl dgst -sha256 -hmac "local-test-webhook-secret" -hex | awk '{print $NF}')
curl -X POST "http://localhost:3001/webhooks/sarvam/<tenantId>/call-completed" \
  -H "Content-Type: application/json" \
  -H "Sarvam-Timestamp: $TS" \
  -H "Sarvam-Signature: sha256=$SIG" \
  -d "$BODY"
```

For local-only webhook debugging you may set `SARVAM_SKIP_SIGNATURE_VALIDATION=true`; production rejects this setting.

### 5.3 Production checklist

- [ ] `SARVAM_TOOL_SECRET` / `SARVAM_WEBHOOK_SECRET` (or per-tenant maps) set in GitHub secrets/variables and deployed to the Lambda.
- [ ] `GET /api/sarvam/manifest` returns the expected tenant URLs and `configured` flags are `true`.
- [ ] Each Sarvam tool uses the tenant URL, `X-Sarvam-Tool-Secret` header, and `{{content}}` response template.
- [ ] Each Sarvam agent deployment references the stored post-call webhook pointing to `/webhooks/sarvam/<tenantId>/call-completed`.
- [ ] Test call appears in Rapida Frontdesk Calls with transcript and outcome; bookings/orders/messages land in the correct tenant workspace.
- [ ] Existing Twilio test call still works unchanged.
- [ ] Sarvam post-call webhook deliveries show HTTP 200 in Sarvam logs; CloudWatch shows `sarvam.tool.executed` and `sarvam.webhook.finalized` without errors.
- [ ] Provider credentials shared in chat have been rotated, and billing alerts are configured.

---

## 6. Deployment wiring

`template.yaml` adds the `SarvamToolSecret`, `SarvamToolSecrets`, `SarvamWebhookSecret`, and `SarvamWebhookSecrets` parameters (all `NoEcho`) and maps them to the Lambda environment variables above; existing Twilio/Gemini parameters are unchanged.

`.github/workflows/deploy.yml` passes:

- secrets `SARVAM_TOOL_SECRET`, `SARVAM_WEBHOOK_SECRET`
- variables `SARVAM_TOOL_SECRETS`, `SARVAM_WEBHOOK_SECRETS`

Add these in GitHub **Settings -> Secrets and variables -> Actions** before pushing to `main` or running **Deploy AWS** manually. After deployment, the workflow summary prints the Sarvam URL patterns.

---

## 7. Operational notes and limits

- **Unknown/missing tool secret**: `401`; missing server secret: `503` (`Sarvam integration is not configured on the server`). Configure the secret in AWS and in Sarvam tool headers.
- **Webhook signature failures**: check that the Lambda has the same signing secret as the stored Sarvam webhook config, that the endpoint uses the raw body, and that the server clock/Lambda timestamp is within 5 minutes. Use `/call-completed` (or `/webhook`) under the correct tenant path.
- **No audio stored in Lambda**: Sarvam handles audio; our call record stores text transcripts from the post-call webhook and tool entries from mid-call calls.
- **Call correlation**: including Sarvam's interaction ID (`interaction_id` or equivalent) in every tool call is important so tool-created calls and post-call webhook transcripts merge into one dashboard call. If the tool body cannot include it, the post-call webhook still creates the final call record, but mid-call tool entries will be on a separate record.
- **Twilio untouched**: `/webhooks/twilio/voice`, `/turn`, `/status`, `VoiceService`, and the Twilio TwiML flow remain intact for existing numbers.
