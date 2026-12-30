# YATRIKA release plan

Work from top to bottom. Ship a private beta after the first two milestones and the beta checks below. Keep the current black and white UI, color photography, curved homepage tagline and Nomad name. Use isolated test accounts and fixtures during development. Keep working settings and credentials outside Git.

## 1 · Account access and trust

- [x] Show Sign Up on the homepage for guests, with Log In on the same page as signup. Show Feed for returning members and restore their account in new tabs. Keep guest browsing and business portal return links.
- [x] Recover a verified account by email. Test expiration, wrong codes, resend, replay, storage errors, session invalidation and fresh login.
- [x] Limit the creator OTP preview to local development. With no approved gateway, show an unavailable state on hosted pages. Verify no badge or identity data is created by a demo.
- [x] Explain the WhatsApp handoff before SOS. Test simulated permission denial, voice support, cancellation and offline fallback.
- [ ] Test on physical Android and iPhone with consenting testers and controlled contact numbers.
- [x] Add blocking for messages, interactions and notifications. Add a role-restricted queue for reports with review history. Test non-admin denial.
- [ ] Set ADMIN_USER_IDS for the first moderator. Add a support address for appeals and confirm who monitors it.
- [x] Document active storage, backup retention, location, media and external providers. Add reauthenticated account deletion with shared media protection.
- [ ] Review the privacy notice and original backup retention before public launch. Account deletion now covers trips, collections, journals and reviews. Include the offline copy and backup retention in the privacy review.
- [ ] Verify mail delivery on staging, backup and restore, access controls, upload bounds, rate limits and model outage behavior. Keep the current snapshot server on one writer until shared storage and queues are implemented.

## 2 · Interface and private beta

- [x] Add a favicon, share metadata, direct Explore YATRIKA and Plan a Trip actions, support footer and branded error pages. Check the scroll story, menus and language switch.
- [x] Add reduced-motion styles across modules and display preferences for light and dark mode. Keep dark as the default.
- [ ] Verify final public sharing previews and test motion preferences on phones.
- [x] Improve feed loading placeholders, empty states, card metadata, icons, double-tap feedback, swipe and zoom viewer. Respect reduced motion and keyboard access.
- [ ] Test focus, contrast, text scaling, touch targets, slow networks, image sizes and video loading.
- [ ] Run beta checks. Invite testers only after the owner confirms the environment, public contact, moderation owner and test accounts.

## 3 · One trip across the app

- [x] Organize saved posts into private collections. Save complete itineraries to My Trips, reopen across devices and handle deleted source posts.
- [x] Add an Explore map with search, accessible list view, clustering and opt-in nearby business results. Support manual city selection without GPS.
- [x] Send selected collection stops to Nomad as editable preferences. Add offline access to selected trips, a PWA install path and a visible last-sync time. Clear private device data at sign-out.
- [x] Add expense splitting, shared editing by username with revocable access and a private journal.
- [ ] Finish Hindi for generated messages, forms and help. The language switch covers the homepage, navigation and common controls.

## 4 · Planning, research and businesses

- [x] Add date-aware weather, stop maps, editable and reorderable stops within days, a keyboard alternative to dragging, budgets and per-person totals to Nomad. Recalculate on edits and preserve PDF and sharing.
- [x] Reorder whole days by dragging day tabs or using the move buttons. Maps show matched stops connected in itinerary order. Use Directions to see roads and actual routing.
- [x] Dashboard gets destination photos, a visual crowd estimate, visit windows, recent weather and news, data timestamps and historical prices only when comparable observations exist. Distinguish estimates from measurements.
- [x] Directory gets photo galleries, reviews with moderation, hours, availability timestamps, directions and owner analytics. Require owner checks before showing a verified badge. Never seed production with fake listings.

### Nomad travel estimates

- [x] Collect starting city, destination, main transport, one-way or round trip, traveler count and optional group transport limit. Reserve the travel estimate before planning local activities. Include it once in the saved total and equal shares.
- [x] Compare bus and train classes by estimated group price. Disable options whose midpoint exceeds the lower of the trip and transport budgets. Flag when the upper estimate exceeds that limit.
- [ ] Before presenting any route as bookable, integrate an authorized operator feed for date-specific routes, availability and fares. This is optional for an estimates-only launch. Current ranges are planning assumptions based on approximate distances in India. A known fare overrides the estimate. Flights need an entered fare. The car option estimates fuel only.

### Map and crowd data

If street tiles fail to load, the dashboard switches to server-rendered [OpenFreeMap](https://openfreemap.org/) tiles. Use **Switch map** to change layers or open `dashboard.html?place=Jaipur&map=alternate` to start with the alternate layer. Keep the map attribution visible. The alternate layer requires outbound HTTPS to `tiles.openfreemap.org` from the Node server. No location permission is required for city search.

Search for a city on the dashboard. Streets come from [OpenStreetMap](https://operations.osmfoundation.org/policies/tiles/), places from [Overpass](https://dev.overpass-api.de/overpass-doc/en/preface/commons.html) and city coordinates from [Open-Meteo](https://open-meteo.com/en/docs/geocoding-api). Plan production capacity and check usage terms before scaling. Verified local listings with public coordinates are added within 13 km of the city center. Edits require renewed verification.

- Keep BESTTIME_API_KEY on the server. Set BESTTIME_ENABLED=true to opt in. Rotate exposed credentials before deployment. The map can run without a key.
- BESTTIME_DAILY_CALLS limits requests per server process per UTC day. It resets on restart. Requests and provider credits are different units. Check [BestTime usage](https://documentation.besttime.app/) for the account plan. Each city query asks for up to ten attractions. Forecasts are cached by city and hour. Live lookups require an eligible venue and a signed-in user.
- Heat represents relative busyness. An hourly forecast and a live reading are labeled separately. Recent venue-specific reports in news can supply context if provider readings are missing. No absolute visitor totals are inferred.
- A signed-in traveler can report a crowd level at a venue. Reports expire after one hour or server restart. Show a group signal only after three distinct accounts contribute. Where both community and external readings exist, each gets half the weight. Near me uses the device locally. No background user tracking is required.
- In the feed, moderators can publish or reject pending reviews under **Privacy & safety → Business reviews**. Listing owners see review distribution and detail views since restart.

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

## Vercel

- Use the Express preset with the repository root as the project directory. The build runs `node publicFiles.cjs` to stage browser files in `public/`. The API imports the Express app from `server.js`. Only the standalone Node process starts a port listener.
- Set `SESSION_SECRET` and `MONGODB_URI` in the deployment environment. Keep `MONGODB_DB_NAME` consistent with the intended database. Set the mail and AI provider variables for the corresponding features. Never add the local environment file to Git.
- Run `npm run test:hosting` for the isolated startup checks. After a deployment, check both the homepage and `/api/health`. An available homepage can coexist with a database outage.
- The app still stores outstanding email codes and live connections in process memory. Snapshot writes need a single writer. Use a single persistent Node service for those workloads until shared state and coordination are implemented.

## Owner decisions

The repository already has a Render configuration. Confirm the hosting target and domain, support address and first moderator account before staging. Live creator verification needs an approved provider. Keep it unavailable otherwise. Put service credentials directly in the host's protected environment settings.
