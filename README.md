# QueryQuest · Free-tier phone pilot

This is a Render deployment package, not an active URL. React is compiled by Node, served by FastAPI and uses relative API paths. One Render service listens on PORT. Render terminates HTTPS. Neon, Atlas and Upstash store the data outside the disposable container. The pilot is for simulated orders only.

## 1. Make a private repository

Extract QueryQuest-Render.zip. On https://github.com/new create an empty private repository. Upload the extracted contents, including frontend, through Add file → Upload files. At the repository root you should see render.yaml, Dockerfile and setup.sql. Keep the unmodified SQL placeholder in Git. Never upload the entire original workspace, secret files, environment screenshots or local data.

## 2. Prepare Neon PostgreSQL

Choose Free at https://console.neon.tech/ and create a fresh project near Singapore if available. Use a new database without a phase3 schema. The supplied setup.sql is a one-time transaction for a blank database. It creates 14 tables, a receipts view, indexes, ten placeholder store owners, ten demo shops and 200 product variants. No student accounts, credentials, reviews, sales or historical orders are imported.

In the Neon SQL editor, as project owner, paste setup.sql. In the editor only, replace BOTH occurrences of REPLACE_IN_EDITOR with the same new random 40-character alphanumeric password from a password manager. Run the entire script once. Do not save the edited script in your repository or share SQL history. Retain the password privately. The login qq_app can use the application tables but has no grant to promote managers or update users.is_admin.

Open Connect. Disable connection pooling because this app pools direct sessions. Choose qq_app if available, or change the username and password in the direct connection string. Keep the provided database, host and TLS parameters. Use a postgresql:// URL with sslmode=require or verify-full. No psql command wrapper or surrounding quotes.

## 3. Prepare the other data services

- At https://cloud.mongodb.com/ create a Free M0 cluster. Create a database user with readWrite on queryquest only. Choose Drivers → Python and copy the mongodb+srv:// URI with the database user's password substituted. Use an alphanumeric random password or URL-encode special characters. Keep the authentication database from Atlas. The application selects queryquest.reviews. After the Render service exists, allow the service's outbound CIDRs in Atlas Network Access. Do not allow the whole internet.
- At https://console.upstash.com/ create a dedicated Free Redis database. Copy the TLS Redis connection URL beginning rediss:// including its password, host and port. The REST URL and REST token are different. Use a separate database from other projects.
- Check each resource shows Free before accepting. Do not enable a paid plan, paid add-ons or automatic upgrades. Stay within quotas. Do not run the concurrency labs against free services.

## 4. Deploy with Render

At https://dashboard.render.com/ choose New → Blueprint. Connect the private GitHub repository, select the branch with render.yaml and review the service plan. Use the free Docker web service in the blueprint, with no additional Render database. Enter only these three secret values when prompted.

| Name | Value |
|---|---|
| DATABASE_URL | Neon direct TLS PostgreSQL URI for qq_app |
| MONGODB_URI | MongoDB Atlas SRV URI |
| REDIS_URL | Upstash TLS Redis URI |

Render generates JWT_SECRET and PILOT_CODE independently. Keep JWT_SECRET private. The pilot code is for the outer access screen. The app still requires individual account logins. The Docker command reads PORT from Render. No VITE variables or public frontend secrets are needed.

Deploy, then open the service's Connect → Outbound section. Add its listed ranges in Atlas. Copy the actual onrender.com HTTPS URL from Render. Check /live first. It only verifies the web process, not the databases. Open the root URL, enter PILOT_CODE from Render Environment and verify the menu. Use /docs or /health in the same browser after unlocking. If reviews are unavailable inspect the Atlas address list and URI. To check Redis use the browser Network tab, request /products?store_id=1 twice in 30 seconds and inspect X-Cache. HIT means Redis worked. BYPASS can indicate an unreachable Redis server.

## 5. Set up a shopkeeper for the first shop

Unlock the pilot, create a separate account yourself through the student interface, then check /auth/me using Swagger or inspect the registration response for its numeric ID. Registration does not verify an email address. Never promote a stranger based on email alone. In the owner Neon SQL editor replace 11 and the example email with the new account's verified ID and email. Confirm store 1 is correct.

    INSERT INTO phase3.store_managers(user_id,store_id)
    SELECT c.user_id,1 FROM phase3.credentials c
    JOIN phase3.users u ON u.id=c.user_id
    WHERE u.id=11 AND u.email='manager@example.org'
    ON CONFLICT DO NOTHING RETURNING *;

Expect one returned row for a new assignment. Visit /shop in the unlocked browser and sign in again. Use a different student account to test ratings.

## 6. Verify on your phone

Open the exact HTTPS URL in Chrome or Safari over mobile data, enter the pilot code, and select a shop. Register a disposable student account, place a practice order and leave the receipt open. On the laptop at /shop complete the simulated pickup. Check the phone receipt updates, save a review and reload the product rating. Close Docker Desktop on the laptop and reopen the URL to confirm cloud independence. Use Add to Home Screen for a shortcut.

A new browser or a 12-hour pilot cookie expiry requires the code again. Refreshing the page or the 15-minute JWT expiry requires a new login. Rotate PILOT_CODE to revoke pilot sessions. No domain purchase, router forwarding or public database port is required.

## 7. Free plan limitations

Idle Render services sleep after 15 minutes. Expect a slower first visit. Usage limits, provider signup requirements and quotas can change. If zero cost is essential, avoid adding billing methods and stop if asked to approve a charge. This pilot has no automated backups across providers, email verification, rate limiting, moderation or real payment verification. Keep it invite-only.

References: [Render free](https://render.com/docs/free), [Blueprint](https://render.com/docs/blueprint-spec), [outbound IPs](https://render.com/docs/outbound-ip-addresses), [Neon plans](https://neon.com/docs/introduction/plans), [Atlas Free](https://www.mongodb.com/docs/atlas/tutorial/deploy-free-tier-cluster/), [Upstash Free](https://upstash.com/pricing/redis).
