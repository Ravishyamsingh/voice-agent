# Rapida Frontdesk

Rapida Frontdesk is a lightweight, multi-tenant AI voice receptionist for clinics and restaurants/food businesses.
It answers Twilio calls, uses Gemini for short tool-driven conversations, and gives each business a private dashboard.

## Product capabilities

- One login that routes the Super Admin to the master console and regular users to their workspace. Only the Super Admin is an admin; every other account has the `user` role.
- Clinic workspaces with doctor availability, working hours, appointment slots, patient reason capture, and appointment management.
- Food workspaces with knowledge-base setup, live menu and stock, order capture, pickup/delivery rules, payment status, and automatic stock decrement.
- Upload `.txt`, `.md`, `.csv`, or `.docx` knowledge bases. Gemini extracts business details, greetings, hours, routing rules, and menu drafts; missing fields remain editable before saving.
- Callback records with caller name, callback number, reference/order number, request, status, and department routing.
- Privacy guardrails that prohibit collecting UPI PINs, OTPs, passwords, or full bank/card numbers.
- Brown Girl HUT demo data seeded for local development, including menu stock, orders, routed callback messages, and a knowledge snapshot.

## Architecture

```
Twilio -> API Gateway -> Lambda/Hono -> DynamoDB
                           |
                           +-> Gemini API

Browser -> CloudFront/S3 frontend -> API Gateway
Browser authentication -> Cognito (production) or signed dev JWT (local only)
```

The backend keeps the TwiML turn loop intentionally simple: Twilio gathers speech, Lambda sends text and tool definitions to Gemini, executes validated tools, and returns the next TwiML response. Gemini Live audio streaming is not required.

## Local development

Requirements:

- Node.js 22+
- npm 10+
- A Gemini API key for live AI calls
- Twilio credentials only when connecting a real phone number

```powershell
Copy-Item .env.example .env
# Set GEMINI_API_KEY and keep AUTH_MODE=dev, STORE_MODE=memory for local work.
npm install
npm run dev
```

Open `http://localhost:5173`. In dev mode the login page has demo access for:

- Clinic user
- Restaurant user
- Super admin

The Super Admin is configured in `.env` with `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD` (placeholders are in `.env.example`). Every account created from the app gets the regular `user` role.

The backend runs on `http://localhost:3001`; Vite proxies `/api` and `/webhooks`.

## Environment

Copy `.env.example` to `.env`. Important local values:

| Variable | Local value |
| --- | --- |
| `NODE_ENV` | `development` |
| `AUTH_MODE` | `dev` |
| `STORE_MODE` | `memory` |
| `DEV_JWT_SECRET` | 24+ random characters |
| `SUPER_ADMIN_EMAIL` | Super admin login email (replace placeholder) |
| `SUPER_ADMIN_PASSWORD` | Super admin password, 12+ chars with upper/lower/number/symbol (replace placeholder) |
| `GEMINI_API_KEY` | Gemini key from Google AI Studio |
| `SEED_DEMO_DATA` | `true` for Brown Girl HUT and clinic demo data |
| `TWILIO_SKIP_SIGNATURE_VALIDATION` | `true` only for local webhook testing |

Never use `AUTH_MODE=dev`, `STORE_MODE=memory`, or skipped Twilio signature validation in production.

## Checks

```powershell
npm run typecheck
npm test
npm run build
npm run check:template
```

The frontend test configuration allows an empty test directory while UI tests are being added. Backend API and voice behavior tests run with Vitest.

## Manual AWS Console deployment (Amplify + Lambda)

If you prefer to set up AWS manually in the Console, use [`AMPLIFY_MANUAL_DEPLOYMENT_GUIDE.md`](AMPLIFY_MANUAL_DEPLOYMENT_GUIDE.md). It covers:

- GitHub repository setup and Amplify Hosting connection
- DynamoDB single-table and `GSI1` creation
- Cognito user pool and browser app client
- Lambda IAM role, function, environment variables, and deployment ZIP
- API Gateway proxy routes and the `prod` stage
- Amplify build settings, environment variables, and SPA rewrite rule
- Twilio/Sarvam webhook URLs and post-deploy checks

The manual path uses **Amplify Hosting for the frontend** and the existing **Hono API on Lambda + API Gateway** for the backend. Amplify Data/AppSync is not used because the backend is a custom REST API.

## Deploying AWS infrastructure

The SAM template creates:

- A pay-per-request DynamoDB single table with one GSI.
- A Cognito email-login user pool and browser client.
- A regional API Gateway and Node.js 22 Lambda.
- A private encrypted S3 bucket and Price Class 100 CloudFront distribution for the SPA.

The template deliberately keeps free-tier guardrails enabled: DynamoDB on-demand, no PITR by default, Lambda reserved concurrency of `2`, API Gateway throttling, a 512 MB Lambda, and CloudFront Price Class 100. Twilio phone numbers/minutes and Gemini usage are separate provider costs. For the optional Sarvam AI channel, also set `SarvamToolSecret` / `SarvamWebhookSecret` (and optional per-tenant JSON map parameters) as described in [`SARVAM_INTEGRATION_GUIDE.md`](SARVAM_INTEGRATION_GUIDE.md).

