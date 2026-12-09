# Putting the TNA Dashboard online

About 20–30 minutes. You need a web browser only — nothing to install.
You never need to send anyone your passwords or the database connection string.

**What is in this folder**

| File / folder | What it is |
| --- | --- |
| `public/index.html` | The dashboard itself (same screens as the offline version) |
| `api/` | The small server part: login, users, loading and saving data |
| `package.json` | Tells Vercel to install the MongoDB driver |
| `vercel.json` | Tells Vercel where the dashboard page is |

---

## Step 1 — MongoDB Atlas (the database)

1. Go to **cloud.mongodb.com** and sign up (free).
2. Create a cluster: choose **M0 (Free)**. Provider **AWS**, region **Mumbai (ap-south-1)** or **Singapore** — closest to Bangladesh. Name it `tna`. Click **Create Deployment**.
3. A box asks you to create a **database user**:
   - Username: `tna-app`
   - Password: click **Autogenerate Secure Password**, then **Copy** it and keep it in a safe place (a password manager or a private note). Letters and numbers only is best.
   - Click **Create Database User**.
4. Left menu → **Security → Network Access** → **Add IP Address** → **Allow Access from Anywhere** (`0.0.0.0/0`) → **Confirm**.
   *(Vercel's servers do not have a fixed address, so this is needed. Your data is still protected by the database password and the app login.)*
5. Left menu → **Database → Clusters** → **Connect** → **Drivers** → Driver **Node.js**. Copy the connection string. It looks like:
   `mongodb+srv://tna-app:<db_password>@tna.xxxxx.mongodb.net/?retryWrites=true&w=majority&appName=tna`
6. In a private note, replace `<db_password>` (including the `< >`) with the password from step 3.
   **This full string is the key to your data. Do not paste it in chats or emails.** You will paste it into Vercel only.

## Step 2 — GitHub (where the code is kept)

1. Go to **github.com** and sign up (free), or log in.
2. Top right **+** → **New repository**.
   - Name: `tna-dashboard`
   - Choose **Private**
   - Click **Create repository**.
3. On the next page click the link **uploading an existing file**.
4. Unzip `tna-online.zip` on your computer. Open the `tna-online` folder, select **everything inside it** (`api`, `public`, `package.json`, `vercel.json`, `DEPLOY.md`) and drag it all into the GitHub page.
   Check that GitHub shows `api/auth.js`, `public/index.html` etc. (folders must stay as folders).
5. Click **Commit changes**.

## Step 3 — Vercel (the website)

1. Go to **vercel.com** → **Sign Up** → **Continue with GitHub**. Allow Vercel to see your `tna-dashboard` repository.
2. **Add New… → Project** → find `tna-dashboard` → **Import**.
3. Framework Preset: **Other**. Leave Build settings as they are.
4. Open **Environment Variables** and add two:

   | Name | Value |
   | --- | --- |
   | `MONGODB_URI` | the full connection string from Step 1.6 |
   | `SESSION_SECRET` | a long random text — see below |

   To make a `SESSION_SECRET`, open **PowerShell** on your PC and run this line, then copy the result:

   ```powershell
   $b = New-Object byte[] 48; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b)
   ```

5. Click **Deploy**. After about a minute you get a web address like `https://tna-dashboard-xxxx.vercel.app`.

## Step 4 — First login

1. Open your new web address. You will see **Create the Owner account**. Enter your name, a username (for example `lelin`) and a strong password. This is your login from now on.
   - If you see **"The server is not set up yet"**, one of the two environment variables is missing or wrong. In Vercel: Project → **Settings → Environment Variables**, fix it, then **Deployments → ⋯ → Redeploy**.
2. Bring your data in, either way:
   - **From the offline dashboard you used before:** open the offline file, go to **Import / export → Download backup**. Then in the online dashboard: **Import / export → Restore a backup**.
   - **Or fresh:** in **Import / export**, upload the Order Summary, PO PDFs, TNA file and both fabric files, as before.
3. The bottom-left corner shows **All changes saved** when everything is stored online.

## Step 5 — Add your manager and team

**Settings → Users → Add a user.**

| Role | Can do |
| --- | --- |
| Owner | Everything, including adding users |
| Editor | Change orders, accessories, fabric, samples; import files |
| Viewer | Look only. Does not see FOB prices |

Give each person their username and starting password in person, and ask them to change it under **Settings → My password**.

## Step 5b — Buyers (separate data for each buyer)

Each buyer has its own orders, fabric, tech packs, booking forms, tests and settings. One buyer's users never see another buyer's data.

- **Add a buyer:** Settings → **Buyers** → type the name (e.g. `Next`) → **Add buyer**. Then open it and import its files under **Import / export**.
- **Switch buyer:** use the **Buyer** box at the top of the left menu. Your unsaved changes are saved first.
- **Who sees what:** Owners see every buyer. For each Editor or Viewer, tick their buyers in Settings → **Users** (one or more). When you add a user, tick the buyers under **Buyers for this user**.
- **Rename / delete:** Settings → Buyers. A buyer can only be deleted when it has no records left (download a backup, then use **Delete all data** while that buyer is open).
- **Data from before buyers existed** is moved to the buyer **Matalan** automatically the first time the new version runs, and existing Editors/Viewers get Matalan. Nothing is lost.
- Note: the PO PDF reader is made for **Matalan** PO PDFs. For other buyers, import with the Order Summary Excel file or ask for a reader for that buyer's PDF.

From the command line: `node scripts/add-user.js --username rahim --role editor --buyers matalan,next`.

## Step 5c — First set-up from your Excel files

**Import / export → All Excel files at once (first set-up)**. Pick all your files together: Order Summary, TNA, fabric booking, accessories booking sheet, carton booking, inventory report, stock list and costing sheets. The preview shows which sheet goes where and which sheets are not used. Then press **Save to dashboard**.

- Everything lands on **Materials → Bookings & store** (accessory bookings, carton bookings, store in-house & issue, stock, fabric bookings, yarn PI, label bookings, fabric consumption, carton sizes, costing). Every cell can be edited there; you can add or delete lines and export each table to Excel.
- A line you change in the dashboard is marked **edited** and is never overwritten by a later Excel import. The same goes for PO fields and accessory statuses you change on the Orders page.
- A file for another buyer (e.g. a Suncity costing sheet) is not imported while Matalan is open: open that buyer first.
- The "Booking Web" sheet (supplier website logins) is never imported.
- Viewers do not see costing sheets or prices.

## Step 6 — Use it like an app

- **Windows (Chrome or Edge):** open the dashboard → browser menu **⋮** → **Cast, save and share → Install page as app** (Chrome) or **Apps → Install this site as an app** (Edge). It gets its own icon and window.
- **Phone:** open the address in Chrome → menu → **Add to Home screen**.

---

## Step 6b — Log in with an email link (optional)

The login screen has **"Email me a login link"**: type your email, click the link in your inbox, and you are logged in for 30 days — no password needed. It uses **Resend** to send the emails (free up to 3,000 a month).

1. Go to **resend.com** and sign up **with the email address you will log in with**.
2. **API Keys → Create API Key** (permission: *Sending access*). Copy it — it starts with `re_`. Keep it private.
3. In Vercel → **Settings → Environment Variables** add `RESEND_API_KEY` = that key → **Save** → **Deployments → ⋯ → Redeploy**.
4. In the dashboard: **Settings → My email**, save your email address. Owners can add an email for each user under **Settings → Users**.

**Important — who can receive the emails:** until you verify a domain in Resend, it only delivers to *your own* Resend sign-up email. That is enough for you alone. To send login links to your manager or team, verify a domain you own in Resend (**Domains → Add Domain**, then add the DNS records it shows), and add `MAIL_FROM` in Vercel, e.g. `TNA Dashboard <login@yourcompany.com>`.

Optional: `APP_URL` = `https://bom-orpin.vercel.app` makes sure the links always point to that address.

## Step 6c — Tech pack storage (for the Tech packs page)

Tech pack PDFs are stored in **Vercel Blob** (free plan: 1 GB).

1. Vercel → your project → **Storage** → **Create** → **Blob**. Give it a name (e.g. `techpacks`). If asked for access, choose **Public**.
2. Choose **Connect to project** (BOM) for all environments. This adds `BLOB_READ_WRITE_TOKEN` by itself.
3. **Deployments → ⋯ → Redeploy**.

Files go straight from your browser to the storage, so large PDFs (up to 100 MB each; change with `TECHPACK_MAX_MB`) are fine. Each file gets a long random web address; anyone who has that exact link can open the PDF, so do not post the links publicly.

## Step 7 — Turn on the AI assistant (optional)

The **AI assistant** page checks your data and answers questions. It uses **OpenAI** when `OPENAI_API_KEY` is set (otherwise Gemini with `GEMINI_API_KEY`, or Claude with `ANTHROPIC_API_KEY`). OpenAI charges per use.

1. Go to **platform.openai.com** → **Billing**: add a payment method or prepaid credit, and set a monthly limit.
2. **API keys → Create new secret key**, name it `tna-dashboard`, copy it (starts with `sk-`). Like the MongoDB string, this key is private: paste it **only into Vercel** — never into the code, GitHub, chats or emails.
3. In Vercel: Project → **Settings → Environment Variables** → add `OPENAI_API_KEY` with the key → **Save**, then **Deployments → ⋯ → Redeploy**.
4. Optional: `OPENAI_MODEL` (default `gpt-5.6`) to use another model your account has; `AI_PROVIDER` = `openai`, `gemini` or `claude` to force one when several keys are set; `AI_DAILY_LIMIT` (default 60) requests per user per day.

**What the AI can and cannot do:** it reads the PO lines you select and suggests fixes. It never changes anything by itself — every change needs your **Apply** click, and each applied change is written in that PO's history. Viewers can ask questions but cannot run the data check.

---

## Good to know

- **Re-uploading files:** the newest file wins for everything that file contains. Shipments, notes and inspection results you typed in the app are kept.
- **Two people editing at the same time:** each PO line is saved separately, so this is fine. If both change the *same* PO line within the same minute, the last save wins. The screen refreshes from the server every 2 minutes.
- **Backups:** MongoDB's free plan has no automatic backup. Once a week, use **Import / export → Download backup** and keep the file.
- **Free plan limits:** MongoDB M0 gives 512 MB — your data today is under 1 MB. Vercel's free Hobby plan is for **non-commercial use**; for company work the Pro plan is the proper choice.
- **Updating the app later:** when you get a new version of `public/index.html` (or another file), open the file on GitHub → pencil icon or **Add file → Upload files** → upload it with the same name → **Commit**. Vercel puts the new version online by itself within a minute. Your data is not touched.
