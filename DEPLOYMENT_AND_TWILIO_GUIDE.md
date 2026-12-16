# Deployment, CI/CD, and Twilio India Guide

This guide walks through deploying Rapida Frontdesk to AWS, automating deploys with GitHub Actions, and connecting Twilio phone numbers for Indian callers without accidental billing or routing surprises.

---

## 1. What gets deployed

`template.yaml` (AWS SAM) creates:

- **DynamoDB** on-demand single table (`rapida-frontdesk`) with `GSI1` and encryption at rest.
- **Cognito** user pool (email sign-in, 12-character password policy with uppercase, lowercase, number, and symbol) plus a browser app client.
- **API Gateway** (regional, throttled) and a **Node.js 22 Lambda** running the Hono backend.
- **S3 + CloudFront** (private bucket behind Origin Access Identity) for the React SPA.
- **IAM** for the Lambda to use DynamoDB and to create/delete/password-set Cognito client accounts from the Super Admin console.

`npm run build:backend` bundles the Lambda, including the Cognito admin client, before `sam build`.

The Super Admin flow (`Admin -> Add client`) creates the client's Cognito account, sets a permanent password, and immediately saves the `UserProfile` in DynamoDB linked to the workspace. In local dev mode (`AUTH_MODE=dev`) the same flow uses the local in-memory account store and `/api/dev/login-password`.

---

## 2. Prerequisites

Install locally:

- Node.js 22 and npm 10+
- AWS CLI v2 and AWS SAM CLI (`sam --version`)
- Git
- A Gemini API key from Google AI Studio
- A Twilio account (upgrade from trial before customer-facing traffic)

Useful AWS CLI checks:

```powershell
aws sts get-caller-identity
sam --version
```

---

## 3. First manual deployment (recommended once before enabling CI/CD)

### 3.1 Local verification

```powershell
npm ci
npm run typecheck
npm test
npm run check:template
npm run build
```

### 3.2 Deploy the stack

Set your real values in the command or shell variables. Do not commit secrets.

```powershell
$env:AWS_REGION = "us-east-1"        # or ap-south-1 for lower India latency
$env:STACK_NAME = "rapida-frontdesk"
$env:GEMINI_MODEL = "gemini-2.5-flash"
$env:GEMINI_API_KEY = "<your-gemini-key>"
$env:TWILIO_AUTH_TOKEN = "<your-twilio-auth-token>"
$env:SUPER_ADMIN_EMAIL = "superadmin@yourdomain.com"
$env:SUPER_ADMIN_PASSWORD = "<12+ char SuperAdmin#Password>"
$env:ALLOWED_ORIGINS = "*"           # tighten to the CloudFront URL after first deploy

npm run build:backend

sam build --template-file template.yaml

sam deploy `
  --template-file .aws-sam/build/template.yaml `
  --stack-name $env:STACK_NAME `
  --region $env:AWS_REGION `
  --resolve-s3 `
  --capabilities CAPABILITY_IAM `
  --no-confirm-changeset `
  --no-fail-on-empty-changeset `
  --parameter-overrides `
    "StageName=prod" `
    "GeminiApiKey=$env:GEMINI_API_KEY" `
    "GeminiModel=$env:GEMINI_MODEL" `
    "TwilioAuthToken=$env:TWILIO_AUTH_TOKEN" `
    "SuperAdminEmail=$env:SUPER_ADMIN_EMAIL" `
    "SuperAdminPassword=$env:SUPER_ADMIN_PASSWORD" `
    "AllowedOrigins=$env:ALLOWED_ORIGINS"
```

Read the stack outputs:

```powershell
aws cloudformation describe-stacks `
  --stack-name $env:STACK_NAME `
  --region $env:AWS_REGION `
  --query "Stacks[0].Outputs" `
  --output table
```

You need `ApiUrl`, `UserPoolId`, `UserPoolClientId`, `FrontendBucket`, `FrontendDistributionId`, and `FrontendUrl`.

### 3.3 Build and upload the frontend

```powershell
$env:VITE_API_URL = "<ApiUrl output, no trailing slash>"
$env:VITE_AUTH_MODE = "cognito"
$env:VITE_COGNITO_USER_POOL_ID = "<UserPoolId output>"
$env:VITE_COGNITO_CLIENT_ID = "<UserPoolClientId output>"
$env:VITE_APP_NAME = "Rapida Frontdesk"

