# Refactor unification handoff

Branch: `feature/refactor-unification`; verified base: `e73867ac8251b204504b64d65bb074698d639859` (`origin/develop`).
The original working tree was clean; the guide remains on `feature/refactoring-guide` (`8394157`).

## Checkpoint 1 — baseline CI and contract inventory

- Removed the duplicate SH-A01 destination-routing invocation from standard CI; its original mandatory invocation remains.
- Updated `src/README.md` to describe the actual projects and ownership, not the empty initial placeholders.
- Added a synthetic `AssemblyPointChanged.v1` contract example matching the Situation catalog producer and documented its routing key. No runtime contract changed.
- The current runtime comprises five independent .NET owners plus Gateway. All default state is local; optional broker and database paths are retained.

## Runtime inventory (initial, to refine alongside each slice)

| Owner | Writes / reads | Storage, events and profiles | Existing checks |
| --- | --- | --- | --- |
| Management | Alerts, progress, EWSS and Grouping commands; incident/case/plan queries | JSON / optional PostgreSQL, outbox and memory/RabbitMQ; Grouping fixture opt-in | Offline, Grouping, Management unit/full |
| Situation | Closures, reviews, imports, assembly-point commands; snapshot and catalog reads | JSON, optional catalog PostgreSQL and outbox; sample/Valencia | Offline, destination, catalogs, site events |
| Routing | Draw and instruction commands; distributions, destination and instruction reads | Local journal, optional RabbitMQ; graph, recorded/live ORS and forecast modes | Routing unit, destination, reservation/publication journeys |
| Dispatch | Assistance, unit assignment and progress commands; task and ranking reads | JSON / optional PostgreSQL; optional RabbitMQ notifications | Offline, ORS, PostgreSQL and notification suites |
| Sheltering | Catalog, assignment, reservation, admission/departure writes; availability and reception reads | JSON / optional PostgreSQL; catalog and allocation outboxes, optional RabbitMQ; demo/readonly/OIDC catalog access | Catalog/reception, reservation, publication, broker, database and browser suites |
| Gateway | Forwarding, link-profile and queue operations; composed client views | Local state, optional sign-in, loopback-only public entry | Offline, connectivity, Gateway unit and browser suites |

## Confirmed gaps and priorities

| Priority | Evidence | Classification / acceptance |
| --- | --- | --- |
| P1 | `scripts/offline_demo.py` selects either offline or shelter tests; `compose.sheltering.yaml` is an opt-in overlay | Confirmed missing default integration. Default sample must include the fifth owner and a mandatory same-session workflow. |
| P1 | Grouping evidence and Routing destination evidence only wired in test setup; existing rehearsal uses separate fresh-state suites | Confirmed integration gap, not yet a combined journey. Keep existing regression suites and add a real same-state scenario. |
| P1 | `src/Management/Program.cs`, `src/Dispatch/Program.cs` and local Gateway demo wiring | Authorization and data-scope review required: confirm intended demo vs authenticated behavior and preserve fail-closed protected paths. No security defect claimed without validation. |
| P2 | `docs/offline-demo.md` vs `README.md`; launcher accepts only sample/Valencia, while README still mentions Warsaw | Confirmed documentation discrepancy; preserve actual supported runtime and research removed Warsaw assets before making a behavior change. |
| P2 | `offline-ci.yml` duplicate destination check | Corrected in this checkpoint. PostgreSQL job service blocks match the jobs that reference them on this base. |
| P2 | `src/README.md` and missing event fixture | Corrected in this checkpoint. |
| P2 | `docs/tools/README.md` only provides the initial short list | External verification and integration matrix pending. No live hardware, real provider credentials or partner APIs have been verified. |

## Verification / limits

- `dotnet build Cassini.Offline.slnx -m:1`: passed (0 errors; 4 NU1900 warnings, vulnerability feed unavailable).
- `python -m json.tool contracts/events/AssemblyPointChanged.v1.json` and `git diff --check`: passed.
- `docker compose config --quiet`: passed; engine access denied in restricted execution, so image build/start not verified.
- GitHub connector returned no pull-request workflow run for the merge SHA; baseline remote CI status not established.
- Initial HTTP tests in restricted execution could not reach the local ready endpoint although the service was listening. Repeat outside that restriction on alternate local ports: all passed (`offline_demo.py --test --no-build`, `offline_demo.py --sheltering --test --no-build`, `destination_routing_integration.py --no-build`). Coverage included alert/draw/closure, Dispatch, connectivity, catalogs and restart, reception and restart, first-leg fallback and blocked exit. No external live data was used.

## Checkpoint 2 — sample launcher includes Sheltering

