# Manual AWS Console Deployment: Amplify + Cognito + DynamoDB + Lambda

This guide sets up the production deployment **manually in the AWS Console**:

| Layer | AWS service |
| --- | --- |
| Frontend | **AWS Amplify Hosting** (Vite/React SPA) |
| Backend API | **AWS Lambda + API Gateway** (the existing Hono API) |
| Authentication | **Amazon Cognito** |
| Database | **Amazon DynamoDB** |

> **Important:** this project's backend is a custom Hono REST API, not an Amplify Data/AppSync API. Amplify Hosting is used for the frontend and its GitHub build pipeline. The API is deployed as a Lambda function behind API Gateway so the existing `/api/*` and `/webhooks/*` routes keep working unchanged. You do **not** need Amplify Data/AppSync for this repo.

Use the **same AWS region** for DynamoDB, Lambda, and API Gateway. The examples use `ap-south-1` (Mumbai), which is the recommended region for India. Replace it everywhere if you choose another region.

The Cognito user pool normally lives in the same region too. If you created it in a different region (for example the Console default `us-east-1`), set the Lambda variable `COGNITO_REGION` to the user pool's region and use that region in the Cognito IAM resource ARN. The browser app only needs the pool ID and app client ID; Amplify reads the region from the pool ID prefix (`us-east-1_...`).

---

## 1. Before you start

You need:

- An AWS account with permission to create DynamoDB tables, Cognito user pools, IAM roles, Lambda functions, and API Gateway APIs.
- A GitHub account and the repository containing this code.
- Node.js 22 and npm on your computer.
- A Gemini API key (for the AI conversation).
- Optional: Twilio Auth Token and Sarvam secrets.

Recommended account hygiene:

- Do not use the AWS root user for day-to-day work. Create an IAM user with MFA and administrator access for the initial setup, or use IAM Identity Center.
- Do not commit `.env`, API keys, passwords, or Twilio/Sarvam secrets to GitHub.
- Use a budget/alarm in AWS Billing so you are not surprised by usage.

Naming used in this guide:

| Item | Example value |
| --- | --- |
| AWS region | `ap-south-1` |
| DynamoDB table | `rapida-frontdesk` |
| Cognito user pool | `rapida-frontdesk-users` |
| Cognito app client | `rapida-frontdesk-web` |
| Lambda function | `rapida-frontdesk-api` |
| API Gateway API | `rapida-frontdesk-api` |
| API stage | `prod` |
| Amplify app | `rapida-frontdesk` |

You can change the names, but keep every reference consistent.

---

## 2. GitHub setup

### 2.1 Create the repository

If the repository is not on GitHub yet:

```powershell
cd "D:\voice ai\voice-agent"
git init -b main
git add .
git commit -m "Initial commit"
```

Create an empty repository on GitHub (do not add a README, `.gitignore`, or license there), then:

```powershell
git remote add origin https://github.com/<YOUR_GITHUB_USER>/<YOUR_REPO>.git
git push -u origin main
```

If the repository already exists:

```powershell
git remote -v
git push -u origin main
```

### 2.2 Confirm secrets are not committed

```powershell
git status
git ls-files | Select-String -Pattern "^\.env$"
```

The second command should return nothing. The repo already ignores `.env`, `.env.*`, build output, and `node_modules`.

### 2.3 GitHub Actions note

The optional SAM deployment workflow is now **manual-only** (`workflow_dispatch`). Amplify uses its own GitHub webhook, so a normal push will not run the SAM workflow. If you later want SAM/GitHub Actions deployment, add the required AWS OIDC secrets and re-enable the `push` trigger in `.github/workflows/deploy.yml`.

### 2.4 Connect GitHub to Amplify later

When you create the Amplify app in section 7, AWS will ask you to authorize GitHub. Give Amplify access to this repository only (not all repositories) if possible.

---

## 3. DynamoDB setup

The backend uses a **single-table design**. All entities are stored in one table with a generic partition/sort key and one global secondary index.

### 3.1 Create the table

AWS Console → **DynamoDB** → **Tables** → **Create table**.