# STACK_NAME and AWS_REGION are still set from section 3.2 in this PowerShell session.
npm run build:frontend
npm run deploy:frontend
```

`deploy-frontend.mjs` syncs `frontend/dist` to the stack's bucket and invalidates CloudFront.

### 3.4 Lock CORS and sign in as the Super Admin

1. Copy the `FrontendUrl` output (for example `https://dxxxxxxxxxxxxx.cloudfront.net`).
2. Put that exact origin (no trailing slash) into `AllowedOrigins` and redeploy the stack:
   `--parameter-overrides ... "AllowedOrigins=https://dxxxxxxxxxxxxx.cloudfront.net"`.
   API Gateway CORS takes one origin; use `*` only while evaluating, not as a permanent production setting with credentials in mind. If you need multiple origins, add them at the Hono layer or put a single stable custom domain in front.
3. When `SuperAdminEmail` and `SuperAdminPassword` are set, the Lambda creates the Super Admin Cognito account on cold start with a permanent password. If you prefer to create it manually instead, configure the same email and create/confirm the user in Cognito:
   ```powershell
   $pool = "<UserPoolId output>"
   aws cognito-idp admin-create-user `
     --user-pool-id $pool `
     --username "superadmin@yourdomain.com" `
     --user-attributes Name=email,Value=superadmin@yourdomain.com Name=email_verified,Value=true Name=name,Value="Super Admin" `
     --message-action SUPPRESS
   aws cognito-idp admin-set-user-password `
     --user-pool-id $pool `
     --username "superadmin@yourdomain.com" `
     --password "<12+ char SuperAdmin#Password>" `
     --permanent
   ```
4. Sign in at `FrontendUrl` with that email/password. Because it matches `SuperAdminEmail`, the backend creates the `platform_admin` profile. Only this account is an admin; every other account uses the regular `user` role.
5. Open **Admin -> Add client**, enter the client owner's name, email, and password, and choose the business settings. The client gets a `user` profile and can immediately sign in with those credentials.

> Passwords are stored as a Cognito-managed credential (hashed by AWS), never as plaintext in DynamoDB. DynamoDB stores the linked user profile (`sub`, email, name, role, tenant).

---

## 4. GitHub Actions CI/CD setup

A workflow is included at `.github/workflows/deploy.yml`. It runs on pushes to `main` and manually via **Actions -> Deploy AWS -> Run workflow**.

### 4.1 Connect GitHub to AWS with OIDC (no long-lived AWS keys)

1. In AWS IAM, create (or reuse) the GitHub OIDC provider:
   - Provider URL: `https://token.actions.githubusercontent.com`
   - Audience: `sts.amazonaws.com`
2. Create an IAM role, for example `rapida-frontdesk-github-deploy`, with a trust policy restricted to your repository and branch:
   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Principal": {
           "Federated": "arn:aws:iam::<AWS_ACCOUNT_ID>:oidc-provider/token.actions.githubusercontent.com"
         },
         "Action": "sts:AssumeRoleWithWebIdentity",
         "Condition": {
           "StringEquals": {
             "token.actions.githubusercontent.com:aud": "sts.amazonaws.com"
           },
           "StringLike": {
             "token.actions.githubusercontent.com:sub": "repo:<GITHUB_OWNER>/<GITHUB_REPO>:ref:refs/heads/main"
           }
         }
       }
     ]
   }
   ```
3. Attach deployment permissions. The workflow creates/updates CloudFormation, Lambda, API Gateway, DynamoDB, Cognito, S3, CloudFront, and the Lambda IAM role. For a first setup, `PowerUserAccess` plus `IAMFullAccess` works, but for production scope a custom policy to the stack name/prefix and required services. At minimum it needs:
   - CloudFormation stack/change-set actions
   - S3 (SAM artifact bucket and frontend bucket sync/delete)
   - Lambda, API Gateway, DynamoDB, Cognito, CloudFront
   - IAM create/update/delete/pass role for the SAM Lambda execution role (scoped to `rapida-frontdesk-*` roles)
4. Note the role ARN.

### 4.2 Configure GitHub repository secrets and variables

In GitHub **Settings -> Secrets and variables -> Actions**:

Secrets:

| Name                  | Value                                       |
| --------------------- | ------------------------------------------- |
| `AWS_DEPLOY_ROLE_ARN` | ARN of the IAM role above                   |
| `GEMINI_API_KEY`      | Gemini API key                              |
| `TWILIO_AUTH_TOKEN`   | Twilio Auth Token (Primary Auth Token)      |
| `SUPER_ADMIN_EMAIL`   | Super admin email (or set as a variable)    |
| `SUPER_ADMIN_PASSWORD`| Super admin password (12+ chars, mixed)     |

Variables (optional with defaults):

| Name                    | Example                                 | Default            |
| ----------------------- | --------------------------------------- | ------------------ |
| `AWS_REGION`            | `us-east-1` or `ap-south-1`             | `us-east-1`        |
| `STACK_NAME`            | `rapida-frontdesk`                      | `rapida-frontdesk` |
| `STAGE_NAME`            | `prod`                                  | `prod`             |
| `GEMINI_MODEL`          | `gemini-2.5-flash`                      | `gemini-2.5-flash` |
| `SUPER_ADMIN_EMAIL`     | `superadmin@yourdomain.com`             | empty              |
| `ALLOWED_ORIGINS`       | `https://dxxxxxxxxxxxxx.cloudfront.net` | `*` if empty       |

