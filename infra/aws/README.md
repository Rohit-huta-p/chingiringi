# Backend on AWS (ECS Fargate, Mumbai `ap-south-1`)

This runs **beside** Render. Nothing uses it until you change DNS and ship app builds.

| File | What it does |
|---|---|
| `service.yml` | CloudFormation: load balancer, HTTPS, one ARM64 Fargate task, logs, IAM |
| `deploy.sh` | Builds the image, pushes it to ECR, creates or updates the stack |
| `push-env.mjs` | Uploads an env file to Parameter Store without printing values |
| `../../backend/Dockerfile` | The container image |

Estimated cost is about $45–55 a month (0.5 vCPU / 1 GB task, load balancer, public IPv4, logs).

ECS Express Mode was not used: its CLI has no option for a custom hostname or certificate.

## One-time setup (account owner)

1. AWS console: upgrade to the **Paid plan** (the Free plan is for evaluation and the account
   expires). Turn on MFA for the root user.
2. Create an IAM user for deploys with `AdministratorAccess` and
   `SignInLocalDevelopmentAccess`, with console access and MFA.
3. Add a monthly budget alert (Billing → Budgets).
4. Sign in from this Mac with `aws login` (region `ap-south-1`), using that IAM user.
5. MongoDB Atlas, **in this order**:
   1. Create a new user with a strong password for Render, put it in `MONGO_URI` on Render
      and in `backend/.env`, then delete the old user. Do this before widening access.
   2. Create a second user for AWS. Both need `readWrite` on the `test` database (the URI
      names no database, so that is what the app uses).
   3. Network Access must allow the service. Task IPs change on every deploy, so this means
      `0.0.0.0/0`.
   4. Check the cluster's region. This setup assumes Mumbai.
6. Check Razorpay and Cashfree for a source-IP allowlist on payouts. If either has one, stop:
   the tasks would need a fixed address (NAT gateway plus Elastic IP), which `service.yml`
   does not have.
7. Copy the variables from Render (service → Environment) into `~/chingiringi-prod.env`,
   outside the repo, one `KEY=value` per line (values are taken literally). Use the new
   database user in `MONGO_URI`.
   Don't use `backend/.env`: its `SMTP_*` values override Resend.

Docker is also needed: `brew install colima docker && colima start`.

## Deploy

```bash
node infra/aws/push-env.mjs ~/chingiringi-prod.env
```

```bash
infra/aws/deploy.sh
```

The first run stops and prints a DNS record that proves you own the domain. Add it at
GoDaddy, wait a few minutes, and run `deploy.sh` again.

## Check before pointing anything at it

`/health` doesn't touch the database, so also check:

- `/api/categories` returns data.
- A Socket.IO client connects to `/stream` with `transports: ['websocket']`.
- Sign-in works from Safari on the web app.
- Logs: `aws logs tail /ecs/chingiringi-api --follow --region ap-south-1`

## Before merging to `main`

If Render auto-deploys `main`, merging changes Render too: the server now listens only after
the database connects, and it handles SIGTERM.

## Cutover (one deliberate step at a time)

- GoDaddy: `CNAME api → <load balancer name>`.
- Webhooks: point Razorpay, Cashfree, Mux and Cloudflare at `https://api.chingiringi.com`.
- Cron jobs (`cron:confirm-locks`, `cron:expire-shares`, `cron:reconcile-videos`) are not set
  up on AWS yet. Stop them on Render before adding them here: they must run in exactly one
  place, and `confirm-locks` moves coins.
- App: set `EXPO_PUBLIC_API_URL` in `eas.json`, replace the hardcoded `onrender.com`
  fallbacks, ship new builds and redeploy the web app.
- Keep Render running until old builds are gone; they have its URL built in.
- While both servers take traffic, live chat splits between them.

## Day to day

- Changed a variable: rerun `push-env.mjs`, then
  `aws ecs update-service --cluster chingiringi --service chingiringi-api --force-new-deployment --region ap-south-1`
- A failed update rolls back by itself. If the **first** deploy fails, `deploy.sh` tells you to
  delete the stack before retrying; the logs are kept.
- To go back further, check out an older commit and run `deploy.sh`.
- Remove everything: `aws cloudformation delete-stack --stack-name chingiringi-api`, then delete
  the ECR repository, the log group, the parameters and the certificate.
