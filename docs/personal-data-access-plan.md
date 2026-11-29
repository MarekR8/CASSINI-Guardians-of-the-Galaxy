# Access to personal data · proposal

**Status:** proposal from 29 November 2026. Nothing in it is implemented. The team needs to make the [decisions below](#decisions-for-the-team) first.

The exercise uses synthetic people. With real data, the gaps below would break [INV-14](domain/domain-invariants.md): individual locations and assistance needs should be visible only to authorized roles that need them. This list comes from a code review at checkpoint 24 of the refactoring. Except for group reads through Routing, which are already fixed, these gaps were not reproduced with tests.

## What is open today

The services do not check the caller of these operations. When the Gateway sign-in (Keycloak) is on, the Gateway applies its roles, but it is off by default. The services also do not check requests that reach them directly. In Compose, they have no ports on the host and run on an internal network.

| Operation | Personal data | Known callers |
| --- | --- | --- |
| Management `queries/incident` | All cases: name, node, mobility, progress, and position and assistance details when present | Operations dashboard, **resident page**, Dispatch, Routing |
| Management `queries/cases/{id}` | The same for one case | Dispatch |
| Dispatch `queries/assignments` | All assistance requests and assignments: case IDs, pickup nodes, units, route and, when confirmed, the passengers | Operations dashboard, **resident page** |
| Dispatch `queries/transport-window`, `transport-status` | Case IDs, times and exit; the window also gives the pickup node | Routing |
| Dispatch `queries/unit-candidates` | Unit travel options for a request. Check its full response in step 1. | Operations dashboard |
| Routing `queries/destination-route`, `first-leg` with a single `caseIds` value | The node and mobility of that case, and the time of its position | Sheltering (`destination-route`) |
| Routing `queries/draws/{id}` | A drawn route, for anyone who knows its ID. Check what links it to a person in step 1. | Operations dashboard, resident page |

Commands in Management (except Grouping) and Dispatch do not check the caller in the service either. They can change a person's progress, request assistance or change an assignment, and their responses can include the data above. Protecting only the queries would leave these gaps open.

The resident page downloads **every** case and assignment, then picks one in the browser. Hiding the other rows on the page does not protect their data. The Gateway's resident role cannot read these two lists, so this page cannot load its data with that role when sign-in is on.

The Android app runs on its own and does not call these operations, so this plan does not affect it.

## Already protected

- **Sheltering:** allocation, reception and instructions need an operator account, unless `demo` mode is selected explicitly.
- **Routing:** shelter instructions need the service credential, unless `demo` access is selected explicitly. `first-leg` uses a reservation only under the same rule.
- **Grouping:** with Grouping accounts on, reading a group through Routing needs the caller's own access or the verified service credential. Without Grouping accounts, groups stay open.

## Proposed order

Each step should be a separate change with tests. The safe first leg from a map node, the road network and the route distribution must stay available without an account ([INV-15](domain/domain-invariants.md)).

1. **Confirm the gaps.** Reproduce each gap above with a test, and check the full responses of `unit-candidates` and `draws`.
2. **Reduce what the resident page receives.** Add a Management query and a Dispatch query that return only one person's data. They need decision 1. Until then, they can work only in an explicit demo mode. Move the resident page to them.
3. **Add service accounts.** Dispatch and Routing need separate, read-only credentials for Management, and Routing needs one for Dispatch. Keep the current behaviour until every caller sends its credential.
4. **Close the staff reads and commands.** Require a staff role and the right incident for the full lists, and a suitable role for each command. Keep them open without accounts only in an explicit demo mode.
5. **Close single-case reads through Routing.** Use the rule that already applies to groups: the service credential, or the caller's own access. Give the same refusal for an existing and a made-up case.
6. **Add these settings to `compose.protected.yaml`.** Test the whole flow on the images.

Steps 2 to 4 affect both web pages, Dispatch and Routing. Step 5 also affects Sheltering's calls to Routing. Update their tests and contracts in the same steps.

## Decisions for the team

1. **How does a resident prove which case is theirs?** The options are a `caseId` claim in the sign-in token, a one-time code from a coordinator, or no personal access until this exists. A case ID alone is not proof. *Suggested:* no personal access outside demo mode until one of the first two exists.
2. **Who identifies staff?** The options are Keycloak roles checked in each service, or exercise accounts as in Sheltering. The same request cannot carry both kinds of token today. *Suggested:* Keycloak for staff and separate tokens between services, after a design review. Exercise accounts can remain for offline exercises.
3. **Which staff roles can see names, positions and assistance needs?** For example, should a dispatcher see only people with an assistance request? *Suggested:* give each role only what it needs, and write this down as a table before step 4.
4. **Should this be in PR #37?** *Suggested:* no. Use a separate PR, because it changes two web pages and several contracts.