| Field | Value |
| --- | --- |
| Table name | `rapida-frontdesk` |
| Partition key | `pk` — String |
| Sort key | `sk` — String |
| Table settings | Customize settings |
| Capacity mode | **On-demand** |
| Encryption | AWS owned key (default) or AWS managed key |
| Point-in-time recovery | Off for free-tier testing; enable for production if you want backups |

Create the table.

### 3.2 Create the GSI

Open the table → **Indexes** → **Create index**.

| Field | Value |
| --- | --- |
| Index name | `GSI1` |
| Partition key | `gsi1pk` — String |
| Sort key | `gsi1sk` — String |
| Attribute projections | **All** |
| Capacity mode | On-demand |

The name `GSI1` is case-sensitive. The backend uses it to list tenants, users, calls, bookings, and other tenant-scoped data. If the name is different, the API will fail with DynamoDB validation errors.

### 3.3 Note the table ARN

Copy the table ARN from the table's **Overview** page. It looks like:

```text
arn:aws:dynamodb:ap-south-1:123456789012:table/rapida-frontdesk
```

You will use it in the Lambda IAM policy.

### 3.4 Do not seed demo data in production

The Lambda environment will set `SEED_DEMO_DATA=false`. The Super Admin creates real client workspaces from the app. Demo data is only for local development.

---

## 4. Cognito setup

### 4.1 Create the user pool

AWS Console → **Cognito** → **User pools** → **Create user pool**.

Configure:

| Setting | Value |
| --- | --- |
| User pool name | `rapida-frontdesk-users` |
| Sign-in options | **Email** |
| Allow email sign-in | Enabled |
| Self-service sign-up | **Disabled** (the Super Admin creates users) |
| Password policy | Minimum 12 characters; require uppercase, lowercase, numbers, and symbols |
| MFA | No MFA for initial setup (enable later if required) |
| Account recovery | Email only |
| Email provider | Cognito default email for initial setup |
| User pool deletion protection | Optional; enable for production |

Create the pool.

### 4.2 Create the browser app client

Open the user pool → **App integration** → **App clients** → **Create app client**.

| Setting | Value |
| --- | --- |
| App client name | `rapida-frontdesk-web` |
| Client secret | **Do not generate a client secret** (browser app) |
| Authentication flows | `ALLOW_USER_PASSWORD_AUTH`, `ALLOW_USER_SRP_AUTH`, `ALLOW_REFRESH_TOKEN_AUTH` |
| Prevent user existence errors | Enabled |
| Token expiration | Defaults are fine (ID/access token 1 hour) |

Create the client.

Copy and save:

- **User pool ID** (for example `ap-south-1_AbCdEfGhI`)
- **App client ID** (for example `1a2b3c4d5e6f7g8h9i0j`)

You need both in the Lambda environment and in the Amplify frontend environment.

### 4.3 Create the Super Admin

You have two options.

**Option A — Recommended: let the Lambda create it on first request**

Set these Lambda environment variables in section 6:

```text
SUPER_ADMIN_EMAIL=you@yourdomain.com
SUPER_ADMIN_PASSWORD=<12+ character strong password>
```

On the first API request after deployment, the Lambda calls Cognito Admin APIs to create the account with a permanent password. This requires the Cognito IAM permissions in section 5. The account is created only once; later cold starts ignore the "already exists" result. Changing `SUPER_ADMIN_PASSWORD` later does not update an existing Cognito password; change it in Cognito if needed.

**Option B — Create it manually in Cognito**

1. Cognito → your user pool → **Users** → **Create user**.
2. Enter the email address.
3. Mark the email as verified.
4. Create the user.
5. Open the user → **Actions** → **Set password** → set a permanent password that meets the policy.
6. Set the same email in the Lambda `SUPER_ADMIN_EMAIL` variable.

The first `/api/auth/me` call creates the DynamoDB profile with the `platform_admin` role because the email matches `SUPER_ADMIN_EMAIL`. Every other account is a regular `user`.

