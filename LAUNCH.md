# YATRIKA release plan

Work from top to bottom. Ship a private beta after the first two milestones and the beta checks below. Keep the current black and white UI, color photography, curved homepage tagline and Nomad name. Use isolated test accounts and fixtures during development. Keep working settings and credentials outside Git.

## 1 · Account access and trust

- [x] Make Log In visible from the homepage and signup. Keep guest browsing and return links to the business portal.
- [x] Recover a verified account by email. Test expiration, wrong codes, resend, replay, storage errors, session invalidation and fresh login.
- [x] Limit the creator OTP preview to local development. With no approved gateway, show an unavailable state on hosted pages. Verify no badge or identity data is created by a demo.
- [x] Explain the WhatsApp handoff before SOS. Test simulated permission denial, voice support, cancellation and offline fallback.
- [ ] Test on physical Android and iPhone with consenting testers and controlled contact numbers.
- [x] Add blocking for messages, interactions and notifications. Add a role-restricted queue for reports with review history. Test non-admin denial.
- [ ] Set ADMIN_USER_IDS for the first moderator. Add a support address for appeals and confirm who monitors it.
- [x] Document active storage, backup retention, location, media and external providers. Add reauthenticated account deletion with shared media protection.
- [ ] Review the privacy notice and original backup retention before public launch. Include future account-linked trips in deletion during milestone 3. Current planner selections are device-local.
- [ ] Verify mail delivery on staging, backup and restore, access controls, upload bounds, rate limits and model outage behavior. Keep the current snapshot server on one writer until shared storage and queues are implemented.

## 2 · Interface and private beta

- [x] Add a favicon, share metadata, direct Explore YATRIKA and Plan a Trip actions, support footer and branded error pages. Check the scroll story, menus and language switch.
- [ ] Verify final public sharing previews and check reduced motion across all modules.
- [ ] Improve feed loading placeholders, empty states, card metadata, icons, double-tap feedback, swipe and zoom viewer. Respect reduced motion and keyboard access.
- [ ] Make light mode optional across modules. Test focus, contrast, text scaling, touch targets, slow networks, image sizes and video loading.
- [ ] Run beta checks. Invite testers only after the owner confirms the environment, public contact, moderation owner and test accounts.

## 3 · One trip across the app

- [ ] Organize saved posts into private collections. Save complete itineraries to My Trips, reopen across devices and handle deleted source posts.
- [ ] Add an Explore map with search, accessible list view, clustering and opt-in nearby business results. Support manual city selection without GPS.
- [ ] Turn a collection into a Nomad itinerary. Add offline access to selected trips, a PWA install path and a visible last-sync time. Clear private device data at sign-out.
- [ ] Add expense splitting, followed by shared itineraries with revocable invitations, a private travel journal and full English and Hindi coverage.

## 4 · Planning, research and businesses

- [ ] Nomad gets date-aware weather, route maps, editable and reorderable days, a keyboard alternative to dragging, budget options and per-person totals. Recalculate on edits and preserve the existing PDF and sharing flows.
- [ ] Dashboard gets destination photos, a visual crowd estimate, visit windows, recent weather and news, data timestamps and historical prices only when comparable observations exist. Distinguish estimates from measurements.
- [ ] Directory gets photo galleries, reviews with moderation, hours, availability timestamps, directions and owner analytics. Require owner checks before showing a verified badge. Never seed production with fake listings.

## 5 · Release checks

- [ ] Point staging at its own database. Restore a backup into an isolated database and verify media, account counts and sample posts. Record the restore procedure and a rollback build.
- [ ] Run npm test and the browser, layout, creator and SOS suites. Test a real inbox and provider outage on staging. Confirm dashboard and planner behavior with and without community posts. Use an approved test account for external checks.
- [ ] Verify HTTPS, canonical domain, origin allowlist, environment variables, health endpoint, error reporting with sensitive fields removed, monitoring and alerts. Check social previews and missing pages.
- [ ] Confirm the mobile device matrix, moderation process, support channel, privacy copy and release owner. Deploy only when requested. Monitor errors, mail delivery and AI spend after rollout.

## Running the checks

- Run `npm test` for the isolated HTTP, recovery, deletion and moderation suites. Storage and email failure messages are intentional fixture cases.
- Run `npm run test:browser` with Chrome installed and the development dependencies from `npm ci --ignore-scripts`. It uses isolated fixtures and mocked delivery. Real SMS, mail and provider checks remain separate.
- Run `npm run preflight` in the target environment. It validates configuration without contacting providers or displaying credential values. A local checkout normally has unmet production settings.
- Host values take precedence over the first non-empty entry in `.env`. Keep a single active SESSION_SECRET. A different value invalidates existing logins.
- In the feed, open your own profile and choose **Privacy & safety**. Moderators listed in ADMIN_USER_IDS can open **Review reports** and **Review history** there.

## Owner decisions

The repository already has a Render configuration. Confirm the hosting target and domain, support address and first moderator account before staging. Live creator verification needs an approved provider. Keep it unavailable otherwise. Put service credentials directly in the host's protected environment settings.
