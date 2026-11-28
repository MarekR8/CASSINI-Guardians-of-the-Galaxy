"""A transport window confirmed in Dispatch is the evidence Routing uses for an assisted party (INV-08, INV-09).

One vehicle carries a required-care pair. Confirming locks both requests, cancelling or replanning frees the passenger,
and Routing accepts the window only for the same people, exit and current Situation revision. All data is synthetic."""

import argparse
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sheltering_reservations_integration import AT, CLEAR_BY, INCIDENT, Client
from offline_demo import ARTIFACTS, build, start_services
import sample_sheltering_flow

PARTY = ["case-15", "case-16"]
GROUP = "transport-pair"


def view(client):
    data = client.call("dispatch/queries/assignments")
    return ({item["caseId"]: item for item in data["requests"]},
            {item["assignmentId"]: item for item in data["assignments"]})


def window(client, transport_id, expected=200, code=None):
    return client.query("dispatch/queries/transport-window", {"transportId": transport_id}, expected, code)


def transport_status(client, transport_id):
    view = client.query("dispatch/queries/transport-status", {"transportId": transport_id})
    return view["status"], view["reason"]


def progress(client, assignment, step):
    return client.call("dispatch/commands/progress", {
        "commandId": f"{assignment['assignmentId']}-{step}", "assignmentId": assignment["assignmentId"], "step": step,
        "expectedVersion": assignment["version"]})


def assign(client, unit, start_node=None):
    request = view(client)[0]["case-15"]
    return client.call("dispatch/commands/assign", {
        "commandId": f"assign-{unit}-{request['version']}", "requestId": request["requestId"], "unitId": unit,
        "expectedVersion": request["version"], "confirmedStartNode": start_node})


def confirmation(assignment, command_id, **changes):
    return {"commandId": command_id, "assignmentId": assignment["assignmentId"], "expectedVersion": assignment["version"],
            "incidentId": INCIDENT, "caseIds": PARTY, "seats": 4, "stepFree": False, "observedAt": "2026-11-27T19:20:00Z",
            "departsFrom": "2026-11-27T19:24:00Z", "departsBefore": "2026-11-27T19:30:00Z",
            "arrivesBefore": "2026-11-27T19:40:00Z", "evidenceRef": "synthetic-transport-operator", **changes}


def confirm(client, body, expected=200, code=None):
    return client.call("dispatch/commands/confirm-transport", body, expected, code)


def travel(transport_id, **changes):
    return {"incidentId": INCIDENT, "legId": "leg-exit", "caseIds": ",".join(PARTY), "mode": "driving", "at": AT,
            "clearBy": CLEAR_BY, "groupId": GROUP, "groupRevision": 1, "transportId": transport_id, **changes}


def route(client, kind, destination, transport_id, expected=200, code=None, **changes):
    return client.query("routing/queries/destination-route", {
        **travel(transport_id, **changes), "destinationKind": kind, "destinationId": destination}, expected, code)