- The standard `python scripts/offline_demo.py --scenario sample` now starts Sheltering, configures owner URLs and exposes the feature through Gateway. The normal `--test` verifies the feature as well as the original offline regression.
- Legacy `--sheltering` still selects sample, keeps its original state directory and retains the isolated catalog/reception suite. Default Valencia launching without CLI options is unchanged; sample-only data is not enabled for Valencia. No synthetic destination booking is injected into the production-like sample path.
- `python scripts/offline_demo.py --test --no-build --port 15080`, `python scripts/offline_demo.py --sheltering --test --no-build --port 15080`, `python tests/grouping_integration.py --no-build --port 15180`, Python compilation and `git diff --check`: all passed. Valencia inputs were not prepared/run in this checkpoint; no Compose or service code changed.
- Checkpoint 1 pushed as `411bfa07dd8a5474f1cd9aa805a2afb4b907d1d7`; remote SHA matched. PR creation was denied by GitHub integration (`403`); [create PR to develop](https://github.com/MarekR8/CASSINI-Guardians-of-the-Galaxy/compare/develop...feature/refactor-unification?expand=1). The connector only lists PR-triggered workflows and returned none for that commit; CI is not confirmed.

## Checkpoint 3 — default Compose includes Sheltering

- Moved the sample owner, private network, own volume, health check and service URLs into `compose.yaml`. The legacy sample overlay remains usable. Valencia explicitly disables sample seed, destination URL and gateway exposure (it has no verified Sheltering catalog); its service list still has the original five processes. No data from sample is presented as Valencia shelter capacity.
- Added the Valencia Compose configuration check in CI and a mandatory feature assertion in the base-image rehearsal. Standard image build now uses base Compose directly.
- `docker compose config --quiet` passed for base, legacy, Valencia, PostgreSQL and RabbitMQ overlays; base service list includes Sheltering. Docker Desktop engine 29.3.1 / Compose 5.1.1: all six images built. `python tests/sheltering_rehearsal.py --images-only --image-port 16880`: passed base offline/connectivity, legacy catalog, no-internet probe and catalog restart. `offline_demo.py --test --no-build` and `--sheltering --test --no-build` both passed on local port 15080. `git diff --check` passed. Valencia data was not prepared locally; actual Valencia startup and browser UI were not verified here. PostgreSQL/RabbitMQ config validated, but their runtime suites were not run in this checkpoint.
- Checkpoint 2 pushed as `b0eccb64481b11a10e8ca48c9feeed6bd545ed6f`; remote SHA matched. PR remains blocked by the integration; no PR-triggered CI run was returned for checkpoint 2.

## Checkpoint 4 — mandatory default sample journey

- Enabled Grouping's existing synthetic evidence file in the local sample launcher (demo mode only, explicit configuration untouched) and default Compose; Valencia disables it. The Management image carries that file. No synthetic booking or hold fixture was added to the default runtime.
- Added `tests/sample_sheltering_flow.py` to ordinary `offline_demo.py --test` (fresh state distinct from the regression that disables every exit) and the default-image rehearsal. It exercises an alert, weighted draw, full sites with independent first leg, bridge closure/withdrawal and northern exit, explicit simulated position/exit, required-care split rejection, separate pending assistance, reservation, publication, closure withdrawal, new site through the outside-only connector, admission and departure with idempotent receipts. The case-14 allocation is ungrouped; separate cases 15/16 exercise required-care and unresolved transport. This is not yet a live approved group-plan/dispatch-to-reservation chain, and the test intentionally does not claim a verified transport window where none exists.
- Local tests passed: standard launcher with build and again without build, legacy catalog/reception, Grouping, destination routes, reservations, publication, Management/Routing/Sheltering domain checks. The first Management test attempt used an inaccessible OS temp location; rerun with workspace `TEMP`/`TMP` passed. Base and Valencia Compose configs passed. Docker built all six images and `tests/sheltering_rehearsal.py --images-only --image-port 16880` passed all image steps, including the new default sample flow, offline probe and restart. No actual Valencia, device or provider run; no UI/Playwright run yet.
- Checkpoint 3 pushed as `4a7b24325bd79a57caddfbeec02ade8ed7c345e1` and verified. GitHub integration returned no PR-triggered workflows. The public Actions page could not be fetched. CI remains unconfirmed; PR remains blocked by permissions.

## Checkpoint 5 — defensive Gateway query policy

- The authenticated resident role now reads only explicit public Situation/network/routing operations. Private, case-bound and unknown operations default to staff-only; authorized staff and the local demo retain previous behavior. Gateway role-policy unit tests exercise allowed and denied public-operation classes, and the runbook no longer claims all roles can read all queries. This is defense at the Gateway boundary, not complete owner-level authorization; the demo remains local-only.
- `dotnet build Cassini.Offline.slnx -m:1` passed (0 warnings/errors, advisory feed reachable on the authorized run). Gateway tests, standard offline and legacy shelter/reception tests passed. Gateway image rebuilt, fresh default stack became healthy, and `npm test` under `tests/e2e` passed the sample browser journey (1 passed, Valencia intentionally skipped). Only the isolated test project was removed afterwards. Keycloak role tokens/full-profile browser were not exercised; role policy was tested directly. No actual residents or credentials were used.
- Checkpoint 4 pushed as `8873a4403cfd4623bfbfa840a1b61e759e8d87da`, remote SHA matched. Connector returned no PR-triggered workflows; CI remains unconfirmed, PR permission still blocked.

## Checkpoint 6 — integration inventory and architecture documentation

- Checked the official 12th-edition Playbook and toolkit pages, plus provider documentation. Expanded `docs/tools/README.md` with use, owner, mode, actual artifact, visible test, access/licence, evidence validity and status. In particular, existing ORS recorded-path fixtures are synthetic; APEx flood output, Kinéis device/API and ATT identity require further access or clarification. No new live or hardware integration is claimed.
- Added blank local product/partner input fields and preparation credential placeholders; no key or personal data was added. Updated actual source/branch guidance, HTTP/event conventions, service diagram and tested sequence diagram. Earlier target architecture is preserved and clearly distinguished. The UI publication column is still disconnected; the tested HTTP publication must become visible without implying an instruction is current when evidence is unavailable.
- JSON template validation, `git diff --check` and standard offline regression including the integrated sample flow passed; no runtime code changed. External terms checked where readable; actual provider entitlement, responses and licence for partner outputs remain unverified. Checkpoint 5 pushed as `3e669365754e090683816da33493b4c3ffeef5aa`, remote SHA matched; connector returned no PR-triggered run, CI still unconfirmed.

## Checkpoint 7 — published-route column reads Routing's instruction

- PR to `develop` opened from the user's account: [#37](https://github.com/MarekR8/CASSINI-Guardians-of-the-Galaxy/pull/37). Checkpoint 6 (`eb29837`) has a green `Offline demo CI` push run.
- `apps/web/js/panels/sheltering.js`: the "Opublikowana trasa" column now reads `sheltering/queries/shelter-instruction` per assignment instead of the fixed "nieopublikowana · SH-T06". Only `Current` reads as "opublikowana · trasa N" (with "wygasła" after `validUntil`). Other SH-W5 states have their own labels. A failed instruction read shows "brak odczytu instrukcji" and never falls back to the reservation. A stale panel shows "ostatnio: … (niepotwierdzone)" and offers no action. `PendingPublication` / `WithdrawalPending` rows offer **Opublikuj trasę** / **Wycofaj trasę**, which send `reconcile-shelter-instruction`; Routing decides. No contract or service code changed.
- `tests/sheltering_browser.py`: expected route states are read from the owner. The test checks that only `Current` reads as published, the stale label of the published route, no table actions while stale, and after the operator's admission `WithdrawalPending` → **Wycofaj trasę** → "wycofana · ArrivedAtShelter (trasa 1)". The SH-T04 exercise leaves no `PendingPublication` row, so the **Opublikuj trasę** click is not covered in the browser; the HTTP publication suite covers that path.
- `docs/offline-demo.md` describes the column states. The SH-T07 task document is left as the historical spec.
- Local (Windows, .NET 10.0.404, Playwright 1.49.1 Chromium): `tests/sheltering_browser.py` with build passed; `offline_demo.py --test --no-build` (including the default sample flow) and `--sheltering --test --no-build` passed; `git diff --check` passed. The Playwright `tests/e2e` suite does not touch this panel and was not rerun.

- CI on `5ae1013`: the `pull_request` run passed. The `push` run failed in `verify-sheltering-events` at the board assertion right after `settled`. Cause: `sheltering.events` also carries Sheltering's own allocation events, so the ack threshold (count of Routing events) can be reached before the final withdrawal is consumed. The test now also waits for the board entry to reach `Withdrawn`; the assertion is unchanged. It passed 3 consecutive times locally on fresh RabbitMQ 4.4 + PostgreSQL 17. **This diagnosis was incomplete and the job failed again on `c555855`; see checkpoint 10.** (A second run on the same database fails at booking because the state is not fresh; CI always starts empty.)

- CI on `fa4dd19`: the `push` and `pull_request` runs both passed. PR #37 was closed unmerged at 21:59 UTC and reopened on the owner's request; it remains the PR for this branch.

## Checkpoint 8 — coordinator scope on allocation and publication commands

- Confirmed defect, reproduced before the fix: with `Sheltering:OperatorsFile` set, an anonymous `open-shelter-assignment` returned 200 and wrote an assignment. None of the five allocation commands or `reconcile-shelter-instruction` checked the caller.
- All six commands now share one endpoint filter, `OperatorDirectory.RequireCoordinator`. It requires a coordinator of every referenced incident: the command's, each batch target's and the `groupPlanRef`'s. It runs before the handler, so a stored receipt needs the same authority. `ICoordinatorCommand` is implemented explicitly, so command JSON and stored receipts are unchanged. Without the file, the local demo behaves as before.
- `tests/sheltering_publication_integration.py` (standard CI) restarts on the same state with operator accounts. It covers 401, wrong role, other incident, mixed batches, a foreign plan, receipt replay, unchanged state after refusals, and an authorized coordinator. In `tests/sheltering_browser.py` a shelter operator is refused the withdrawal and the coordinator performs it. The accounts and tokens are synthetic and generated per run.
- Local: full build with 0 warnings, publication, browser, `offline_demo.py --test` (with the sample flow), `--sheltering --test`, reservations, destination routing, Grouping and the SH-W5 replay all passed. RabbitMQ, PostgreSQL and Docker were not rerun locally; no storage, broker or Compose code changed.
- Still open:
  - Sheltering's allocation and instruction queries, including the outbox and evidence, do not check the accounts. Routing reads `shelter-assignment` without a credential, so it needs a service reader credential first (Grouping already has `Grouping:ReadToken`).
  - Routing's own `publish-route` and `withdraw-route` did not check the caller (closed in checkpoint 9).
  - `SiteCatalog:AccessMode=oidc` protects `configure-shelter` only. Without `OperatorsFile`, the six commands remain open in that mode.

- CI on `f21f96a`: all 11 jobs passed in both the `push` and `pull_request` runs, including RabbitMQ, PostgreSQL, images and e2e.

## Checkpoint 9 — service credential for Routing's instruction commands

- Confirmed defect, reproduced before the fix: with operator accounts on, an anonymous `publish-route` sent directly to Routing returned 200 and issued route version 3, bypassing the coordinator check.
- `src/Routing/Publication/PublicationAccess.cs`: with `Routing:PublicationTokenSha256`, `publish-route` and `withdraw-route` require the matching bearer token (`401 ServiceAuthenticationRequired`). The check runs before the receipt lookup. An invalid hash stops Routing at startup (checked manually). Sheltering's `RoutingClient` sends `Routing:PublicationToken`. If Routing refuses it, the coordinator gets `503 RoutingAccessDenied`, not a 401 about their own account.
- No DTO, event or stored data changed. Without the hash, the local demo works as before. `start_services` generates a random token per start when operator accounts are on. No token is in Git or in the Compose files.
- `tests/sheltering_publication_integration.py` (standard CI) covers direct calls that are valid apart from the caller (anonymous, wrong token, coordinator token), unchanged state after refusals, the working owner-to-owner publication, and a wrong service token followed by a successful retry of the same command after a restart.
- Local: full build with 0 warnings, publication, browser, `offline_demo.py --test` (with the sample flow), `--sheltering --test`, reservations, destination routing, Grouping, the SH-W5 replay and the Routing checks all passed. RabbitMQ, PostgreSQL and Docker were not rerun locally.
- Still open:
  - The hash and the accounts are separate settings. Routing cannot tell that Sheltering requires accounts, so accounts without the hash leave the direct path open. This is documented in both contracts.
  - Compose does not forward `OperatorsFile` or the publication settings, so the protected mode is tested only with local processes.
  - The unprotected reads and the OIDC gap listed in checkpoint 8 remain.

- CI on `c555855`: the `pull_request` run passed. In the `push` run 10 of 11 jobs passed; `verify-sheltering-events` failed at the "board keeps the withdrawal" assertion.

## Checkpoint 10 — the instruction board handles either owner's events first

- Cause: Sheltering and Routing publish independently, but the board assumed it knew both sides. Two defects, both reproduced in unit tests before the fix:
  - A route event before any assignment event left `status` null, so a valid route read as `WithdrawalPending`, and a withdrawn one was compared against an incomplete row.
  - An assignment event first on a restarted board left route version 0 for good, because `Read` skipped known legs. A route that Routing still held, and that had to be withdrawn, was hidden.
- The CI logs do not show the row's contents. Holding back Sheltering's assignment events on RabbitMQ (binding removed, then restored) reproduced the same failing assertion on the unfixed board: the row was captured at assignment version 0 and later became 6. Unforced runs (6 and 10) did not hit this order. With the fix, the forced run passes.
- `InstructionBoard`: a route event for a leg without assignment facts reads them from Sheltering's local store. `Read` gets missing route facts from Routing once. If Routing is unavailable, the leg is counted in `unverified` and left out of the rows. The route read is not done in the assignment event handler, so a Routing outage does not send those events to the dead-letter queue. The response shape did not change.
- `tests/sheltering_events_integration.py` now waits until the board has both owners' current versions, also after the final restart. The assertions are unchanged. `src/Sheltering/tests` covers both orders and the unavailable Routing case.
- Local: the events test passed once on the file store and 3 times on fresh PostgreSQL 17 with RabbitMQ 4.4. On the default build (0 warnings), the board tests, publication, `offline_demo.py --test`, `--sheltering --test` and reservations passed. All events and data are synthetic.
- Still open: RabbitMQ's acknowledgement statistics lag (6, 10 and 12 were seen at the same point), so after the replay `settled` may return before every replayed event is handled. That could make the replay check too weak, but does not explain this failure. An existing gap read in the event handler still calls Routing, so a longer Routing outage can dead-letter a route event.

- CI on `15ffad7`: all 11 jobs passed in both the `push` and `pull_request` runs.

## Checkpoint 11 — scoped Sheltering reads

- The owner approved this panel change: with operator accounts on, assignments need a token. Without accounts, the local demo works as before.
- `shelter-assignment(s)`, `shelter-candidates`, `allocation-evidence`, `allocation-outbox`, `shelter-instruction` and the live-mode board now check the account. The coordinator reads its own incident. A shelter operator reads only assignments and instructions of people reserved at an assigned shelter. The outbox leaves out other incidents' assignment events. The Sheltering contract has the full table.
- New role `assignment-reader` for Routing: it reads one named assignment and nothing else, including no reception data. Routing sends its token from `Sheltering:ReadToken`. If Sheltering refuses it, nothing is published and the booking stays `PendingPublication`. `start_services` sets the token and keeps existing tokens when an older state directory gets new accounts.
- Panel: without permission, it shows public sites and a request for a token. A 401 or 403 is a known refusal, not stale data. Changing or clearing the token removes the previous account's data at once, also when offline. Also fixed: a failed first read removed the table body, which broke later rendering.
- `tests/sheltering_publication_integration.py` (standard CI) covers roles, incidents, site scope, the outbox filter, no reception access for the reader, and a working and a wrong reader token. `tests/sheltering_browser.py` covers the panel without a token, an account change while offline, the operator's filtered rows and clearing the token. Accounts and tokens are synthetic.
- Local, all passed: builds with 0 warnings; publication, browser, `offline_demo.py --test` (with the sample flow), `--sheltering --test`, reservations, destination routing, Grouping, the board tests, the Routing checks, and the events test on RabbitMQ 4.4 with fresh PostgreSQL 17. The account checks on `shelter-instruction-board` have no test of their own, because the events test runs without accounts. Docker images and the `tests/e2e` suite were not rerun locally.
- Still open:
  - (Closed in checkpoint 12.) Routing's `route-instruction` and `route-outbox` queries, and the `reservationId` path of `first-leg`, did not check the caller. The first two return case, reservation and shelter IDs, so they bypass the new read rules.
  - Each `Sheltering:ReadToken` covers one incident, like `Grouping:ReadToken`.
  - The Compose and OIDC gaps from checkpoints 8 and 9, and the event test and gap-read limits from checkpoint 10, remain.

- CI on `59ad3eb`: all 11 jobs passed in both the `push` and `pull_request` runs.

## Checkpoint 12 — Routing instruction reads and reservations in the first leg

- Two confirmed defects, both reproduced before the fix with operator accounts and the service credential on:
  - An anonymous `route-instruction` returned 200 with the person's instruction. `route-outbox` had no check either.
  - An anonymous `first-leg` with a case and `reservationId` made Routing read the assignment with its own `Sheltering:ReadToken`. It returned `DirectShelter` and the person's shelter. Reservation IDs are `commandId-caseId`, so they are not secret.
- With `Routing:PublicationTokenSha256`, `route-instruction` and `route-outbox` now require the service token, like the two commands. Sheltering already sends it on every Routing call. No new setting is needed, and without the hash nothing changes.
- `first-leg` uses a `reservationId` only for a caller with the service token. Other callers do not get a 401, because a safe exit must not depend on shelter access. They get the normal safe first leg with the reason `ReservationAccessDenied`. The reservation is not looked up, so the answer is the same whether or not it exists.
- If Routing refuses Sheltering's token, `shelter-instruction` now reads `PublicationUnknown` with reason `RoutingAccessDenied`. A reconcile call still returns `503 RoutingAccessDenied` and changes nothing.
- `tests/sheltering_publication_integration.py` (standard CI) sets its own random service token. It covers refused and authorized reads, the unknown state and recovery, `DirectShelter` for the service, and the safe first leg with identical answers for real and guessed reservations. The browser test still covers the launcher's automatic tokens.
- Local, all passed: builds with 0 warnings; publication, browser, `offline_demo.py --test` (with the sample flow), `--sheltering --test`, reservations, destination routing, Grouping, the board tests, the Routing and Gateway checks, and the events test on RabbitMQ 4.4 with fresh PostgreSQL 17. Docker images and the `tests/e2e` suite were not rerun locally. All data is synthetic.
- Still open:
  - `destination-route` and `first-leg` return the node and mobility of the requested cases without checking the caller. With a `groupId`, Routing reads the group with `Grouping:ReadToken`, so it can be used to get around Grouping's access check. This was found by code review and not reproduced. Management's own `incident` and `cases` queries are also open, so plan this together with them. A safe first leg must stay available.
  - With the live bus, a refused service token makes the board's gap read fail, so a route event can reach the dead-letter queue, as in the Routing outage noted in checkpoint 10.
  - The separate settings, Compose and OIDC gaps from checkpoints 8 and 9, the single-incident read token and missing board access test from checkpoint 11, and the event test limit from checkpoint 10 remain.

- CI on `90e323f` (checkpoint 12): all 11 jobs passed in both the `push` and `pull_request` runs, including the images and e2e jobs. PR #37 is open, has no conflicts with `develop` and needs a reviewer's approval.
- Working rule: record each CI result here as soon as it is known. Commits that only record a CI result are not recorded again.

## Checkpoint 13 — the group plan is checked again at publication

- Confirmed defect, reproduced before the fix: after a booking, the plan was flagged (`ReviewRequired`, caregiver unavailable). `reconcile-shelter-instruction` still published the route for `case-16`. The flag does not change `groupRevision`, so Routing's check could not see it. This broke INV-09 and INV-11.
- The publication now makes the same plan check as a booking (`AllocationCommands.RequirePlan`). If Grouping is unavailable, nothing is published. The hold stays. Withdrawals do not need the plan. No DTO or stored data changed.
- `tests/sheltering_publication_integration.py` (standard CI) has a new phase on fresh state: an approved plan publishes `case-15`, then a flagged plan blocks `case-16`. It also checks that no event is added and the hold stays the same. Transport and people are synthetic.
- Local, all passed: full build with 0 warnings; publication, browser, `offline_demo.py --test` (with the sample flow), `--sheltering --test`, reservations, destination routing, Grouping and the board tests. RabbitMQ, PostgreSQL, Docker images and `tests/e2e` were not rerun locally. CI for this checkpoint is recorded below once it finishes.
- Still open: a plan flagged after publication does not withdraw a route that is already `Current`. It needs an explicit coordinator decision or an event-driven withdrawal. A transport window still comes only from the synthetic fixture.

- CI on `472d936` (checkpoint 13): all 11 jobs passed in both the `push` and `pull_request` runs. Work on the next step has started.

## Checkpoint 14 — transport window owned by Dispatch

- New Dispatch contract, described in `contracts/http/dispatch/README.md`: `POST /commands/confirm-transport` and `GET /queries/transport-window?transportId`. The ID is the assignment ID. The operator confirms one vehicle for the whole party, with seats, access, times and an evidence reference. Dispatch checks seats and timing against its route. It checks with Management that the passengers are in the incident, at the pickup node and not evacuated, and with Situation that the route's revision is current.
- Confirming locks every passenger's request, so no other unit can take them. Cancelling reopens all requests and completion closes them. A replan removes the window and, before pickup, frees the passengers' requests.
- Routing reads the window when the ID is not in the fixture. It requires the same people, origin, access, current Situation revision and exit (`TransportDestinationMismatch`). If Dispatch is unavailable, a named route returns 503. The first leg escalates for an assisted party; by code review (not tested), others keep a safe first leg. Fixture windows keep their evidence IDs and the `synthetic` label. Windows from Dispatch have no fixture label.
- Dispatch answers the window query from its own state only, so reading it does not call back into Routing. Assignment versions are not part of the evidence, so progress on the same window does not change its ID.
- Existing Dispatch fields are unchanged. `transport` and `passengerRequestIds` are optional additions, so older saved state still loads. The launcher (sample, overridable) and the base Compose file set `Dispatch__BaseUrl` for Routing. The Valencia scenario does not use it.
- `tests/dispatch_transport_integration.py` is a new step in the mandatory `verify` job. It covers refusals, receipts, locked and freed requests, matching in Routing, unchanged evidence after progress, closure, replan and a new confirmation, restart, completion and unavailable Dispatch. All confirmations and people are synthetic.
- Local, all passed: full build with 0 warnings; the new test, publication, browser, `offline_demo.py --test` (with the sample flow), `--sheltering --test`, reservations, destination routing, Grouping, Dispatch ORS, and the Routing and board tests. `docker compose config` passed for the base, Sheltering and Valencia files. Images, the Dispatch PostgreSQL and notification suites, the RabbitMQ events test and `tests/e2e` were not rerun locally. CI for this checkpoint is recorded below once it finishes.
- Still open:
  - Seats and access are the operator's statement; there is no vehicle register to check them.
  - Partial boarding is not recorded. One progress report covers the whole party.
  - Any situation change needs a replan and a new confirmation, even if it does not affect the route. This can't be done after pickup, so the window is then gone for later checks.
  - Dispatch does not check the caller. With sign-in enabled, the Gateway applies its roles.
  - The dashboard does not show or send the confirmation yet.

- CI on `f2f659a` (checkpoint 14): all 11 jobs passed in both the `push` and `pull_request` runs, including the Dispatch PostgreSQL and notification suites, images and e2e.

## Checkpoint 15 — a required-care pair in the default flow

- `tests/sample_sheltering_flow.py` now continues in the same incident state after `case-14`: an approved Grouping plan for `case-15` and `case-16`, one Dispatch vehicle, one shared booking with `groupPlanRef` and the Dispatch `transportId`, publication for each person, then pickup and the end of the transport task. No destination fixture is used. No service code or contract changed.
- Refusals in the flow:
  - Before the transport is confirmed, both shelters are rejected with `TransportWindowUnavailable`.
  - Booking only one person of the pair returns `RequiredCareSplit`.
  - A replan removes the window, so the second publication returns `RouteIneligible` and keeps the hold. After a new confirmation, the same command succeeds.
- Completing the transport task admits no one and confirms no exit: both assignments stay `Reserved`.
- The existing Grouping evidence could not be used, because a plan must cover exactly the group's members and those sets include `case-14`. `data/demo/sheltering/sample-grouping.json` has a new set, `care-pair-north`, for Situation revision 1. It uses the existing synthetic source label. The other sets are unchanged.
- The flow runs in the mandatory `offline_demo.py --test` (the `verify` job) and on the images in `verify-sheltering-images`.
- Local, all passed: `offline_demo.py --test`, `--sheltering --test`, Grouping, reservations, publication, Dispatch transport, destination routing, browser and the Management tests. All base images were built, and `tests/sheltering_rehearsal.py --images-only` passed, including this flow, the check that there is no internet access, and the catalog restart. This also checks the Compose change from checkpoint 14. RabbitMQ, PostgreSQL and `tests/e2e` were not rerun locally. CI for this checkpoint is recorded below once it finishes.
- Still open:
  - The plan's route times in Grouping are synthetic evidence. Grouping does not compare them with the Dispatch window or with Routing's current route. Sheltering checks that the plan is approved and covers the people, but not that its destination or times match the booking.
  - The pair's flow ends before shelter admission. `case-14` covers admission and departure.
  - Already published routes stay `Current` when the plan is flagged or the transport window is removed.

- CI on `34d0798` (checkpoint 15): all 11 jobs passed in both the `push` and `pull_request` runs. Work on the next step has started.

## Checkpoint 16 — a published route whose group plan is lost

- Confirmed defects, both reproduced before the fix: a published route still read as `Current` after its plan was flagged, and when Grouping could not confirm the plan.
- `shelter-instruction` has a new state, `ReviewRequired`. The route is still published for this hold, but the plan was flagged, replaced or removed. `reason` is the plan check's code. If Grouping cannot be read, the state is `PublicationUnknown` with `GroupingUnavailable`, and the published route stays in `instruction`. Queries change nothing.
- Ordinary movement is not a lost plan. Grouping computes `CaseVersionChanged` when a member's case changes, for example after a position report, without storing a flag. It still blocks a new publication, but not a route that is already published. A stored flag (`RouteEvidenceInvalidated`) always counts, even with the same reason text.
- `reconcile-shelter-instruction` withdraws a `ReviewRequired` route with that reason and keeps the hold, so the leg becomes `PendingPublication`. A retry with the same `commandId` returns the same state and cannot publish. For this, `lastWithdrawal` now includes Routing's `commandId` (an added field). The first-leg code did not change.
- The panel shows "wymaga przeglądu · powód" with **Wycofaj trasę**, and never "opublikowana". The contract, the example and `docs/offline-demo.md` are updated.
- `tests/sheltering_publication_integration.py` (standard CI) covers movement, unavailable Grouping on the query and the command, the flag, repeated reads, the withdrawal and its retry, the kept hold and the blocked new publication. `tests/sheltering_browser.py` covers the panel. All data is synthetic.
- Local, all passed: builds with 0 warnings; publication, browser, `offline_demo.py --test` (with both sample journeys), `--sheltering --test`, reservations, Dispatch transport, destination routing, Grouping, the board tests, and the events test on RabbitMQ 4.4 with fresh PostgreSQL 17. Images and `tests/e2e` were not rerun locally. CI for this checkpoint is recorded below once it finishes.
- Still open:
  - A lost Dispatch window still leaves a published route `Current`.
  - The event-driven board (live bus) shows publication facts only and does not check the plan. This is documented in the contract.
  - `CaseVersionChanged` does not say what changed, so a changed care or mobility need looks like movement until someone flags the plan.
  - A replaced or removed plan uses the same code as the flag, but only the flag has an integration test for a published route.
  - The withdrawal event carries the reason code but not the plan's review evidence.

- CI on `96955b3` (checkpoint 16): all 11 jobs passed in both the `push` and `pull_request` runs. Work on the next step has started.

## Checkpoint 17 — a published route whose transport is lost or changed

- Confirmed defect, reproduced in the default pair flow before the fix: after a replan removed the Dispatch window, `case-15` still read as `Current`.
- Dispatch: new `GET /queries/transport-status`. It tells `Confirmed` and `Completed` from `Lost` (`TransportCancelled` or `TransportWindowRemoved`). `transport-window` is unchanged. If a replan removed the window and the trip then finished without a new confirmation, it stays `Lost`.
- Routing: a route published with a Dispatch window now stores that window (`current.transport`, optional). The new `GET /queries/route-transport` compares it with Dispatch and needs the service token, like the other instruction queries. Other cases, times or another exit give `TransportWindowChanged`. Confirming the same window again makes the route valid again. Routes without a stored Dispatch window return `NotTracked`: no transport, a synthetic fixture window, or a route published before this change. Evidence IDs have not changed.
- Sheltering: a lost or changed transport gives `ReviewRequired` with that reason. A completed trip does not. If Dispatch or Routing cannot answer, the state is `PublicationUnknown`, unless another check already found a loss. Withdrawal and its retry work as in checkpoint 16. Queries change nothing.
- `tests/sample_sheltering_flow.py` (mandatory, also run on the images) covers the removed window, confirming it again, a changed window, restoring it and a completed trip. `tests/dispatch_transport_integration.py` covers the status of removed, cancelled, confirmed, completed and unknown transports, and published routes while Dispatch is unavailable. All data is synthetic.
- Local, all passed: builds with 0 warnings; `offline_demo.py --test`, `--sheltering --test`, Dispatch transport, publication, browser, reservations, destination routing, Grouping, Dispatch ORS, the Routing and board tests, the events test on RabbitMQ 4.4 with fresh PostgreSQL 17, the base image build, and the image rehearsal with no internet access and a catalog restart. The Dispatch PostgreSQL and notification suites and `tests/e2e` were not rerun locally. CI for this checkpoint is recorded below once it finishes.
- Still open:
  - Not tested: withdrawing a route for a transport reason (only for a plan reason), and a transport changed or cancelled after pickup.
  - A new Situation revision alone does not make a confirmed window lost. Nothing rechecks a published shelter route against new closures unless the coordinator acts (INV-01).
  - The event-driven board does not check the plan or transport. Vehicle capacity and partial boarding limits from checkpoint 14 remain.
  - The dashboard can show and withdraw these routes, but it cannot confirm transport.

- CI on `3e5a4bf` (checkpoint 17): all 11 jobs passed in both the `push` and `pull_request` runs. Work on the next step has started.

## Checkpoint 18 — published shelter routes against new closures (INV-01)

- Confirmed safety defect, reproduced before the fix: `bridge-2`, a segment of a published shelter route, was closed, and the route still read as `Current`.
- Routing stores the route's segments at publication (`current.segments`, optional). The new `GET /queries/route-restrictions` compares them with the current closures and needs the service token. Evidence IDs have not changed.
  - `Conflict`: a segment is closed, or has changed since publication even if it is open again. A closure elsewhere does not affect the route.
  - `Unverified`: the route has no stored segments, or the Situation history or revision cannot confirm it.
- Decision on passed segments: every segment counts. A position report does not prove which segments were passed, and a confirmed exit does not cover the shelter leg. A person past the closure may therefore be shown for review. The exercise clock and positions are not used.
- Sheltering checks roads first, then the plan and the transport. `Conflict` and `Unverified` both give `ReviewRequired`. An older route without segments can be withdrawn and published again, which an unknown state would not allow. If Situation cannot be read, the state is `PublicationUnknown`, unless another check found a problem. Queries change nothing. The existing withdrawal keeps the hold, and the safe first leg did not change.
- **Upgrade effect:** every shelter route published before this checkpoint shows `ReviewRequired` / `RouteSegmentsUnknown` until the coordinator withdraws it and publishes it again. Stored data is not migrated.
- `tests/sheltering_publication_integration.py` (standard CI) covers closures elsewhere and on the route, reopening, repeated reads, unavailable Situation, a stored route without segments, withdrawal and its retry, the kept hold and the blocked new publication. Routing unit tests cover the missing history, older snapshot and empty route cases. `start_services` has a test-only `overrides` argument. All data is synthetic.
- Local, all passed: builds with 0 warnings; publication, Routing tests, `offline_demo.py --test`, `--sheltering --test`, Dispatch transport, browser, reservations, destination routing, Grouping, the board tests, the events test on RabbitMQ 4.4 with fresh PostgreSQL 17, the base image build, and the image rehearsal with no internet access and a catalog restart. The browser test does not include a road closure; the panel shows it through the same `ReviewRequired` state. `tests/e2e` and the other Dispatch suites were not rerun locally. CI for this checkpoint is recorded below once it finishes.
- Still open:
  - The check runs when the instruction is read or reconciled. No event or notification is sent when a road closes, and a route is withdrawn only by the coordinator.
  - The event-driven board still shows publication facts only, so on the live bus it can show `Current` while `shelter-instruction` shows `ReviewRequired`.
  - The check does not cover other hazards or a route's expiry. The panel marks an expired route, but the state stays `Current`.
  - The limits of transport and plan checks from checkpoints 14 to 17, and the configuration and access gaps from checkpoints 8 to 12, remain.

- CI on `c8d5cc2` (checkpoint 18): all 11 jobs passed in both the `push` and `pull_request` runs. Work on the next step has started.

## Checkpoint 19 — the live board agrees with shelter-instruction

- Confirmed defect, reproduced on RabbitMQ before the fix: after a segment of a published route was closed, `shelter-instruction` read `ReviewRequired`, but `shelter-instruction-board` still counted the route as `Current`. A closure does not create an instruction event.
- When the board is read, rows that their facts show as `Current` now use the same evaluation as `shelter-instruction` (`InstructionWorkflow.Assess`). The rules are not copied. `state` and `counts` use the result, and each row has a new `reason` field. Other rows keep the state from their facts.
- The evaluation runs outside the board's lock, for at most 8 rows at once per request. A slow service therefore does not delay events. Stored facts, event order, deduplication, the `unverified` count and the coordinator-only access did not change. Versions and IDs in a row can be older than its assessed state; the contract explains this.
- Extra calls from Sheltering for each `Current` row: two reads from Routing, plus one from Grouping with a group plan and one from Routing with transport. Routing also reads Situation, and Dispatch for a stored Dispatch window.
- Measured on Windows with one `Current` row (no plan or transport) and local services, as an average of 10 reads per run: 13.8 and 6.0 ms before (file store, two runs), then 14.5 ms after (file store, one run), and 35.2 and 33.6 ms after with PostgreSQL 17 in Docker. There is no PostgreSQL figure from before the change, and the runs vary, so this is not a benchmark. A board with many rows was not measured.
- `tests/sheltering_events_integration.py` covers the closure, repeated reads, unchanged row facts, the counts, and the board's access rules missing since checkpoint 11 (no token, wrong token, wrong role, other incident, missing incident, coordinator). Board unit tests cover events handled during a slow evaluation, the assessed state and counts, unchanged facts, and skipping rows that are not current. All data is synthetic.
- Local, all passed: the RabbitMQ 4.4 events test, once on files and twice on fresh PostgreSQL 17; both builds with 0 warnings; the board tests, publication, `offline_demo.py --test`, `--sheltering --test`, browser, reservations and Dispatch transport. Images and `tests/e2e` were not rerun locally. CI for this checkpoint is recorded below once it finishes.
- Still open:
  - Only rows that the facts show as `Current` are evaluated again. If the board is behind, another row can keep an older state until its events arrive, for example `PendingPublication` for a route that is already published. It is never shown as `Current` too early.
  - A closure still sends no notification. The change is visible when someone reads the instruction or the board.
  - The event test limit and the Routing outage risk for event gap reads from checkpoint 10 remain, as do the gaps from checkpoints 8, 9 and 12, the transport and plan limits from checkpoints 14 to 17, and the limits listed in checkpoint 18.

- CI on `5a94bc7` (checkpoint 19): all 11 jobs passed in both the `push` and `pull_request` runs. Work on the next step has started.

## Checkpoint 20 — protected mode in Compose

- New optional `compose.protected.yaml` for the sample stack. It mounts the accounts file read-only in Sheltering and passes the publication token, its hash and Routing's `assignment-reader` token. Compose refuses a missing or blank value. The default stack does not use these settings. `.env.example` has blank fields.
- `scripts/protected_config.py <new folder>` generates synthetic accounts and random tokens. It prints no secrets, does not use an existing folder, and does not write inside the repository except in the ignored `artifacts/`. The mounted `operators.json` holds only hashes. `operator-tokens.json` and `protected.env` are secret. File modes limit access to them on Linux; on Windows the folder's permissions apply.
- **Found by the test:** Docker Desktop for Windows (Engine 28.5.1, Compose 2.40.3) ignores `create_host_path: false` and creates a folder in place of a missing accounts file. Sheltering then cannot read its accounts and exits, so access stays closed and `up --wait` fails. Plain `up` returned 0. My first test expected Compose itself to stop. The test now checks what must hold on every platform: `up --wait` fails and Sheltering is not running. The setting stays as an extra safeguard, and the runbook says to always use `--wait`.
- `tests/compose_protected.py` covers the generator's safety rules, each blank value, the generated `--env-file` in a folder with spaces, the unchanged default configuration and a missing accounts file. On built images it covers refused anonymous and wrong-role calls, refused anonymous reads, a coordinator's publication through both service credentials, and refused direct calls to Routing. It runs in `tests/sheltering_rehearsal.py --images-only`, so it is part of the mandatory `verify-sheltering-images` job.
- Before the implementation, the new test failed because the generator and the overlay did not exist.
- Local, all passed: the base image build, the new test, the full image rehearsal (with the no-internet check for the default stack), `offline_demo.py --test`, `--sheltering --test`, publication, and `docker compose config` for the base, Sheltering and Valencia files. No service code changed. The browser, RabbitMQ, PostgreSQL and `tests/e2e` suites were not rerun locally. CI for this checkpoint is recorded below once it finishes.
- Still open:
  - The overlay was not tested with the PostgreSQL, RabbitMQ or Keycloak overlays. Its own stack has no separate no-internet check.
  - If the token and its hash do not match, the services start. By design, route state reads then show `PublicationUnknown`, and publication and withdrawal attempts return `503 RoutingAccessDenied`. A wrong token is tested with local processes, not in Compose.
  - Grouping accounts and the Gateway sign-in are not enabled. Management and Dispatch reads stay open (checkpoint 12), and `configure-shelter` keeps the `demo` access mode.
  - A user with access to Docker can read the tokens in the containers' environment. These are exercise accounts, not an identity system.
  - The OIDC gap from checkpoint 8 and the other limits from checkpoints 10 and 12 to 19 remain.

- CI on `31c4ce5` (checkpoint 20): all 11 jobs passed in both the `push` and `pull_request` runs, including the protected overlay on Linux in `verify-sheltering-images`. Work on the next step has started.

## Checkpoint 21 — OIDC mode without operator accounts is closed

- Confirmed defect, reproduced before the fix: with `SiteCatalog:AccessMode=oidc` and no `Sheltering:OperatorsFile`, an anonymous `open-shelter-assignment` returned 200 and wrote an assignment. An anonymous assignment read also got past the missing access check, to a 404.
- Decision, changed from the plan in checkpoint 20: Sheltering still starts. The existing OIDC tests use the catalog without accounts, so stopping the service would break catalog-only installations. Instead, `OperatorDirectory` refuses every operation that needs an account with `403 OperatorAccountsNotConfigured`, also for a valid OIDC coordinator. This is one check in `Authenticate`, which all of these operations already call, including the live board. Sheltering logs a warning at startup. The OIDC catalog and `shelter-availability` still work, and `demo` and `readonly` did not change.
- With the accounts file, the two kinds of token stay separate: an OIDC token is not an operator account, and an account token cannot change the catalog. Mapping OIDC roles to account operations is not implemented and needs its own decision.
- **Upgrade effect:** an OIDC installation without the accounts file loses access to allocation, reception and instructions until the file is set. Routing then also needs its `assignment-reader` token. Stored data did not change.
- The panel explains that accounts are not configured. The contract and runbook are updated.
- `tests/sheltering_stage_b.py` (mandatory `verify-site-catalog-stage-b` job) covers all 8 account reads outside the live board and all 8 account commands: with no token, an invalid token and a valid OIDC coordinator. It also covers open availability, separate tokens with the accounts file, an authorized account read and command, and that nothing was written. `tests/sheltering_browser.py` covers the panel message with a stubbed response. All tokens are synthetic.
- Local, all passed: builds with 0 warnings; the OIDC test on the file store and on both PostgreSQL 17 backends, with the same audit and outbox counts that CI checks; browser, `offline_demo.py --test`, `--sheltering --test`, publication, reservations and the board tests; the base image build and the image rehearsal, including the protected overlay. The RabbitMQ events test and `tests/e2e` were not rerun locally. The live board in OIDC mode has no test of its own. CI for this checkpoint is recorded below once it finishes.
- Still open:
  - `readonly` is the default when Sheltering starts without the launcher or Compose. Without the accounts file, its account operations are open, although `demo` was not selected. See the next step.
  - OIDC with accounts was not tested in Compose.
  - The other limits from checkpoints 10 and 12 to 20 remain.

- CI on `6e58718` (checkpoint 21): all 11 jobs passed in both the `push` and `pull_request` runs. Work on the next step has started.

## Checkpoint 22 — open account operations need an explicit demo mode

- Confirmed defect, reproduced before the fix in both cases: with `SiteCatalog:AccessMode=readonly`, and with no mode set (`readonly` is the default), an anonymous `open-shelter-assignment` returned 200 and wrote an assignment.
- Without `Sheltering:OperatorsFile`, only an explicit `demo` mode now keeps allocation, reception and instructions open. Every other mode refuses them with `403 OperatorAccountsNotConfigured` and logs a warning at startup. `shelter-availability` stays open, and the catalog rules of each mode did not change. With the accounts file, every mode checks accounts as before.
- Checked every place in the repository that starts Sheltering: the launcher, the base Compose file and the second instance in the PostgreSQL test all set `demo` explicitly, and the overlays keep it. None of them relied on the default, so none needed a change.
- **Upgrade effect:** a Sheltering service started in another way without a mode, or in `readonly` mode, loses access to these operations until it has an accounts file or an explicit `demo` mode. Use `demo` only for a local exercise. Stored data did not change.
- `tests/sheltering_publication_integration.py` (standard CI) covers both cases with all 8 account reads outside the live board and all 8 account commands, with no token and an invalid token. It also covers open availability, refused catalog writes, nothing written, and an authorized account read and write with the accounts file. The test-only `overrides` argument of `start_services` can now also remove a setting. All data is synthetic.
- Local, all passed: builds with 0 warnings; publication, `offline_demo.py --test`, `--sheltering --test`, browser, reservations, destination routing, Grouping, Dispatch transport, the board tests, the OIDC test on the file store, the PostgreSQL test with two instances, the RabbitMQ 4.4 events test with PostgreSQL 17, the base image build, and the image rehearsal with the protected overlay. The OIDC test on PostgreSQL and `tests/e2e` were not rerun locally. CI for this checkpoint is recorded below once it finishes.
- Review of Routing (code review, not changed here): when its shelter endpoints are enabled (not Valencia, and `Sheltering:BaseUrl` is set), a missing `Routing:PublicationTokenSha256` leaves the instruction reads, publication and withdrawal open, and lets any caller of `first-leg` use a reservation. No explicit demo mode is needed, so this is the same kind of gap. See the next step.
- Still open: the limits from checkpoints 10 and 12 to 21, except the `readonly` gap, which is closed. The live board has no test of its own in the `oidc` and `readonly` modes without accounts.

- CI on `885839f` (checkpoint 22): all 11 jobs passed in both the `push` and `pull_request` runs. Work on the next step has started.

## Checkpoint 23 — Routing's open instruction access is explicit

- Confirmed defect, reproduced before the fix: with no publication token hash and no demo setting, an anonymous `route-instruction` returned 200 with a published route. The other instruction operations and the use of a reservation in `first-leg` used the same check. They were not reproduced separately, but the new test covers them.
- New setting `Routing:InstructionAccess`. Without `Routing:PublicationTokenSha256`, only an explicit `demo` value opens `publish-route`, `withdraw-route` and the four instruction queries, and lets `first-leg` use a reservation. Otherwise the operations return `403 PublicationAccessNotConfigured`, and Routing logs a warning at startup. A blank value counts as not set, and any other value stops Routing.
- The token hash always wins over `demo`. `compose.protected.yaml` also turns `demo` off. The base Compose file sets `demo`, and so does the launcher in demo mode without operator accounts.
- `destination-route` and the safe first leg still work for everyone. Without access, `first-leg` ignores the reservation and gives the same answer for a real and a made-up ID.
- In this case Sheltering reports `503 RoutingAccessDenied` when publishing or withdrawing, and `PublicationUnknown` with that reason when the state is read. The message now points to both Sheltering's token and Routing's settings.
- Test tool fix: the test-only `overrides` argument of `start_services` now ignores the case of names. On Windows, inherited names are in upper case, so a setting could stay active when a test meant to remove it. The test-mode cases in checkpoint 22 did not inherit the setting they removed, so their results still hold.
- **Upgrade effect:** a Routing service with shelter endpoints that is started in another way, without a hash or an explicit `demo`, refuses these operations. Configure the token and its hash, or use `demo` only for a local exercise. Stored data did not change.
- `tests/sheltering_publication_integration.py` (standard CI) covers a missing and a blank setting with all six operations, the safe first leg and an open `destination-route`, Sheltering's errors, the hash winning over `demo`, an unknown value, and the published route and outbox staying the same. `tests/compose_protected.py` (mandatory image job) checks that the overlay turns `demo` off. All data is synthetic.
- Local, all passed: builds with 0 warnings; publication, `offline_demo.py --test`, `--sheltering --test`, browser, reservations, destination routing, Grouping, Dispatch transport, the Routing and board tests, the OIDC test on the file store, the PostgreSQL test with two instances, the RabbitMQ 4.4 events test with PostgreSQL 17, the base image build, the image rehearsal with the protected overlay, and `docker compose config` for the base, Sheltering and Valencia files. The OIDC test on PostgreSQL and `tests/e2e` were not rerun locally. CI for this checkpoint is recorded below once it finishes.
- Still open:
  - The largest known access gap is personal data from checkpoint 12. `destination-route` and `first-leg` return the node and mobility of the requested cases without checking the caller. Routing can also read a group with its own `Grouping:ReadToken` for any caller. Management's `incident` and `cases` queries and Dispatch's `assignments` query are open too. Gateway sign-in limits these only for requests through the Gateway, and only when it is on.
  - The other limits from checkpoints 10 and 12 to 22 remain.

- CI on `fe31927` (checkpoint 23): all 11 jobs passed in both the `push` and `pull_request` runs. Work on the next step has started.

## Checkpoint 24 — Routing's access to groups

- Confirmed defect, reproduced before the fix with Grouping accounts on: an anonymous `destination-route` with a known `groupId` returned both members' nodes and mobility. With one member, it revealed the required-care link. Routing read the group with its own `Grouping:ReadToken`. The old integration test expected this anonymous answer.
- Routing now uses its own Grouping credential only for a verified service: the request's publication token must match the configured hash. The explicit demo access does not count. For other callers, Routing passes on the caller's own bearer token, if any, and Grouping decides. This also applies to `first-leg` and publication.
- A refusal is `403 TravelSubjectAccessDenied`, the same for a real and a made-up group. The safe first leg without a group stays open.
- **Upgrade effect:** with Grouping accounts on, Sheltering needs `Routing:PublicationToken` and Routing needs its hash. Without them, candidates, bookings and publications for a group fail safely. Without Grouping accounts, nothing changes.
- `tests/grouping_integration.py` (standard CI) covers `destination-route` and `first-leg` with no token, an invalid token, another incident's account, a group reader and the service, and the same answers for a made-up group. It also covers the safe first leg, the full Sheltering flow for a pair (candidates, booking and publication), and the demo access without a token hash. All data is synthetic.
- New `docs/personal-data-access-plan.md`: a proposal for the remaining open personal data, its callers, the order of work and four team decisions. It is based on a code review, and nothing in it is implemented. Two findings:
  - The resident page downloads every case and assignment and filters them in the browser. The Gateway's resident role cannot read these lists, so the page cannot load its data with that role when sign-in is on.
  - The Android app does not call these operations. Checkpoint 23's next step wrongly said that protecting them would affect it.
- Local, all passed: build with 0 warnings; Grouping, publication, `offline_demo.py --test`, `--sheltering --test`, browser, reservations, destination routing, Dispatch transport, the Routing, Management and Gateway tests, the base image build, and the image rehearsal with the protected overlay. RabbitMQ, PostgreSQL and `tests/e2e` were not rerun locally. CI for this checkpoint is recorded below once it finishes.
- Still open: the gaps in the new plan, and the limits from checkpoints 10 and 13 to 23. Sheltering's candidates use Routing's group access. They are open without an account only in the explicit demo mode, so do not combine that mode with real group data.

- CI on `a480083` (checkpoint 24): all 11 jobs passed in both the `push` and `pull_request` runs.
- The description of PR #37 now covers checkpoints 1 to 24, the upgrade effects, the verification (including the two failed event test runs) and the main open issues. No code changed. The PR is open, has no conflicts with `develop` and needs a reviewer's approval. It was not merged.

## Next step

Wait for two things from the team: a review of PR #37, and decisions 1 to 4 in `docs/personal-data-access-plan.md`. Address review comments on this branch first. After the decisions, start with step 1 of the plan, in a separate PR if the team agrees: reproduce the open personal data reads and commands with tests before changing them. If `develop` changes first, merge it into this branch, resolve any conflicts without losing other people's changes, and rerun the affected tests.