### 4.3 What the workflow does

1. `npm ci`, typecheck, tests, and template validation.
2. Assumes the AWS role using OIDC.
3. Builds the backend bundle, runs `sam build`, and runs `sam deploy` with a SAM-managed artifact bucket (`--resolve-s3`).
4. Reads stack outputs (`ApiUrl`, `UserPoolId`, `UserPoolClientId`, `FrontendUrl`).
5. Builds the frontend with the production API/Cognito values and runs `npm run deploy:frontend` (S3 sync + CloudFront invalidation).
6. Prints the frontend URL and both Twilio webhook URLs in the workflow summary.

**First CI run tips**

- Run the workflow once with `ALLOWED_ORIGINS=*` if you have not set it yet.
- Copy `FrontendUrl` from the job summary/deploy output into the `ALLOWED_ORIGINS` variable (no trailing slash), then rerun the workflow. This makes CORS strict.
- If the stack was deployed manually first with a different region or stack name, set the matching variables before running the workflow.

---

## 5. Twilio setup for India (numbers, forwarding, webhooks, billing)

### 5.1 Choose the right number strategy

**Option A — Twilio Indian number (+91), recommended when eligible**

- Buy a Voice-capable Indian local number in Twilio.
- Twilio India numbers require regulatory compliance (KYC/regulatory bundle): business/entity details, authorized contact, and address/registration proof. Requirements change over time; complete whatever the Twilio Console asks for before or right after purchase. Unreleased numbers cannot carry traffic until approved.
- Indian callers dial a local-rate +91 number. No forwarding leg or extra carrier forwarding charges.

**Option B — Keep the existing Indian business landline/mobile and forward to a Twilio Indian number**

- Configure **conditional call forwarding** on the existing Indian number for busy / no reply / unreachable (so staff still answer first), forwarding to the Twilio +91 number.
- Forwarding happens on the Indian carrier network and may be billed per forwarded minute by that carrier (local/national forwarding rate), on top of Twilio inbound and AI usage. Check the carrier plan.
- **Avoid forwarding an Indian number to a US/UK Twilio number**: international forwarding rates can be much higher, caller experience is worse, and regulatory/routing rules add risk.
- Do not use unconditional forwarding if you want the front desk to ring first.

**Option C — International virtual number (US/UK/etc.)**

- Fine for testing from outside India. For Indian customers it is an international call for the caller, more expensive, and less likely to be dialed. Do not use as the main India customer line.

### 5.2 Configure the Twilio number webhooks

In **Twilio Console -> Phone Numbers -> Manage -> Active numbers -> your number -> Voice Configuration**:

- **A call comes in**: Webhook, `https://<ApiUrl>/webhooks/twilio/voice`, HTTP **POST**.
- **Call status changes**: `https://<ApiUrl>/webhooks/twilio/status`, HTTP **POST**.

Important details:

- `<ApiUrl>` is the exact stack output, including stage, for example `https://abc123.execute-api.ap-south-1.amazonaws.com/prod`. Do not add a trailing slash.
- Twilio signs the exact webhook URL. The Lambda validates the signature against its request URL with `TWILIO_AUTH_TOKEN`. If you later put API Gateway behind a custom domain, set `PUBLIC_API_URL` (and Twilio webhooks) to the same custom-domain base URL, otherwise signature validation and turn callbacks break.
- The app uses `<Gather input="speech" action=".../webhooks/twilio/turn">` during calls. That URL is built from the Lambda `PUBLIC_API_URL`, so it must be reachable from Twilio over HTTPS.
- `TWILIO_SKIP_SIGNATURE_VALIDATION=true` is local-only; production config rejects it. The SAM template sets it to `false`.

### 5.3 Assign the number to a client in Rapida Frontdesk

1. Sign in as the Super Admin.
2. **Admin -> Add number** (or the client can use **Phone numbers** with `phone:manage`).
3. Enter the exact E.164 number Twilio sends in the `To` parameter, for example `+919980916929`, choose the receptionist, and save.
4. The number must belong to an **active** workspace with an **enabled** receptionist. Unknown numbers, suspended workspaces, or disabled agents get a short unavailable TwiML message and no call record.
5. Place a test call. In the dashboard check **Calls** for a new record, transcript, and outcome. If you hear "not currently configured", the `To` value did not match the phone number stored in the app.

### 5.4 Transfers to a human