def booking(client):
    client.call("management/commands/register-evacuation-group", {
        "commandId": "register-pair", "incidentId": INCIDENT, "groupId": GROUP, "caseIds": PARTY,
        "relationships": [{"kind": "required-care", "caseId": "case-15", "relatedCaseId": "case-16",
                           "evidenceRef": "synthetic-care-report"}], "evidenceRef": "synthetic-care-report"})
    assigned = assign(client, "unit-3")
    confirm(client, confirmation(assigned, "too-early"), 409, "TransportNotAcknowledged")
    acknowledged = progress(client, assigned, "acknowledge")
    window(client, acknowledged["assignmentId"], 404, "TransportWindowNotFound")
    assert transport_status(client, acknowledged["assignmentId"]) == ("Lost", "TransportWindowRemoved")
    client.query("dispatch/queries/transport-status", {"transportId": "assignment-99"}, 404, "TransportNotFound")

    for name, changes, status, code in (
            ("no-evidence", {"evidenceRef": ""}, 400, "InvalidTransport"),
            ("stale", {"expectedVersion": assigned["version"]}, 409, "VersionConflict"),
            ("seats", {"seats": 1}, 422, "TransportCapacityExceeded"),
            ("too-soon", {"departsFrom": "2026-11-27T19:23:59Z"}, 422, "TransportWindowInfeasible"),
            ("too-late", {"arrivesBefore": "2026-11-27T19:27:59Z"}, 422, "TransportWindowInfeasible"),
            ("incident", {"incidentId": "incident-99"}, 422, "PassengersUnverified"),
            ("elsewhere", {"caseIds": ["case-14", "case-15"]}, 422, "PassengersUnverified"),
            ("other-case", {"caseIds": ["case-16"]}, 422, "PassengersUnverified")):
        confirm(client, confirmation(acknowledged, "refused-" + name, **changes), status, code)
    requests, assignments = view(client)
    assert requests["case-16"]["state"] == "Open" and assignments["assignment-1"]["transport"] is None

    body = confirmation(acknowledged, "confirm-first")
    first = confirm(client, body)
    assert confirm(client, body) == first, "a retry returns the receipt"
    confirm(client, {**body, "seats": 5}, 409, "CommandIdConflict")
    passenger = view(client)[0]["case-16"]
    assert passenger["state"] == "Assigned", passenger
    client.call("dispatch/commands/assign", {"commandId": "steal-passenger", "requestId": passenger["requestId"],
                "unitId": "unit-4", "expectedVersion": passenger["version"]}, 409, "RequestUnavailable")

    # Cancelling frees both people. Then the same party gets a new, confirmed vehicle.
    progress(client, first, "cancel")
    assert {case["state"] for name, case in view(client)[0].items() if name in PARTY} == {"Open"}
    window(client, first["assignmentId"], 404, "TransportWindowNotFound")
    assert transport_status(client, first["assignmentId"]) == ("Lost", "TransportCancelled")
    second = progress(client, assign(client, "unit-4", "exit-east"), "acknowledge")
    return confirm(client, confirmation(second, "confirm-second"))


def routing_evidence(client, confirmed):
    transport_id = confirmed["assignmentId"]
    current = window(client, transport_id)
    assert (current["caseIds"], current["exit"], current["origin"], current["situationRevision"]) == (
        PARTY, "exit-east", "pickup", 0), current
    assert transport_status(client, transport_id) == ("Confirmed", None)

    east = route(client, "exit", "exit-east", transport_id)
    assert east["status"] == "Eligible" and east["evidence"]["transportId"] == transport_id, east
    assert east["departsAt"] >= "2026-11-27T19:24:00"
    assert route(client, "exit", "exit-north", transport_id)["reason"] == "TransportDestinationMismatch"
    assert route(client, "exit", "exit-east", "assignment-99")["reason"] == "TransportWindowUnavailable"
    assert route(client, "exit", "exit-east", transport_id, stepFree="true")["reason"] == "TransportWindowUnavailable"
    route(client, "exit", "exit-east", transport_id, 422, "RequiredCareSplit", caseIds="case-15")
    first_leg = client.query("routing/queries/first-leg", travel(transport_id))
    assert (first_leg["status"], first_leg["transportId"], first_leg["fixtureMode"]) == (
        "ShelterPending", transport_id, None), first_leg
    assert first_leg["route"]["destination"]["id"] != "exit-north", first_leg

    # Progress on the same confirmed window does not change the evidence a booking refers to.
    arrived = progress(client, confirmed, "arrive")
    again = route(client, "exit", "exit-east", transport_id, expectedEvidenceId=east["evidence"]["evidenceId"])
    assert again["status"] == "Eligible", again
    return arrived


