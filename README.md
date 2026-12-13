# ValleyCentia OMS Panel

Order Management System command center built on Next.js 16 App Router, React 19, TypeScript 5, Tailwind CSS 4, and Mongoose 8.

---

## Automated Background Jobs & Cron Scheduling

### Hosting & Runtime Environment Assumptions
The OMS Panel runs on a **Serverless App Router runtime** (such as Vercel, AWS Amplify, or containerized serverless Node.js).
In this architecture:
- Long-running background `setInterval` timers or persistent Node processes do **not** survive across serverless lifecycle pauses or cold-starts.
- Periodic synchronization and background retry tasks **must** be scheduled via HTTP-triggered cron jobs that invoke authenticated API routes.
- Webhook routes and cron endpoints execute statelessly and connect to MongoDB Atlas on-demand.

### Required Cron Endpoints

All cron endpoints require HTTP Bearer authentication using the secret configured in `CRON_SECRET`:
```http
Authorization: Bearer <CRON_SECRET>
```

| Route | Recommended Frequency | Purpose |
|---|---|---|
| `GET /api/cron/courier-sync` | Every 10–15 minutes (`*/10 * * * *`) | Queries active transit orders (`shipped`, `in_transit`, `courier_hold`, `returning`) against carrier APIs (Steadfast, Pathao, RedX, Carrybee) and updates status via `updateOrderStatus()`. |
| `GET /api/cron/notifications-retry` | Every 5–10 minutes (`*/5 * * * *`) | Retries failed transactional SMS notifications up to 3 attempts with exponential backoff and rate-limit safety. |
| `GET /api/cron/auto-assign` | Every 2–5 minutes (`*/2 * * * *`) | (Optional) Automatically distributes unassigned orders round-robin to active staff agents weighted by least open workload. Controlled by `AUTO_ASSIGN_NEW_ORDERS="true"`. |

### Scheduling Configurations

#### 1. Vercel Cron Configuration (`vercel.json`)
Add the following to your `vercel.json` deployment manifest:
```json
{
  "crons": [
    {
      "path": "/api/cron/courier-sync",
      "schedule": "*/10 * * * *"
    },
    {
      "path": "/api/cron/notifications-retry",
      "schedule": "*/5 * * * *"
    },
    {
      "path": "/api/cron/auto-assign",
      "schedule": "*/3 * * * *"
    }
  ]
}
```

#### 2. Linux Crontab / External Scheduler (curl)
```bash
# Courier status sync every 10 minutes
*/10 * * * * curl -s -H "Authorization: Bearer $CRON_SECRET" https://oms.valleycentia.com/api/cron/courier-sync > /dev/null 2>&1

# SMS notification retry every 5 minutes
*/5 * * * * curl -s -H "Authorization: Bearer $CRON_SECRET" https://oms.valleycentia.com/api/cron/notifications-retry > /dev/null 2>&1

# Order auto-assign every 3 minutes
*/3 * * * * curl -s -H "Authorization: Bearer $CRON_SECRET" https://oms.valleycentia.com/api/cron/auto-assign > /dev/null 2>&1
```

---

## Getting Started

```bash
cd oms-panel
npm run dev
```

Visit `http://localhost:3002/admin/orders` to access the Order Management Command Center.
