# Releasing Salesflow on Google Play

Audience for now: **ELT agents only** (company-owned phones) via the **Internal testing** track. Public production is optional and
riskier (see "Call-log permission").

## 0. Facts that decide the path
- **Call-log permission is restricted** by Google Play. A non-default-dialer app needs an approved exception in the
  *Permissions Declaration Form*. The closest fit is **"Enterprise archive, CRM and device management"**, which is a
  temporary exception reviewed case by case. "Call recorders" is an *invalid* use, so the wording must be accurate:
  Salesflow does **not** record; it uploads files that the phone's own recorder saved in a folder the user picked.
  Policy: https://support.google.com/googleplay/android-developer/answer/10208820
- Internal testing (up to 100 testers by email) avoids a public listing and most review friction. Production needs the
  declaration approved first.
- **Personal** developer accounts created after 13 Nov 2023 need a closed test with 12 testers for 14 days before
  production access (does not affect Internal testing). Check Play Console > Settings > Developer account > Account details.
- Package name `com.geniusmundi10.salesflow` is permanent once an app is created. If the app already exists in the console,
  the **same upload key** must be used (or reset via Play Console > App integrity > App signing > Request upload key reset).

## 1. One-time: create the upload key (on YOUR machine, never commit it)
Play App Signing means Google holds the real app-signing key; the key below is only an *upload key* and can be reset if lost
(but back it up anyway: two copies, off this PC).

```bash
keytool -genkeypair -v -keystore salesflow-upload.jks -alias salesflow -keyalg RSA -keysize 2048 -validity 10000
```
Keep the file and both passwords in a password manager. Then create `android/keystore.properties` (git-ignored):
```
storeFile=C:/path/to/salesflow-upload.jks
storePassword=...
keyAlias=salesflow
keyPassword=...
```

## 2. Build the signed bundle
```bash
npm run cap:sync
cd android && ./gradlew bundleRelease
```
Output: `android/app/build/outputs/bundle/release/app-release.aab`. Each upload needs a **higher `versionCode`** in
`android/app/build.gradle` (now 16 / 1.8.0).

## 3. Play Console: create the app
1. All apps > **Create app**: name *Salesflow*, default language English (India), **App**, **Free**, accept declarations.
2. **App content** (all must be completed before production; several before testers):
   - **Privacy policy URL:** `https://callflow.eltcorporate.com/privacy.html` (deploy first; replace the contact placeholder).
   - **App access:** the app needs login, so give Google a working test agent account (email + password) and say it needs
     a phone number list; reviewers cannot see real data.
   - **Ads:** No. **Content rating:** questionnaire, category "Utility/Productivity", expect Everyone/3+.
   - **Target audience:** 18+. **News app:** No. **Government app:** No. **Financial features:** none.
   - **Data safety** (see 5). **Permissions declaration** for Call log (see 4).
3. **Testing > Internal testing > Create new release**: upload the `.aab`, release name `1.8.0`, notes, **Save > Review > Start rollout**.
4. **Testers**: create an email list of the agents' Google accounts; copy the **opt-in link** and send it. They install from
   the Play Store through that link.

## 4. Permissions Declaration Form (Call log)
Select **"Enterprise archive, CRM and device management"** (not "call recorder"). Suggested explanation:

> Salesflow is an internal CRM companion app for ELT Corporate's sales team, installed only on company-owned phones.
> It reads the call log (READ_CALL_LOG) to create business call records in ELT's CRM database: the other number, time,
> duration and direction of calls on ELT's business numbers (and on phones designated as company phones). It detects the end
> of a call (READ_PHONE_STATE) to sync it promptly. The app does not record calls: it uploads files the phone's own
> recorder saved in a folder the employee selects with Android's folder picker. Data is used only for ELT's sales
> performance review and CRM, is shown to the employee and ELT administrators, and is never sold or used for advertising.
> A prominent in-app disclosure and consent screen is shown before the permission prompt.

Attach a short screen recording showing: the disclosure screen, the permission prompt, the folder picker, a synced call in the call log.

## 5. Data safety answers (matches the code)
| Question | Answer |
|---|---|
| Does the app collect/share user data? | Collects: yes. Shares with third parties: only service providers acting for ELT (no sale). |
| Personal info | Name, email address (account) |
| Calls and SMS log | **Call log** (number, time, duration) |
| Audio | **Voice or sound recordings** (call recordings uploaded from the user's chosen folder) |
| Contacts | Saved contact name shown in the call log (collected with the call-log entry) |
| App activity/ Device IDs | None collected for ads; device token for the app's own sync only |
| Purposes | App functionality; Account management; (Analytics: call analysis for business review) |
| Encrypted in transit | Yes (HTTPS) |
| Users can request deletion | Yes (contact ELT; accounts are managed by ELT) |
| Optional data? | No: call-log sync is the core function of the app |

## 6. Store listing (Internal testing only needs a name; production needs all of these)
- **Name:** Salesflow. **Short description (80):** ELT sales calling, call logs and recordings in one place.
- **Full description:** draft from the privacy policy; mention it is for ELT employees.
- **Assets:** app icon 512x512 PNG; feature graphic 1024x500; at least 2 phone screenshots (take from a real phone).

## 7. Before each upload (checklist)
- [ ] `versionCode` increased. [ ] Release built from `main`. [ ] `npm test`, `npm run typecheck:api` pass.
- [ ] Installed the **release** build from the Play internal track on a real Samsung phone and checked: setup screen,
      permissions, sign-in, a call, a synced recording, signing out stops sync.
- [ ] API deployed to production (`/api/mobile/*`).
