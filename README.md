# MBL — Final Google Sheets Edition

**Start with `START-HERE.html`.** Double-click that file for the step-by-step setup guide. It opens without running the website.

This release contains the MBL tournament website for **16 teams**, guided team registration, an organiser dashboard, a Google Sheets integration, automatic registration emails, and local launchers. Registration data belongs to the Google account that creates the database. The public contact address remains **mbl@bagsiclaw.co.nz**.

**Activation still required:** the package does not contain a live Google Sheet, a Google authorization, a private API key, or public hosting. Complete the account setup below, connect the website, and submit a test entry before collecting real registrations.

## What you need

- A Google account you control. Your other Gmail account is suitable; it does not have to match the MBL contact address.
- A Windows computer with Python 3.10 or newer. Get Python from https://www.python.org/downloads/ and enable **Add Python to PATH** during installation when offered.
- Internet for the Google connection. Completed registrations can be saved on a trusted device while disconnected and submitted later.

Extract the entire ZIP to a normal folder, such as `Documents\MBL-Website`. Run the launchers from that extracted folder, not from inside the ZIP. Keep all files together.

## 1. Create the database in the correct Gmail account

If you already activated an earlier Google Sheets edition, use the **Upgrade an existing installation** section instead of creating another project.

1. Open https://script.google.com/home in a browser profile signed into the Gmail account that should own MBL's registration records. Check the account avatar.
2. Choose **New project**. Name it `MBL Registration Database`.
3. Open `google-apps-script/Code.gs` from this package in a text editor. Replace the sample code in the Apps Script editor with the complete contents and save.
4. Select the `setupDatabase` function and click **Run**. Review and grant the requested access to Sheets, Drive, email sending and the scheduled retry trigger for your own project. Setup installs the email retry trigger; it does not send emails or backfill earlier registrations.
5. Open **Execution log** for the newly created Sheet and payment-folder links. Bookmark the Sheet. The spreadsheet contains **Dashboard**, **Registrations**, **Contacts**, and **EmailQueue** tabs.
6. Open **Project Settings > Script properties**. Copy the value of `MBL_API_KEY` when the website configuration tool asks for it. This is a private 64-character key. Keep it in your local configuration or hosting secrets; do not paste it in chat, public JavaScript, or shared documents.

Keep the Sheet, the payment-proof folder, and the Apps Script project restricted to trusted organisers. Creating this database does not change the website's public contact email.

## 2. Deploy the Google connection

In the Apps Script editor choose **Deploy > New deployment > Select type > Web app**.

| Setting | Required value |
| --- | --- |
| Description | MBL Registration Database |
| Execute as | **Me**, using the database-owning Gmail account |
| Who has access | **Anyone**, including people who are not signed into Google |
| URL to copy | The deployed **Web app URL** ending in `/exec` |

Click **Deploy** and copy the URL. The `/dev` test URL is not suitable for the website.

The web-app endpoint is callable without a Google login, and the application checks its private API key before any database operation. **The Sheet and payment folder remain Restricted.** Players submit through the MBL website; they do not need access to your Google files.