Build the backend before deployment:

```powershell
npm run build:backend
sam build --template-file template.yaml
sam deploy --guided
```

When prompted, set:

- `GeminiApiKey`
- `TwilioAuthToken`
- `SuperAdminEmail` and `SuperAdminPassword` (the single platform administrator; replace the placeholders before going live)
- `AllowedOrigins` to the browser origin, or `*` while evaluating the stack
- `SarvamToolSecret` / `SarvamWebhookSecret` (and optional `SarvamToolSecrets` / `SarvamWebhookSecrets` JSON maps) only if enabling the optional Sarvam AI channel; see [`SARVAM_INTEGRATION_GUIDE.md`](SARVAM_INTEGRATION_GUIDE.md)

The Cognito pool does not send application-specific invitations. On cold start the Lambda
creates the configured Super Admin Cognito account (verified email, permanent password) if it
does not already exist. The Super Admin can then create a client directly from **Admin -> Add client**
by entering the client owner's name, email, and password. The backend creates/confirms the Cognito
user, sets a permanent password, and links the `user` profile to the new workspace so the client
can sign in immediately. Passwords are managed by Cognito and are never stored in DynamoDB.
For backwards compatibility, an owner email without a password still creates a pending invitation
that is linked on the account's first sign-in. All non-super-admin accounts use the `user` role.

For the step-by-step manual deployment, GitHub Actions OIDC CI/CD setup, and Twilio India
number/webhook/billing guide, see [`DEPLOYMENT_AND_TWILIO_GUIDE.md`](DEPLOYMENT_AND_TWILIO_GUIDE.md).

After the stack is deployed, build and upload the frontend:

```powershell
$env:VITE_API_URL = "<ApiUrl output>"
$env:VITE_AUTH_MODE = "cognito"
$env:VITE_COGNITO_USER_POOL_ID = "<UserPoolId output>"
$env:VITE_COGNITO_CLIENT_ID = "<UserPoolClientId output>"
npm run build:frontend
npm run deploy:frontend
```

The frontend deploy script reads `FrontendBucket`, `FrontendDistributionId`, and `FrontendUrl` from the CloudFormation stack. Set `STACK_NAME` and `AWS_REGION` if they differ from the defaults.

Twilio voice webhooks should point to:

```
https://<ApiUrl>/webhooks/twilio/voice
https://<ApiUrl>/webhooks/twilio/status
```

The number's `To` value must be assigned in the Phone numbers page or by the Super Admin so calls remain tenant-scoped.

### Sarvam AI voice channel (parallel, optional)

The backend also exposes a Sarvam AI voice channel without changing the Twilio flow. Sarvam runs the live conversation and calls tenant-scoped HTTPS tools on our API; its signed post-call webhook finalizes call records and usage:

- Tool URL pattern: `https://<ApiUrl>/webhooks/sarvam/<tenantId>/tools/<toolName>` with `X-Sarvam-Tool-Secret: <SARVAM_TOOL_SECRET>`
- Post-call webhook: `https://<ApiUrl>/webhooks/sarvam/<tenantId>/call-completed` (HMAC-SHA256 verified with `SARVAM_WEBHOOK_SECRET`)
- Tenant setup manifest (authenticated): `GET /api/sarvam/manifest`

Add GitHub secrets `SARVAM_TOOL_SECRET` and `SARVAM_WEBHOOK_SECRET` (optional variables `SARVAM_TOOL_SECRETS` / `SARVAM_WEBHOOK_SECRETS` for per-tenant JSON maps) before deploying. See [`SARVAM_INTEGRATION_GUIDE.md`](SARVAM_INTEGRATION_GUIDE.md) for tool fields, response templates, webhook signatures, and Sarvam dashboard setup.

## Security and operational notes

- Cognito verifies production bearer tokens; the backend still checks tenant ownership and role permissions on every protected resource.
- Twilio signatures are validated in production using `TWILIO_AUTH_TOKEN`.
- Knowledge documents are capped at 12,000 characters. Longer uploads are rejected before any AI processing with "Please upload a document with 12,000 characters or less.", and `.docx` parsing is handled without a document service.
- Do not place payment credentials or secrets in a knowledge document. The receptionist is instructed not to request them.
- A callback is a request, not a promise. The agent never invents a callback time.
- DynamoDB records use tenant-scoped keys and conditional writes for stock changes and resource ownership.
- The SAM stack retains the database and frontend bucket during stack deletion.

## Repository layout

```
shared/    Shared domain types, Zod schemas, defaults, permissions, and prompts
backend/   Hono API, Lambda entrypoint, stores, voice loop, tools, and tests
frontend/  React/Vite/Tailwind dashboards and onboarding flows
scripts/   Build, deploy, and template checks
template.yaml
.env.example
```

## License

See `LICENSE.md`.