> If the Super Admin signs in but does not see the Admin console, check that `SUPER_ADMIN_EMAIL` is exactly the same email (case-insensitive) and that the Lambda was updated after setting it.

---

## 5. IAM role for Lambda

### 5.1 Create the role

AWS Console → **IAM** → **Roles** → **Create role**.

- Trusted entity type: **AWS service**
- Use case: **Lambda**
- Role name: `rapida-frontdesk-lambda-role`

Attach the AWS managed policy:

- `AWSLambdaBasicExecutionRole` (CloudWatch Logs)

### 5.2 Add an inline policy

Create an inline policy named `rapida-frontdesk-runtime` with this JSON. Replace `ACCOUNT_ID`, `REGION`, `USER_POOL_ID`, and the table name if you changed them.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "DynamoDbTableAccess",
      "Effect": "Allow",
      "Action": [
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:UpdateItem",
        "dynamodb:DeleteItem",
        "dynamodb:Query",
        "dynamodb:Scan",
        "dynamodb:TransactWriteItems",
        "dynamodb:BatchGetItem",
        "dynamodb:BatchWriteItem",
        "dynamodb:ConditionCheckItem"
      ],
      "Resource": [
        "arn:aws:dynamodb:REGION:ACCOUNT_ID:table/rapida-frontdesk",
        "arn:aws:dynamodb:REGION:ACCOUNT_ID:table/rapida-frontdesk/index/*"
      ]
    },
    {
      "Sid": "CognitoUserAdministration",
      "Effect": "Allow",
      "Action": [
        "cognito-idp:AdminCreateUser",
        "cognito-idp:AdminSetUserPassword",
        "cognito-idp:AdminGetUser",
        "cognito-idp:AdminDeleteUser"
      ],
      "Resource": "arn:aws:cognito-idp:REGION:ACCOUNT_ID:userpool/USER_POOL_ID"
    }
  ]
}
```

The DynamoDB permissions cover normal CRUD, queries on `GSI1`, and the transactional order/stock writes. The Cognito permissions let the backend create client logins and the Super Admin account.

Use the account ID of the AWS account you are deploying to, not an example or old account ID. The DynamoDB ARNs use the Lambda's region (`AWS_REGION`), while the Cognito ARN must use the **user pool's region** (`COGNITO_REGION`), for example:

```json
"Resource": "arn:aws:cognito-idp:us-east-1:317538169442:userpool/us-east-1_nhwRv0B7N"
```

Save the role and copy its ARN. You need it when creating the Lambda function.

---

## 6. Lambda setup

### 6.1 Build the deployment ZIP

From the repository root:

```powershell
npm ci
npm run package:backend
```

This creates:

```text
backend/dist/lambda.zip
```

The ZIP contains a self-contained `lambda.js` bundle, including the AWS SDK clients used by the backend. Upload the ZIP directly to Lambda; you do not need to install `node_modules` in the Lambda console.

If PowerShell blocks the script, run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/package-lambda.ps1
```

### 6.2 Create the function

AWS Console → **Lambda** → **Functions** → **Create function**.

| Field | Value |
| --- | --- |
| Author from scratch | Selected |
| Function name | `rapida-frontdesk-api` |
| Runtime | **Node.js 22.x** |
| Architecture | x86_64 |
| Permissions | **Use an existing role** → `rapida-frontdesk-lambda-role` |

Create the function.

### 6.3 Upload the code

On the function page:

- **Code** tab → **Upload from** → **.zip file**
- Upload `backend/dist/lambda.zip`
- Save

Then open **Runtime settings** → **Edit** and confirm:

| Field | Value |
| --- | --- |
| Runtime | Node.js 22.x |
| Handler | `lambda.handler` |

### 6.4 Configure the function

**Configuration → General configuration → Edit**:

| Field | Value |
| --- | --- |
| Memory | 512 MB |
| Timeout | 29 seconds |
| Ephemeral storage | Default |
| Reserved concurrency | `2` for a cheap initial deployment (optional, but recommended for cost control) |

### 6.5 Environment variables

**Configuration → Environment variables → Edit** and add:

