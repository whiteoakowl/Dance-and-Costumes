# Running the studio site safely

How the online version is protected, and what to do to keep it that way.

## 1. Turning on online mode

In Netlify → **Site configuration → Environment variables**:

| Variable | What it is | Where to get it |
|---|---|---|
| `DATABASE_URL` | Database connection | Supabase → **Connect** → *Transaction pooler* (port 6543), with your database password filled in |
| `SESSION_SECRET` | Signs people's sign-ins; also the one-time **setup code** | Make up a long random value (at least 32 characters). Mark it **secret**. |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Not needed by this site yet | Fine to leave set; never put them in a `NEXT_PUBLIC_` variable |

Redeploy, open the site and fill in **Set up your studio** with the setup code. That creates the owner sign-in. Nobody else can do this: it needs the setup code, and it only works once.

**Deploy previews:** branch and pull-request previews don't change the database's tables. But they can still read and write its data if they get `DATABASE_URL`. In Netlify, set `DATABASE_URL` and `SESSION_SECRET` to the **Production** deploy context only. You can also turn deploy previews off.

## 2. Database security and customer data isolation

- The browser **never** talks to the database and never gets a database key. Only the site's server does, using `DATABASE_URL`.
- All data lives in a private `studio` schema with row-level security on and every public role (`anon`, `authenticated`) blocked. Supabase's public API can't read it even if someone has the public key. The CI test checks this on every change.
- **Every request is checked on the server** (`src/server/policy.ts`):
  - **Parents** receive only their own family: their dancers, invoices, payments, messages and forms. Other families' records are never sent to their device.
  - **Teachers** get the dancers in their own classes only, and no billing. They don't see medical notes unless they're given that permission.
  - **Office staff** get what their permissions allow. For example, billing records are withheld without billing permission, and pay rates without payroll permission.
  - Every change is checked too. If any part of a change isn't allowed, the whole change is refused and logged.
- Signing out clears the data from that device.

## 3. Sign-in and permissions

- **Invite-only.** There is no "create account" page. The office adds the account and presses **Invite** on *Accounts & Access*. That makes a one-time link which expires in 7 days; send it by email or text. A **Reset password** link (key icon) works once and expires in 24 hours.
- Passwords must be at least 10 characters. They're stored as scrypt hashes, never as plain text.
- **Brute-force protection.** After 8 wrong passwords an account is locked for 15 minutes. Sign-in attempts are also limited per connection and per email address.
- Sign-ins expire after 14 days without use, and after 60 days at most. Cookies can't be read by scripts and aren't sent to other sites.
- Turning an account off, deleting it or changing its role signs that person out everywhere at once. So does changing a password, except on the device that changed it.
- Only the owner can change the owner account. Nobody can approve their own hours or change their own role.

## 4. Payments

- No card numbers are collected, sent or stored anywhere.
- Online, parents can't record payments. The server refuses payment, credit and refund changes from anyone without **billing edit** permission. Parents are shown "please pay the studio office."
- **Adding card payments later:** use **Stripe Checkout** (a payment page hosted by Stripe). Card details never touch this site. The payment is recorded only when Stripe's signed webhook confirms it, never because the browser says so.

## 5. Spam and fake memberships

- No self-signup, so nobody can create a membership. Accounts only exist if the office makes them.
- The public **Online Registration** form only creates a *pending request* for the office to approve or deny. Protections:
  - a hidden field that bots fill in and people never see;
  - a minimum time on the page (bots submit instantly);
  - a limit of 5 an hour per connection and 100 a day in total;
  - size limits on every answer and no web links allowed;
  - duplicate pending registrations are refused.

  Blocked attempts are counted under **Settings → System health**.
- Only staff with permission can post announcements or send messages. Parents can't message other families.

## 6. Backups and disaster recovery

There are three layers of backups:

1. **Supabase daily backups.** These are automatic on paid plans; see Supabase → Database → Backups. Turn on **Point-in-Time Recovery** if the budget allows: it can restore to any minute.
2. **Nightly copy on GitHub.** The *Nightly database backup* workflow saves a copy every night and keeps each one for 30 days. To turn it on, in GitHub → Settings → Secrets and variables → Actions, add:
   - `BACKUP_DATABASE_URL`: the Supabase *Session pooler* connection string (port 5432);
   - `BACKUP_PASSPHRASE`: a long password that encrypts the backups. Keep it somewhere safe, such as a password manager.
3. **Settings → Download full backup** in the app: a file you keep yourself.

**To restore** a nightly copy, download it from the workflow run and then:

```bash
gpg --decrypt studio-YYYY-MM-DD.dump.gpg > studio.dump
```

```bash
pg_restore --clean --if-exists --no-owner --dbname "$DATABASE_URL" studio.dump
```

Practise this once on a spare Supabase project, so you know it works before you need it.

**If the site breaks after a deploy:** Netlify → Deploys → pick the last good deploy → **Publish deploy**. That takes seconds, and the data isn't affected.

**If you think a password or key leaked:**
- Change `SESSION_SECRET` in Netlify and redeploy. That signs everyone out.
- Reset the database password in Supabase, then update `DATABASE_URL` (and `BACKUP_DATABASE_URL`).

## 7. Error monitoring

- Errors in browsers and on the server are recorded automatically, without form contents. See them under **Settings → System health**, together with wrong-password attempts, blocked spam and other security events.
- If a screen crashes, people see a "Try again" page instead of a blank screen.
- **Uptime:** point a free monitor such as UptimeRobot at `https://<your site>/api/health`. It returns 200 when the site and database work, and 503 when the database can't be reached.
- Netlify → Logs → Functions shows the raw server logs.

## 8. Updates and compatibility

- **Dependabot** opens a pull request each week for package updates, straight away for security fixes, and monthly for GitHub Actions.
- Each pull request runs the full checks before you merge it:
  - type check;
  - security audit;
  - unit and permission tests;
  - production build;
  - online-mode security tests against a throwaway database.

  If anything fails, don't merge.
- The site needs Node 22 (set in `netlify.toml`). It works in current Chrome, Safari, Edge and Firefox, and on iPhone and Android, and installs as an app.

## 9. Reliable deployment

- Netlify deploys `main` automatically. Database changes (`supabase/migrations/`) run during the production build, one at a time.
- If a change fails, the build fails and **the previous version stays live**.
- Security headers stop the site from being framed by other sites, block scripts from other sites, and force HTTPS.

## Known limits

- Photos and uploaded files are still stored in each browser, not in the database.
- Reminders and scheduled messages run while office staff have the app open.
- No email provider is connected, so invite links are copied or emailed by hand.