Some managed Google accounts limit deployment choices. If the required option is unavailable, ask the account administrator or use a permitted account you control. Google describes web-app deployment and account permissions in its [official guide](https://developers.google.com/apps-script/guides/web).

## 3. Connect and start the website on Windows

1. Double-click **`CONFIGURE-GOOGLE.bat`**.
2. Paste the deployed `/exec` URL, then the private `MBL_API_KEY` value when prompted. The key input is hidden; a blank-looking line while pasting is normal.
3. Wait for **Connected to Google Sheets**. If the check fails, follow the troubleshooting table below before collecting registrations.
4. Double-click **`START-MBL.bat`** and keep its window open.
5. Open [http://localhost:8000](http://localhost:8000) for the website.
6. Open [http://localhost:8000/admin](http://localhost:8000/admin) for the organiser dashboard. Username: **`admin`**. The generated local password appears in the startup window and is saved in `data/admin-password.txt`.

`localhost` works on the computer running the launcher. It is not a public address for players. Do not open `public/index.html` directly for registration; the website server must be running.

Configuration is stored in `data/google-config.json`, outside the public website directory. Do not send the `data` folder with a website source package. Close all organiser private browsing windows when finished to clear their browser-managed login; keep important offline registration queues in a normal trusted browser profile.

**macOS/Linux:** run `python3 configure_google.py`, then `python3 server.py`. To recheck the connection, run `python3 server.py check-google` (Windows: `py -3 server.py check-google`). Local operation uses Python's standard library; no separate database installation is needed.

## 4. Check one complete registration

Use a fictional team such as `TEST — DO NOT COUNT`, an email address whose inbox you control, and a non-sensitive sample image clearly labelled as a test.

1. Complete all form steps and submit. Save the returned registration reference.
2. Find that same reference in **Registrations** and in the organiser dashboard.
3. Check that the registration-received email reaches that inbox. Its wording must say the entry is pending organiser review, and its reference must match the saved row. Open the payment proof from the authorised organiser view and verify the image.
4. Change the review status to **Confirmed** in the organiser dashboard. Confirm the Sheet changes and a separate team-place confirmation email reaches the same inbox. Saving **Confirmed** again should not send the same confirmation again.
5. Test a second entry with the connection disabled: choose **Save offline on this device**, restore the connection, then select **Sync saved registrations**. Confirm its reference appears once in the Sheet and its receipt email is processed only after the successful sync.

Use a test database if possible. If testing in the real empty tournament database, remove only your clearly labelled test rows and their corresponding sample files after checking. Keep the header row and the actual registration records intact.

A received registration is **Pending review**. It does not confirm payment or reserve a team slot. The organiser verifies payment and eligibility before selecting **Confirmed**.

## Manage registrations

| Location | Purpose |
| --- | --- |
| Website organiser dashboard | Search entries, inspect rosters, download payment proof, change review status, export CSV, inspect connection and email processing status |
| Google Sheets: Dashboard | Formula-based totals, confirmed teams, available slots, pending and waitlisted teams |
| Google Sheets: Registrations | Team, captain, players, declarations, reference, timestamps, review status and private proof link |
| Google Sheets: Contacts | Messages sent through the contact form |
| Google Sheets: EmailQueue | Registration-receipt and team-confirmation email states, recipients, attempts and timestamps; keep its system fields intact |
| Private Google Drive folder | Uploaded PNG, JPEG or WebP proof images, up to 8 MB per entry |

Use the **organiser dashboard** for status changes. Its server-side check allows up to **16 Confirmed teams**. Editing a status directly in Sheets bypasses that check.

Keep column names and order intact. Do not delete or edit the hidden technical columns, references or submission fingerprints. Use filter views to inspect records. The integration checks the expected table structure before writing, so a damaged header can stop submissions until corrected.

The contact form stores messages in the organiser inbox; it does not email those enquiries automatically. Registration-received and team-place-confirmed emails are included. Replies, payment verification and online payment processing remain outside the registration form. Export CSV from the dashboard, or use Google Sheets **File > Download > Microsoft Excel (.xlsx)** for an Excel report. The live database remains Google Sheets.

## Registration emails

The captain's **Email address** field is the recipient. Only that address receives the team emails; other players' addresses are not collected.

| Event | Email | Meaning |
| --- | --- | --- |
| A registration and its payment proof are saved successfully | Registration received | Submission succeeded; payment and the team place still need organiser approval |
| An organiser changes the review status to **Confirmed** | Team place confirmed | The team has an approved place within the 16-team limit |
| A completed entry is saved offline | No email yet | Sync successfully before a receipt email can be processed |

**Sender:** the Google account that owns and executes the Apps Script deployment, with the display name **MBL Registration**. **Reply-To:** `mbl@bagsiclaw.co.nz`. This does not change the actual From address to the MBL domain. Emails contain the team name, reference and event details, without private proof files or database links.

The registration save and email processing are separate. An email problem does not remove a saved team entry. A durable `EmailQueue` record prevents ordinary unchanged registration retries and repeated status saves from creating duplicate notifications. A timed retry trigger handles queued work when the account can send again. Setup never sends historical registrations as a bulk backfill.

The receipt and organiser dashboard show the email processing result:

- **Sent:** Google accepted the send request. This is not proof of inbox delivery; check spam and the entered address.
- **Queued:** waiting to be sent. A quota or pre-send service problem can delay it.
- **Unknown / needs review:** a send may have happened, but its result could not be confirmed. Automatic retry is paused for that message to avoid another copy. Check with the captain and use the organiser's **Email captain** link for a deliberate follow-up if needed.
- **Not queued / not configured:** check the Google setup, queue sheet and authorisation; the registration itself may still be saved.
- **Cancelled:** a queued place-confirmation was cancelled because the team is no longer Confirmed.

Use the website dashboard for approval. Editing a status directly in Sheets does not run the website's capacity check or approval-email action. If you withdraw a previously emailed confirmation, contact that captain yourself: a sent email cannot be retracted. Do not manually edit email states or delete queue rows to force a resend.

The retry trigger runs approximately every five minutes. If the trigger is missing, run `installEmailRetryTrigger` from the Apps Script editor in the same owner account and grant its requested permissions. Use the project's **Triggers** view to confirm it exists. Updating an old deployment requires running `setupDatabase` again, granting the new email/trigger permissions, and publishing a new deployment version.

Google applies per-account sending limits. The documented Apps Script allowance at the time of this release is 100 email recipients per day for consumer accounts and 1,500 for Google Workspace, subject to change and other account limits. See [MailApp](https://developers.google.com/apps-script/reference/mail/mail-app), [service quotas](https://developers.google.com/apps-script/guides/services/quotas) and [installable triggers](https://developers.google.com/apps-script/guides/triggers/installable).

## How offline saving works

The registration page can be cached after a completed connected visit over HTTPS or localhost. **Save offline on this device** stores the completed form and proof image in that browser's local database. It is not a successful cloud submission. Select **Sync saved registrations** when both the MBL website server and Google are reachable.

Failed entries remain in the local queue. Successful entries are removed after an acknowledged write. Retrying the same unchanged submission uses the same reference to prevent duplicate rows. A lost response can occur after a row was saved; retry the existing entry rather than making a new one.

Offline entries stay with the same device, browser profile and website address. `localhost` and a public website have separate queues. Do not clear browser data, use private browsing for important queues, or switch addresses before syncing. The application does not encrypt local offline data. Use a trusted device and keep copies of necessary records through your normal organiser process.

Both local and hosted installations can write to the **same Google Sheet** when they use the same deployment URL and key. Previously submitted SQLite records are not migrated by this package.

## Upgrade an existing installation

1. Keep a copy of your current website folder and retain its private `data` folder. Sync pending registrations in the existing browser before switching installations.
2. Extract this package to a new folder. Reuse your existing Apps Script project in the correct Gmail account. Replace its `Code.gs` with the new version and save.
3. Run `setupDatabase` in that existing project. It uses the stored database IDs and preserves existing rows, adds the email queue and installs its retry trigger. Grant the new email/trigger permissions; do not delete the project's script properties. Setup does not send old registrations as a bulk backfill.
4. Choose **Deploy > Manage deployments**, edit the existing web-app deployment, choose a **New version**, and deploy. Keeping the existing deployment preserves its `/exec` URL.
5. Configure the new website using the same deployment URL and key, or copy your private configuration into the new `data` folder on your own computer. Keep your chosen admin password when replacing a live installation.
6. Check the connection and one labelled test registration before switching the public website to the new files.

Saving code in Apps Script alone does not update a published version. Google's [deployment guide](https://developers.google.com/apps-script/concepts/deployments) explains how to publish a new version while retaining the URL.

## Publish for players

The Google deployment provides the database connection. The Python website still needs HTTPS hosting. Uploading only `public/` to a static host will not run registration.

Use a Python/WSGI or Docker-capable host with outbound HTTPS access to Google. The included `Dockerfile` runs Gunicorn. In hosting settings, configure these private values:

```text
MBL_ONLINE=1
MBL_ADMIN_PASSWORD=<unique password of at least 16 characters>
MBL_SHEETS_URL=<Apps Script deployment URL ending /exec>
MBL_SHEETS_SECRET=<64-character private API key>
MBL_DATA_DIR=/data
PORT=8000
```

Use the host's assigned port if different. A private writable `/data` directory is needed for local runtime files; the registration records and proofs live in Google. For Python hosting, install `requirements-online.txt` and start:

```sh
gunicorn --bind 0.0.0.0:${PORT:-8000} --workers 2 --threads 4 --timeout 120 server:application
```

Keep secrets in the hosting environment and use HTTPS for the website and organiser login. Allow requests up to 12 MB at the reverse proxy because payment images are transmitted as JSON. Apply appropriate submission/login rate limits at the host. Monitor the Sheet and Google account capacity, and retain private backups of both the Sheet and proof folder. The [Google quota documentation](https://developers.google.com/apps-script/guides/services/quotas) describes service limits that can interrupt writes.

## Troubleshooting

| What you see | What to check |
| --- | --- |
| Python is not recognised | Install Python, enable its launcher/PATH option and reopen the launcher |
| Google database not configured | Run `CONFIGURE-GOOGLE.bat`; confirm both URL and key were entered |
| Connection check fails or Google returns a login page | Use the `/exec` URL; deploy as **Me** with access for signed-out users; grant Sheets/Drive permission in the owning account |
| Key is rejected | Copy `MBL_API_KEY` exactly from **Project Settings > Script properties**; do not add spaces or quotation marks |
| Expected sheet structure is missing | Restore original table names, headers and column order; avoid writing into a modified table |
| A change to Code.gs seems ignored | Publish a new version through **Manage deployments** |
| Registration is saved offline | Reopen the same website in the same browser and sync when connected |
| Submission times out | Retry the same entry/reference and check the Sheet before creating another entry |
| The website works only on your PC | `localhost` is local; deploy the website to HTTPS hosting for public access |
| A registration is saved but its email is queued | Check Google quota, permission and trigger status; keep the existing registration and reference |
| Email status is unknown | Do not resubmit with a new reference; check with the captain before deliberately sending a follow-up |
| Email is marked sent but is not in the inbox | Check spam and the submitted email address; sent means Google accepted the send request |

## What has been verified

The final release passed 14 Python gateway tests, 19 Apps Script contract tests, and the browser-client behavioral test suite. These cover validation, verified receipts, retry handling, duplicate protection, private proof access, offline queue retention, configuration failures, the confirmed-team limit, email sequencing, deduplication, quota delays, uncertain sends and retry-trigger installation. Google services were simulated for these automated checks.

The homepage and registration form were visually reviewed in a desktop browser and in a 390-pixel mobile layout. The revised 16-team format page and captain email guidance were also checked on desktop/mobile. Mobile navigation, the registration steps and required-field validation were checked. The browser's file-upload approval gate prevented the dummy payment-image upload check; live Google authorization, Drive upload, a complete cloud submission and actual email delivery still need the labelled test above after activation. No real registrations, Google credentials or runtime test entries are included in this package.

For developers, run:

```sh
python -m unittest discover -s tests -v
node tests/test_apps_script.js
node tests/test_client_flow.js
```

## Tournament rules: 16-team edition

The website now uses 16 teams consistently, following the organiser's instruction. The supplied `MBL 24-11-26.pdf` describes four groups of three; this release adapts that structure to **four groups of four**. Each team plays three BO1 group games, giving six games per group and 24 overall. All 16 teams progress to Upper Bracket Round 1, seeded by group position, with no first-round byes. The supplied 12-team draw and its team names are not presented as a 16-team draw.

The PDF's points, BO1 rounds, BO3 Grand Final, placement definitions, general rules, five-minute readiness requirement and Wi-Fi/mobile-data guidance are retained. For four-team group ties, the website explicitly adapts the fastest-winning-match rule to each tied team's shortest recorded winning game; equal recorded times go to the administrators without an extra tiebreaker match. The final is one BO3 title series, with no invented bracket-reset match. Publish actual group assignments and match times when the organisers draw them.

The website collects proof of payment; it does not charge the participant. Confirm payment instructions with the organiser before collecting fees.

## Google references

- Web-app deployment and identity: https://developers.google.com/apps-script/guides/web
- Anonymous versus signed-in access: https://developers.google.com/apps-script/manifest/web-app-api-executable
- Update a versioned deployment: https://developers.google.com/apps-script/concepts/deployments
- Service quotas: https://developers.google.com/apps-script/guides/services/quotas
- Email sending and Reply-To: https://developers.google.com/apps-script/reference/mail/mail-app
- Scheduled retries: https://developers.google.com/apps-script/guides/triggers/installable

Reviewed for this release: 27 November 2026, New Zealand time.
