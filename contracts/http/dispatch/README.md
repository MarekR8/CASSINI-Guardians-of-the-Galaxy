# Dispatch · Confirmed transport window

Dispatch owns the vehicle, its passengers and the pickup window. Routing reads the window as evidence for a travelling party. The paths below are under `/api/dispatch` through the Gateway.

| Method and path | Behaviour |
| --- | --- |
| `POST /commands/confirm-transport` | The transport operator confirms one vehicle for the whole party of an assignment, after the unit accepts the task (`Acknowledged`) and before pickup (up to `AtPickup`). Returns the assignment with `transport` and `passengerRequestIds`. |
| `GET /queries/transport-window?transportId` | The confirmed window of an assignment in state `Acknowledged`, `AtPickup` or `PickupConfirmed`. Reads only Dispatch's own state. |
| `GET /queries/transport-status?transportId` | Tells a finished trip from a lost one. `status` is `Confirmed`, `Completed` or `Lost`. For `Lost`, `reason` is `TransportCancelled` or `TransportWindowRemoved` (never confirmed, or removed by a replan, even if the trip was completed later). The other two include the confirmed exit, cases and times. An unknown ID returns `404 TransportNotFound`. |

The `transportId` is the assignment ID. The command takes `commandId`, `assignmentId`, `expectedVersion`, `incidentId`, `caseIds` (including the assignment's own case), `seats`, `stepFree`, `observedAt`, `departsFrom`, `departsBefore`, `arrivesBefore` and `evidenceRef`. A retry with the same content returns the stored receipt. Different content with the same `commandId` returns `409 CommandIdConflict`.

| Code | Status | Meaning |
| --- | --- | --- |
| `InvalidTransport` | 400 | A field is missing or invalid. |
| `AssignmentNotFound`, `TransportWindowNotFound` | 404 | There is no such assignment, or it has no active confirmed window. |
| `VersionConflict` | 409 | Read the current assignment and its version. |
| `TransportNotAcknowledged` | 409 | The unit has not accepted the task yet, or the pickup is already confirmed. |
| `RouteRequiresReview` | 409 | The unit's route was planned for another Situation revision. Replan first. |
| `PassengerRequestUnavailable` | 409 | A passenger has no open assistance request at this pickup node. |
| `PassengersUnverified` | 422 | A passenger is not in the incident, not at the pickup node or already evacuated, or the assignment's own case is missing. |
| `TransportCapacityExceeded` | 422 | There are fewer seats than passengers. |
| `TransportWindowInfeasible` | 422 | `observedAt` plus the approach is later than `departsFrom`, `departsFrom` is not before `departsBefore`, or the exit cannot be reached by `arrivesBefore`. |
| `ManagementUnavailable`, `SituationUnavailable` | 503 | The evidence cannot be checked. Nothing is confirmed. |

Every passenger needs an assistance request. Confirming locks these requests, so no other unit can take a passenger. Confirming again with other passengers frees the ones left out. Cancelling the assignment reopens all its requests. A replan always removes the window. Before pickup it also frees the passengers' requests. After pickup the passengers stay with the assignment.

Routing uses the window only when all of these match the travelling party (see the [Routing contract](../routing/README.md)):
- the incident, the origin and exactly the same cases;
- step-free access, if requested;
- the current Situation revision;
- the exit of the unit's route (otherwise `TransportDestinationMismatch`).

Limits:
- Seats and step-free access are the operator's confirmation with an evidence reference. Dispatch has no vehicle register to check them against.
- One progress report covers the whole party. Partial boarding is not recorded, so do not report a pickup or completion if someone was left behind.
- These endpoints do not check the caller in Dispatch. With sign-in enabled, the Gateway applies its roles.
- A confirmation in the exercise is synthetic.