| Key | Value |
| --- | --- |
| `NODE_ENV` | `production` |
| `AUTH_MODE` | `cognito` |
| `STORE_MODE` | `dynamo` |
| `LOG_LEVEL` | `info` |
| `AWS_REGION` | `ap-south-1` (DynamoDB) |
| `COGNITO_REGION` | The user pool's region, e.g. `us-east-1`; leave empty to use `AWS_REGION` |
| `TABLE_NAME` | `rapida-frontdesk` |
| `COGNITO_USER_POOL_ID` | Your user pool ID (for example `us-east-1_nhwRv0B7N`) |
| `COGNITO_CLIENT_ID` | Your app client ID |
| `SUPER_ADMIN_EMAIL` | Your Super Admin email |
| `SUPER_ADMIN_PASSWORD` | Your Super Admin password |
| `PUBLIC_API_URL` | Leave blank until API Gateway is created, then set the invoke URL |
| `ALLOWED_ORIGINS` | Your Amplify URL; use `*` only for initial testing |
| `GEMINI_API_KEY` | Your Gemini API key |
| `GEMINI_MODEL` | `gemini-2.5-flash` |
| `TWILIO_AUTH_TOKEN` | Your Twilio Auth Token (or blank until configured) |
| `TWILIO_SKIP_SIGNATURE_VALIDATION` | `false` |
| `SARVAM_TOOL_SECRET` | Your Sarvam tool secret (optional) |
| `SARVAM_TOOL_SECRETS` | Optional JSON map of tenant IDs to secrets |
| `SARVAM_WEBHOOK_SECRET` | Your Sarvam webhook secret (optional) |
| `SARVAM_WEBHOOK_SECRETS` | Optional JSON map of tenant IDs to secrets |
| `SARVAM_SKIP_SIGNATURE_VALIDATION` | `false` |
| `SEED_DEMO_DATA` | `false` |
| `PLATFORM_ADMIN_EMAILS` | Leave empty when `SUPER_ADMIN_EMAIL` is set |

Do **not** set `AUTH_MODE=dev` or `STORE_MODE=memory` in production. The backend rejects those combinations.

`PUBLIC_API_URL` is used to build Twilio turn URLs and the Sarvam manifest. You can leave it blank during the first Lambda creation because the backend derives the API base URL from the incoming request when it is blank. For predictable Twilio/Sarvam URLs, set it to the API Gateway invoke URL after section 7:

```text
https://<API_ID>.execute-api.ap-south-1.amazonaws.com/prod
```

### 6.6 Test the function

You can create a simple API Gateway test event later. A quick Lambda test is enough to confirm the bundle loads:

- **Test** tab → create a new event → use the `hello-world` template → **Test**.

The test event is not a real API Gateway event, so a validation error is normal. The important result is that the function initializes without a module/runtime error. Check **Monitor → View CloudWatch logs** if it fails.

---

## 7. API Gateway setup

### 7.1 Create the REST API

AWS Console → **API Gateway** → **Create API** → **REST API** → **Build**.

| Field | Value |
| --- | --- |
| API name | `rapida-frontdesk-api` |
| Endpoint type | **Regional** |

Create the API.

### 7.2 Create the root method

On the API:

1. Select the `/` resource.
2. **Actions** → **Create Method** → `ANY`.
3. Integration type: **Lambda Function**.
4. Enable **Use Lambda Proxy integration**.
5. Lambda region: `ap-south-1`.
6. Lambda function: `rapida-frontdesk-api`.
7. Save and confirm the permission prompt.

### 7.3 Create the proxy resource

1. Select `/`.
2. **Actions** → **Create Resource**.
3. Enable **Configure as proxy resource**.
4. Resource path: `{proxy+}`.
5. Create.
6. On `/{proxy+}`, create an `ANY` method with **Lambda Proxy integration** and the same Lambda function.

The proxy resource forwards every path under the API to Hono, including:

- `/api/*`
- `/webhooks/twilio/*`
- `/webhooks/sarvam/*`
- `/health`

### 7.4 Enable CORS