- The receptionist transfers to the configured `transferNumber` when a caller asks for a human or the request is beyond its scope, and falls back to the same number if the AI hits a technical error. If no transfer number is configured, it takes a message instead.
- The transfer uses Twilio `<Dial callerId="<inbound number>">` to call the transfer number. Use an Indian mobile/landline in E.164 format (`+91...`).
- The Twilio number must support outbound Voice, and your Twilio account/India number must be permitted to call Indian destinations. Trial accounts restrict outbound destinations to verified caller IDs and play trial messaging; upgrade before relying on transfers.
- Outbound transfer minutes are billed by Twilio separately from inbound minutes.

### 5.5 Billing and routing pitfalls to avoid

- **Twilio costs**: monthly number rental + per-minute inbound calls + per-minute outbound transfer calls + regulatory/fees where applicable. Check current Twilio India pricing; set Twilio billing alerts/project budget.
- **Forwarding double-billing**: the Indian carrier may charge forwarding minutes plus Twilio inbound minutes. Prefer Option A (Twilio +91 number) for India production if you can get regulatory approval.
- **Trial accounts**: limited minutes, verified-number restrictions, trial message injection. Upgrade for real clients.
- **Signature failures (403)**: usually wrong `TWILIO_AUTH_TOKEN` in AWS, wrong webhook URL (missing stage/trailing mismatch/custom domain), or Twilio account Auth Token mismatch. Rotate token in AWS secret/variable and redeploy after changing it in Twilio.
- **CORS failures in browser**: `AllowedOrigins` must exactly match `https://<FrontendUrl>` (scheme + host, no trailing slash). Redeploy backend after changing it.
- **Unknown-number calls**: assign the exact E.164 number in Admin; check Twilio's `To` and the dashboard number display.
- **Concurrency throttling**: the template reserves Lambda concurrency `2` and API Gateway throttles bursts to 20/rate 10. The 3rd simultaneous call may fail until concurrency is raised. Test with realistic concurrent calls and raise carefully with cost in mind.
- **Timeouts**: Lambda timeout is 29 seconds. Each turn calls Gemini with tool definitions synchronously; normal turns should finish well under 3 seconds, but Gemini outages/timeouts can make calls fail. Watch CloudWatch logs and Twilio Debugger.
- **India latency**: deploy the stack in `ap-south-1` (Mumbai) if most callers and Twilio PoPs are in India. CloudFront serves the dashboard globally.
- **Region/data residency**: DynamoDB and Lambda stay in the chosen AWS region; Cognito user pool is regional. Confirm this matches client/privacy commitments.
- **Knowledge document cap**: uploads over 12,000 characters are rejected immediately with `Please upload a document with 12,000 characters or less.` Keep scripts concise; do not put PIN/OTP/payment data in knowledge files.
- **Cleanup**: CloudFormation retains DynamoDB and the frontend S3 bucket on stack deletion. Release Twilio numbers separately in Twilio; delete retained AWS resources manually if you really want to remove all data.

---

## 6. Quick post-deploy checklist

- [ ] `GET https://<ApiUrl>/health` returns `status: "ok"`.
- [ ] Frontend opens at `https://<FrontendUrl>` and signs in with the Super Admin credentials from `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD`.
- [ ] `AllowedOrigins` is set to the exact CloudFront origin and backend redeployed.
- [ ] `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD` no longer contain placeholder values.
- [ ] Twilio Voice webhook POST points to `https://<ApiUrl>/webhooks/twilio/voice`.
- [ ] Twilio status callback POST points to `https://<ApiUrl>/webhooks/twilio/status`.
- [ ] `TWILIO_AUTH_TOKEN` matches Twilio Auth Token and `TWILIO_SKIP_SIGNATURE_VALIDATION` is false.
- [ ] Client number is assigned in Admin -> Add number using exact E.164.
- [ ] Test inbound call appears in Calls with a transcript and correct greeting.
- [ ] Test an after-hours call and a transfer (if configured).
- [ ] Billing alerts configured in Twilio, Google AI Studio, and AWS Budgets.

---

## 7. Optional Sarvam AI voice channel

The Twilio flow above is unchanged. To add Sarvam AI voice agents as a parallel channel (Sarvam-hosted conversation calling our tenant-scoped HTTPS tools, signed post-call webhook, optional per-tenant secrets), follow [`SARVAM_INTEGRATION_GUIDE.md`](SARVAM_INTEGRATION_GUIDE.md). The GitHub Actions workflow passes secrets `SARVAM_TOOL_SECRET` and `SARVAM_WEBHOOK_SECRET` (and optional variables `SARVAM_TOOL_SECRETS` / `SARVAM_WEBHOOK_SECRETS`) to the same SAM stack.