def closure_and_replan(client, arrived):
    transport_id = arrived["assignmentId"]
    at = {"at": "2026-11-27T19:30:00Z"}  # the closure moves the exercise clock
    client.call("situation/commands/closure", {"commandId": "close-bridge", "segmentId": "bridge-2", "closed": True,
                                               "expectedRevision": 0})
    stale = route(client, "exit", "exit-north", transport_id, **at)
    assert (stale["status"], stale["reason"]) == ("Ineligible", "TransportWindowUnavailable"), stale
    confirm(client, confirmation(arrived, "confirm-without-replan"), 409, "RouteRequiresReview")

    replanned = client.call("dispatch/commands/replan", {
        "commandId": "replan-north", "assignmentId": transport_id, "expectedVersion": arrived["version"],
        "confirmedStartNode": "pickup"})
    assert replanned["route"]["exit"] == "exit-north" and replanned["transport"] is None, replanned
    assert view(client)[0]["case-16"]["state"] == "Open", "the seat is no longer confirmed"
    window(client, transport_id, 404, "TransportWindowNotFound")
    assert route(client, "exit", "exit-north", transport_id, **at)["reason"] == "TransportWindowUnavailable"

    confirmed = confirm(client, confirmation(replanned, "confirm-north", observedAt="2026-11-27T19:30:00Z",
                        departsFrom="2026-11-27T19:30:00Z", departsBefore="2026-11-27T19:40:00Z",
                        arrivesBefore="2026-11-27T19:50:00Z"))
    north = route(client, "exit", "exit-north", transport_id, **at)
    assert north["status"] == "Eligible" and "bridge-2" not in north["segments"], north
    return confirmed, north


def after_restart(client, confirmed, north):
    transport_id = confirmed["assignmentId"]
    assert route(client, "exit", "exit-north", transport_id, at="2026-11-27T19:30:00Z") == north
    completed = progress(client, progress(client, confirmed, "pickup"), "complete")
    assert completed["state"] == "Completed", completed
    requests = view(client)[0]
    assert {requests[case_id]["state"] for case_id in PARTY} == {"Completed"}, requests
    window(client, transport_id, 404, "TransportWindowNotFound")
    assert transport_status(client, transport_id) == ("Completed", None)


def dispatch_unavailable(client):
    """Missing evidence is an error for a named route. The first leg escalates instead of guessing."""
    route(client, "exit", "exit-north", "assignment-2", 503, "TransportEvidenceUnavailable", at="2026-11-27T19:30:00Z")
    leg = client.query("routing/queries/first-leg", travel("assignment-2", at="2026-11-27T19:30:00Z"))
    assert leg["status"] == "EscalationRequired" and leg["route"] is None, leg
    assert leg["reasons"][0]["code"] == "TransportEvidenceUnavailable", leg


def published_route_unverified(client):
    """Without Dispatch a published route with transport is unknown. A route without transport is not affected."""
    ref = {"incidentId": INCIDENT, "legId": "leg-shelter"}
    for case_id in PARTY:
        view = client.query("sheltering/queries/shelter-instruction", {**ref, "caseId": case_id})
        assert (view["state"], view["reason"]) == ("PublicationUnknown", "RoutingUnavailable"), view
        assert view["instruction"]["current"] is not None, view
    other = client.query("sheltering/queries/shelter-instruction", {**ref, "caseId": "case-14"})
    assert other["state"] != "PublicationUnknown", other


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=6080)
    parser.add_argument("--no-build", action="store_true")
    args = parser.parse_args()
    if not args.no_build:
        build()
    ARTIFACTS.mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="dispatch-transport-", dir=ARTIFACTS) as directory:
        options = {"sheltering": True, "auto_replan": False}
        with start_services(args.port, Path(directory), **options) as base:
            client = Client(base)
            arrived = routing_evidence(client, booking(client))
            confirmed, north = closure_and_replan(client, arrived)
        with start_services(args.port, Path(directory), **options) as base:
            after_restart(Client(base), confirmed, north)
        os.environ["Dispatch__BaseUrl"] = "http://127.0.0.1:1"
        try:
            with start_services(args.port, Path(directory), **options) as base:
                dispatch_unavailable(Client(base))
        finally:
            del os.environ["Dispatch__BaseUrl"]
    with TemporaryDirectory(prefix="dispatch-published-", dir=ARTIFACTS) as directory:
        with start_services(args.port, Path(directory), **options) as base:
            sample_sheltering_flow.exercise(base)
        os.environ["Dispatch__BaseUrl"] = "http://127.0.0.1:1"
        try:
            with start_services(args.port, Path(directory), **options) as base:
                published_route_unverified(Client(base))
        finally:
            del os.environ["Dispatch__BaseUrl"]
    print("Dispatch transport passed: one confirmed vehicle for a required-care pair, locked and freed requests, capacity "
          "and timing limits, exit and revision checks in Routing, replanning, restart, completion and an unavailable owner.")


if __name__ == "__main__":
    main()