The backend already returns CORS headers through Hono. For the browser preflight, you can also enable API Gateway CORS:

- Select `/` → **Actions** → **Enable CORS**.
- Repeat for `/{proxy+}`.
- For initial testing, allow `*`; after Amplify is deployed, tighten `ALLOWED_ORIGINS` in Lambda to the exact Amplify origin.

If you prefer to let the Hono backend handle everything, skip API Gateway CORS and keep the `ANY` methods. The `ANY` method forwards `OPTIONS` requests to Lambda, where the Hono CORS middleware responds.

### 7.5 Deploy the API

1. **Actions** → **Deploy API**.
2. Deployment stage: **New stage**.
3. Stage name: `prod`.
4. Deploy.

Copy the **Invoke URL**:

```text
https://<API_ID>.execute-api.ap-south-1.amazonaws.com/prod
```

### 7.6 Test the API

Open these URLs in a browser or with PowerShell:

```powershell
Invoke-RestMethod "https://<API_ID>.execute-api.ap-south-1.amazonaws.com/prod/health"
```

Expected:

```json
{"status":"ok","service":"rapida-frontdesk","time":"..."}
```

Also test:

```powershell
Invoke-WebRequest "https://<API_ID>.execute-api.ap-south-1.amazonaws.com/prod/api/auth/me"
```

Without a token this should return `401`, not `403` or `502`. A `502` usually means the Lambda crashed or the handler/runtime is wrong.

### 7.7 Update the Lambda public URL

Go back to Lambda → `rapida-frontdesk-api` → **Configuration → Environment variables** and set:

```text
PUBLIC_API_URL=https://<API_ID>.execute-api.ap-south-1.amazonaws.com/prod
```

Save. Lambda applies environment changes to new invocations automatically.

### 7.8 Optional production throttling

API Gateway → your API → **Stages** → `prod` → **Stage settings** / **Method settings**:

- Enable throttling.
- Start with a low burst/rate (for example burst `20`, rate `10`) for cost control.
- Raise it after real traffic testing.

---

## 8. Amplify Hosting setup

### 8.1 Create the Amplify app

AWS Console → **AWS Amplify** → **Create new app** → **Host web app**.

1. Choose **GitHub**.
2. Authorize AWS Amplify to access your GitHub account.
3. Select the repository and the `main` branch.
4. App name: `rapida-frontdesk`.
5. Environment: create a new environment or use the default.

### 8.2 Build settings

The repository contains `amplify.yml` at the root. Amplify should detect it automatically.

If Amplify asks for build settings, use:

```yaml
version: 1

frontend:
  phases:
    preBuild:
      commands:
        - nvm use 22 || nvm install 22
        - npm ci
    build:
      commands:
        - npm run build:frontend
  artifacts:
    baseDirectory: frontend/dist
    files:
      - "**/*"
  cache:
    paths:
      - node_modules/**/*
      - shared/node_modules/**/*
      - backend/node_modules/**/*
      - frontend/node_modules/**/*
```

Important:

- **App root** should be empty (the repository root), because this is an npm workspaces monorepo.
- Use **Node.js 22** if the console exposes a build image/Node version setting.
- Do not set a separate frontend root directory; `npm run build:frontend` builds the `frontend` workspace and writes to `frontend/dist`.

### 8.3 Amplify environment variables

Before the first deploy, open **App settings → Environment variables** and add:

| Key | Value |
| --- | --- |
| `VITE_API_URL` | `https://<API_ID>.execute-api.ap-south-1.amazonaws.com/prod` (no trailing slash) |
| `VITE_AUTH_MODE` | `cognito` |
| `VITE_COGNITO_USER_POOL_ID` | Your Cognito user pool ID |
| `VITE_COGNITO_CLIENT_ID` | Your Cognito app client ID |
| `VITE_APP_NAME` | `Rapida Frontdesk` |

Vite variables are embedded at build time. After changing any `VITE_*` value, you must **redeploy** the Amplify app; changing the variable alone does not update the already-built frontend.

### 8.4 Deploy

Save and deploy. Wait for the build to finish. Amplify gives you a URL like:

```text
https://main.<AMPLIFY_APP_ID>.amplifyapp.com
```

Copy this URL.

### 8.5 Add the SPA rewrite rule

The app uses React Router. Without a rewrite, opening `/dashboard` directly returns an Amplify 404.

In Amplify: **App settings → Rewrites and redirects → Manage redirects** (or **Add rule**).

Use this source expression:

```text
</^[^.]+$|\.(?!(css|gif|ico|jpg|js|png|txt|svg|woff|woff2|ttf|map|json)$)([^.]+$)/>
```

Target:

```text
/index.html
```

Type: **200 (Rewrite)**.

This serves `index.html` for client-side routes while leaving static assets alone.

### 8.6 Update Lambda CORS

Set the Lambda `ALLOWED_ORIGINS` to the exact Amplify origin:

```text
ALLOWED_ORIGINS=https://main.<AMPLIFY_APP_ID>.amplifyapp.com
```

If you use a custom domain or multiple Amplify branches, use a comma-separated list:

```text
ALLOWED_ORIGINS=https://main.<AMPLIFY_APP_ID>.amplifyapp.com,https://app.yourdomain.com
```

Save the Lambda environment. Then reload the Amplify site.

### 8.7 Custom domain (optional)

Amplify → **Domain management** → **Add domain**. After the custom domain is active, add it to `ALLOWED_ORIGINS` and redeploy the Lambda environment. The frontend does not need a Cognito callback URL change because this app uses username/password sign-in, not Cognito Hosted UI/OAuth redirects.

---

## 9. First sign-in and client setup

1. Open the Amplify URL.
2. Sign in with `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD`.
3. The backend creates the DynamoDB profile with `role: "platform_admin"`.
4. Open **Admin**.
5. Click **Add client**.
6. Enter the client's business name, vertical, timezone, owner name, owner email, and owner password.
7. The backend creates the Cognito user, sets a permanent password, creates the workspace, and links the owner profile with the regular `user` role.
8. Sign out and sign in as the client to verify the workspace.

If the Super Admin account does not exist:

- Check Cognito → Users for the email.
- Check Lambda environment `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD`.
- Check the Lambda IAM policy has the four Cognito admin actions.
- Check CloudWatch logs for `super_admin.bootstrap_failed`.

---

## 10. Twilio and Sarvam URLs

Use the API Gateway invoke URL from section 7.

### Twilio

In Twilio Console → Phone Numbers → your number → Voice configuration:

```text
A call comes in:
https://<API_ID>.execute-api.ap-south-1.amazonaws.com/prod/webhooks/twilio/voice

Call status changes:
https://<API_ID>.execute-api.ap-south-1.amazonaws.com/prod/webhooks/twilio/status
```

Set `TWILIO_AUTH_TOKEN` in the Lambda environment. The backend validates Twilio signatures against the exact webhook URL, so `PUBLIC_API_URL` and the Twilio URL must match (including `/prod` and no trailing slash).

### Sarvam

Use these patterns with your tenant ID:

```text
Tool URL:
https://<API_ID>.execute-api.ap-south-1.amazonaws.com/prod/webhooks/sarvam/<TENANT_ID>/tools/<TOOL_NAME>

Post-call webhook:
https://<API_ID>.execute-api.ap-south-1.amazonaws.com/prod/webhooks/sarvam/<TENANT_ID>/call-completed

Authenticated manifest:
https://<API_ID>.execute-api.ap-south-1.amazonaws.com/prod/api/sarvam/manifest
```

Set `SARVAM_TOOL_SECRET` and `SARVAM_WEBHOOK_SECRET` in Lambda. For per-tenant secrets, use JSON maps in `SARVAM_TOOL_SECRETS` / `SARVAM_WEBHOOK_SECRETS`.

---

## 11. Production checklist

- [ ] GitHub repository is private if it contains business logic you do not want public.
- [ ] `.env` and all secrets are untracked.
- [ ] DynamoDB table name, `GSI1`, `gsi1pk`, and `gsi1sk` match the backend.
- [ ] Cognito app client has **no client secret** and allows password/SRP auth.
- [ ] Lambda runtime is **Node.js 22.x**, handler is `lambda.handler`.
- [ ] Lambda IAM policy includes DynamoDB and Cognito admin actions.
- [ ] Lambda environment has `NODE_ENV=production`, `AUTH_MODE=cognito`, `STORE_MODE=dynamo`.
- [ ] `SUPER_ADMIN_EMAIL` and `SUPER_ADMIN_PASSWORD` are strong and not placeholders.
- [ ] `ALLOWED_ORIGINS` contains the exact Amplify/custom-domain origin(s).
- [ ] Amplify has the five `VITE_*` variables and was redeployed after changing them.
- [ ] Amplify rewrite rule sends SPA routes to `/index.html`.
- [ ] API Gateway is deployed to `prod`; `/health` returns `status: "ok"`.
- [ ] Twilio webhook URLs use the exact API invoke URL.
- [ ] CloudWatch alarms/budgets are configured.
- [ ] MFA is enabled for the AWS administrator account.
- [ ] Consider enabling DynamoDB point-in-time recovery and Cognito deletion protection.

---

## 12. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Amplify page loads but API calls fail with `NETWORK_ERROR` | `VITE_API_URL` missing or wrong | Set the API invoke URL (including `/prod`) in Amplify, redeploy |
| `401` after Cognito sign-in | Backend `COGNITO_CLIENT_ID` does not match the app client that issued the token | Use the same user pool and app client IDs in Lambda and Amplify |
| `403` on browser requests, `CORS` in console | Amplify origin not in `ALLOWED_ORIGINS` | Add the exact `https://...amplifyapp.com` origin, save Lambda env, reload |
| `502 Bad Gateway` | Lambda crash, wrong handler/runtime, missing env var | Check Lambda CloudWatch logs; confirm handler `lambda.handler` and Node 22 |
| `500` with DynamoDB errors | Table/GSI name mismatch or missing IAM permissions | Confirm `rapida-frontdesk`, `GSI1`, and the IAM policy resources |
| `Missing Authentication Token` from API Gateway | Wrong path/method or stage not deployed | Use the exact invoke URL and redeploy the API to `prod` |
| Amplify 404 on refresh at `/dashboard` | Missing SPA rewrite | Add the rewrite rule in section 8.5 |
| Vite env change has no effect | Frontend was not rebuilt | Redeploy the Amplify app |
| Super Admin sees no Admin console | Email mismatch or Lambda bootstrap failed | Check `SUPER_ADMIN_EMAIL`, Cognito user, IAM, and CloudWatch logs |
| Lambda `Cannot find module` | ZIP does not contain `lambda.js` at root | Rebuild with `npm run package:backend` and upload `backend/dist/lambda.zip` |
| Twilio returns `403 Invalid signature` | Webhook URL or Auth Token mismatch | Match the exact URL and `TWILIO_AUTH_TOKEN`; set `PUBLIC_API_URL` correctly |
| Amplify build fails on Node version | Build image is older than Node 22 | Set Node 22 in Amplify build settings or keep the `nvm` lines in `amplify.yml` |
| Amplify build fails on `npm ci` | Lockfile/workspace issue | Run `npm ci` locally, commit `package-lock.json`, and redeploy |
| Amplify error `build output directory does not exist: ./dist` | Amplify used its default build spec instead of `amplify.yml`, so it looked for output in the repo root | `npm run build:frontend` mirrors the Vite output to both `frontend/dist` and `dist`; redeploy. If it still fails, set the app root to the repository root and the artifact base directory to `frontend/dist` |

---

## 13. What to send me if something fails

When asking for help, provide:

- The failing URL and HTTP status.
- The response body (redact secrets).
- The Lambda CloudWatch log lines around the request.
- The Amplify build log section that failed.
- The API Gateway stage/invoke URL (not secrets).
- Whether the failure happens on the Amplify URL or a custom domain.

Do not paste AWS secret keys, Cognito passwords, Twilio Auth Tokens, Gemini keys, or Sarvam secrets into chat.
