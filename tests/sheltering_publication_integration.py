"""SH-T06 Stage A: publish a committed shelter booking through Routing as a separate step (SH-A06, SH-A07).

A booking stays pending publication until Routing commits an instruction for exactly that hold. A failed publication
leaves it pending, a replacement is published with a newer route version, a closure withdraws the guidance, and
retries or stale commands never add a route version or restore withdrawn guidance."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import secrets
import sys
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sheltering_reservations_integration import (AT, CLEAR_BY, EXPIRES, INCIDENT, LEG, Client, reserve,
                                                target, setup_group, use_fixtures)
from offline_demo import ARTIFACTS, build, start_services
from sheltering_stage_b import account_operations

CASE = "case-31"
SUBJECT = f"{INCIDENT}/{CASE}/{LEG}"
# Random per run and set explicitly, so the test can also call Routing as the authorized service.
SERVICE_TOKEN = secrets.token_urlsafe(24)


def instruction(client):
    return client.query("sheltering/queries/shelter-instruction", {"incidentId": INCIDENT, "caseId": CASE, "legId": LEG})


def reconcile(client, command_id, version, expected=200, code=None):
    return client.command("reconcile-shelter-instruction", {
        "commandId": command_id, "correlationId": "corr-sh-t06", "incidentId": INCIDENT, "caseId": CASE, "legId": LEG,
        "expectedAssignmentVersion": version}, expected, code)


def route_outbox(client):
    return client.query("routing/queries/route-outbox", {"after": 0})["entries"]


def route_events(client):
    return [(entry["event"]["type"], entry["event"]["subjectVersion"], entry["event"]["payload"]["routeVersion"])
            for entry in route_outbox(client)]


def best(client, shelter_id):
    option = client.candidates([CASE], mode="walking", node="walk-start")["candidates"][0]
    assert option["shelterId"] == shelter_id, option
    return option


def book(client, command_id, shelter_id):
    option = best(client, shelter_id)
    _, result = reserve(client, command_id, shelter_id, option["shelterVersion"],
                        [target(client.assignment(CASE), option["route"])])
    return result["assignments"][0]


def invalidate(client, command_id):
    return client.command("invalidate-shelter-assignment", {
        "commandId": command_id, "correlationId": "corr-sh-t06", "incidentId": INCIDENT, "caseId": CASE, "legId": LEG,
        "expectedVersion": client.assignment(CASE)["version"], "reason": "ShelterClosed",
        "evidenceRef": "synthetic-closure-report"})["assignment"]


def withdraw_route(client, expected_version, route_version, expected, code):
    client.call("routing/commands/withdraw-route", {
        "commandId": f"direct-withdraw-{expected_version}-{route_version}", "correlationId": "corr-sh-t06",
        "subject": {"kind": "shelter-assignment", "id": SUBJECT}, "expectedVersion": expected_version,
        "routeVersion": route_version, "reasonCode": "CoordinatorReview"}, expected, code)


def publication(client):
    client.command("open-shelter-assignment", {
        "commandId": "open-case-31", "incidentId": INCIDENT, "caseId": CASE, "legId": LEG,
        "needs": {"places": 1, "accessiblePlaces": 0}, "groupPlanRef": None})
    held = book(client, "book-a", "shelter-a")
    pending = instruction(client)
    assert pending["state"] == "PendingPublication" and pending["instruction"]["aggregateVersion"] == 0, pending

    hold = held["reservation"]
    assignment_ref = {"incidentId": INCIDENT, "caseId": CASE, "legId": LEG, "shelterId": hold["shelterId"],
                      "reservationId": hold["reservationId"], "assignmentVersion": held["version"]}
    publish = {"subject": {"kind": "shelter-assignment", "id": SUBJECT}, "expectedVersion": 0,
               "route": hold["route"]}
    for suffix, changes in (("unverified", {"reservationId": "unverified"}),
                            ("stale", {"assignmentVersion": held["version"] - 1})):
        client.call("routing/commands/publish-route", {**publish, "commandId": f"publish-{suffix}",
                    "assignment": {**assignment_ref, **changes}}, 409, "ReservationChanged")
    changed, _ = client.route(hold["shelterId"], {**hold["route"]["query"], "clearBy": "2026-11-27T19:57:00Z"})
    client.call("routing/commands/publish-route", {**publish, "commandId": "publish-different-route",
                "assignment": assignment_ref, "route": changed}, 422, "ReservationDoesNotCoverRoute")
    assert route_events(client) == []

    # SH-A07: publication fails after booking. The shelter closes before Routing approves the instruction.
    client.configure("shelter-a", "close-a", status="closed")
    reconcile(client, "publish-a", held["version"], 422, "RouteIneligible")
    assert instruction(client)["state"] == "PendingPublication" and client.assignment(CASE) == held
    assert route_events(client) == [], "a failed publication commits nothing in Routing"
    invalidate(client, "invalidate-a")
    assert instruction(client)["state"] == "NoInstruction", "nothing was issued, so nothing is withdrawn"
    reconcile(client, "publish-a", held["version"], 409, "AssignmentVersionConflict")

    # SH-A06 replacement: published once, even when the command is retried after an unknown outcome.
    replacement = book(client, "book-b", "shelter-b")
    first = reconcile(client, "publish-b", replacement["version"])
    route = first["instruction"]["current"]
    assert first["state"] == "Current" and route["routeVersion"] == 1, first
    assert route["assignment"]["reservationId"] == replacement["reservation"]["reservationId"], route
    assert reconcile(client, "publish-b", replacement["version"]) == first
    assert instruction(client) == first
    assert route_events(client) == [("RoutePublished.v1", 1, 1)]
    withdraw_route(client, 0, 1, 409, "VersionConflict")
    withdraw_route(client, 1, 2, 409, "StaleRouteVersion")

    # A transfer to the reopened shelter-a supersedes route 1 with route 2: two events at one instruction version.
    client.configure("shelter-a", "reopen-a", status="open")
    option = best(client, "shelter-a")
    moved = client.command("reassign-shelter-places", {
        "commandId": "move-a", "correlationId": "corr-sh-t06", "fromShelterId": "shelter-b",
        "expectedFromShelterVersion": client.version("shelter-b"), "shelterId": "shelter-a",
        "expectedShelterVersion": option["shelterVersion"], "reason": "CoordinatorTransfer", "groupPlanRef": None,
        "holdsExpireAt": EXPIRES, "approvalRef": "synthetic-coordinator",
        "assignments": [target(client.assignment(CASE), option["route"])]})["assignments"][0]
    assert instruction(client)["state"] == "PendingPublication", "the old route is no longer the current hold"
    second = reconcile(client, "publish-move", moved["version"])
    assert second["state"] == "Current" and second["instruction"]["current"]["routeVersion"] == 2, second
    assert second["instruction"]["lastWithdrawal"]["reasonCode"] == "Superseded", second
    assert route_events(client)[1:] == [("RouteWithdrawn.v1", 2, 1), ("RoutePublished.v1", 2, 2)]
    reconcile(client, "publish-b", replacement["version"], 409, "AssignmentVersionConflict")
    assert instruction(client) == second, "an old command cannot restore route 1"

    # SH-A06 without a replacement: the closure withdraws the guidance; the retry keeps one withdrawal.
    client.configure("shelter-a", "close-a-again", status="closed")
    closed = invalidate(client, "invalidate-move")
    assert instruction(client)["state"] == "WithdrawalPending"
    withdrawn = reconcile(client, "withdraw-a", closed["version"])
    assert (withdrawn["state"], withdrawn["reason"], withdrawn["instruction"]["current"]) == ("Withdrawn", "ShelterClosed", None)
    assert reconcile(client, "withdraw-a", closed["version"]) == withdrawn
    events = route_events(client)
    assert events[3:] == [("RouteWithdrawn.v1", 3, 2)], events
    return {"version": closed["version"], "withdrawn": withdrawn, "events": events}


def after_restart(client, saved):
    assert instruction(client) == saved["withdrawn"]
    assert reconcile(client, "withdraw-a", saved["version"]) == saved["withdrawn"]
    assert route_events(client) == saved["events"]


def coordinator_scope(base, tokens, saved):
    """With operator accounts, only a coordinator of every referenced incident changes assignments or instructions."""
    anonymous = Client(base)
    coordinator = Client(base, token=tokens["coordinator-42"])

    def facts():
        assignments = coordinator.query("sheltering/queries/shelter-assignments", {"incidentId": INCIDENT})
        outbox = coordinator.query("sheltering/queries/allocation-outbox", {"after": 0})["entries"]
        return assignments, len(outbox), route_events(Client(base, token=SERVICE_TOKEN))

    def commands(incident):
        ref = {"incidentId": incident, "caseId": CASE, "legId": LEG}
        return {
            "open-shelter-assignment": {**ref, "caseId": "case-32", "needs": {"places": 1, "accessiblePlaces": 0}},
            "reserve-shelter-places": {"assignments": [ref]},
            "reassign-shelter-places": {"assignments": [ref]},
            "invalidate-shelter-assignment": ref,
            "release-shelter-reservation": ref,
            "reconcile-shelter-instruction": ref,
        }

    before = facts()
    for name, body in commands(INCIDENT).items():
        body = {**body, "commandId": "denied-" + name}
        anonymous.command(name, body, 401, "AuthenticationRequired")
        Client(base, token="not-a-token").command(name, body, 401, "AuthenticationRequired")
        Client(base, token=tokens["op-shelter-a"]).command(name, body, 403, "RoleNotPermitted")
    for name, body in commands("incident-99").items():
        coordinator.command(name, {**body, "commandId": "other-" + name}, 403, "IncidentNotAssigned")
    # One foreign person or a foreign plan puts the whole batch out of scope.
    own, foreign = ({"incidentId": incident, "caseId": CASE, "legId": LEG} for incident in (INCIDENT, "incident-99"))
    plan = {"incidentId": "incident-99", "groupId": "group-x", "planRevision": 1}
    for name in ("reserve-shelter-places", "reassign-shelter-places"):
        coordinator.command(name, {"commandId": "mixed-" + name, "assignments": [own, foreign]}, 403, "IncidentNotAssigned")
        coordinator.command(name, {"commandId": "plan-" + name, "assignments": [own], "groupPlanRef": plan},
                            403, "IncidentNotAssigned")
    # A stored receipt is not a way around the role check.
    reconcile(anonymous, "withdraw-a", saved["version"], 401, "AuthenticationRequired")
    assert facts() == before, "a refused command changes nothing"

    assert reconcile(coordinator, "withdraw-a", saved["version"]) == saved["withdrawn"]
    opened = coordinator.command("open-shelter-assignment", {
        **commands(INCIDENT)["open-shelter-assignment"], "commandId": "open-by-coordinator"})
    assert opened["assignment"]["status"] == "Pending", opened


def read_scope(base, tokens):
    """With operator accounts, each role reads only what it needs. case-31 is reserved at shelter-a, case-32 nowhere."""
    ref = {"incidentId": INCIDENT, "caseId": CASE, "legId": LEG}
    one, listed, guidance = "shelter-assignment", "shelter-assignments", "shelter-instruction"
    reads = {
        one: ref, listed: {"incidentId": INCIDENT}, guidance: ref, "allocation-evidence": ref,
        "allocation-outbox": {"after": 0},
        "shelter-candidates": {"incidentId": INCIDENT, "legId": LEG, "caseIds": "case-32", "mode": "walking",
                               "node": "walk-start", "at": AT, "clearBy": CLEAR_BY},
    }
    allowed = {"coordinator-42": set(reads), "op-shelter-a": {one, listed, guidance}, "routing-reader": {one}}

    def read(client, name, args, expected=200, code=None):
        return client.query("sheltering/queries/" + name, args, expected, code)

    for name, args in reads.items():
        for client in (Client(base), Client(base, token="not-a-token")):
            read(client, name, args, 401, "AuthenticationRequired")
        for account, names in allowed.items():
            read(Client(base, token=tokens[account]), name, args,
                 *((200,) if name in names else (403, "RoleNotPermitted")))
        if "incidentId" in args:
            read(Client(base, token=tokens["coordinator-99"]), name, args, 403, "IncidentNotAssigned")
    # The incident is never implied, and another incident's coordinator gets no personal events from the outbox.
    read(Client(base, token=tokens["coordinator-42"]), listed, {}, 403, "IncidentNotAssigned")
    foreign = read(Client(base, token=tokens["coordinator-99"]), "allocation-outbox", {"after": 0})["entries"]
    assert all(entry["event"]["type"] != "ShelterAssignmentChanged.v1" for entry in foreign), foreign
    own = read(Client(base, token=tokens["coordinator-42"]), "allocation-outbox", {"after": 0})["entries"]
    assert any(entry["event"]["type"] == "ShelterAssignmentChanged.v1" for entry in own), own

    # A shelter operator sees only the people reserved at an assigned shelter.
    at_a, at_b = (Client(base, token=tokens[name]) for name in ("op-shelter-a", "op-shelter-b"))
    assert [item["caseId"] for item in read(at_a, listed, {"incidentId": INCIDENT})["assignments"]] == [CASE]
    assert read(at_b, listed, {"incidentId": INCIDENT})["assignments"] == []
    for name in (one, guidance):
        read(at_a, name, {**ref, "caseId": "case-32"}, 403, "ShelterNotAssigned")
        read(at_b, name, ref, 403, "ShelterNotAssigned")
    # Routing's account has no access to reception.
    reader = Client(base, token=tokens["routing-reader"])
    assert read(reader, "shelter-reception", {"incidentId": INCIDENT})["shelters"] == []
    read(reader, "shelter-reception", {"shelterId": "shelter-a"}, 403, "ShelterNotAssigned")


def book_first_leg(coordinator):
    leg = {"incidentId": INCIDENT, "caseId": "case-14", "legId": "leg-exit"}
    coordinator.command("open-shelter-assignment", {**leg, "commandId": "open-first-leg",
                                                    "needs": {"places": 1, "accessiblePlaces": 0}})
    travel = {"incidentId": INCIDENT, "legId": "leg-exit", "caseIds": "case-14", "mode": "walking", "at": AT,
              "clearBy": CLEAR_BY}
    option = coordinator.query("sheltering/queries/shelter-candidates", travel)["candidates"][0]
    _, booked = reserve(coordinator, "book-first-leg", option["shelterId"], option["shelterVersion"],
                        [{**leg, "expectedVersion": 1, "route": option["route"]}])
    return travel, booked["assignments"][0]["reservation"]


def first_leg(client, travel, reservation_id):
    return client.query("routing/queries/first-leg", {**travel, "reservationId": reservation_id})


def safe_first_leg_only(callers, travel, hold):
    """The safe first leg stays available, and the reservation is neither used nor confirmed."""
    for caller in callers:
        refused = first_leg(caller, travel, hold["reservationId"])
        assert (refused["status"], refused["reservationId"]) == ("ShelterPending", None), refused
        assert refused["route"]["status"] == "Eligible" and refused["route"]["destination"]["kind"] != "shelter", refused
        assert refused["reasons"][0]["code"] == "ReservationAccessDenied", refused
        assert hold["shelterId"] not in json.dumps(refused), refused
        assert refused == first_leg(caller, travel, "guessed-reservation"), "the answer confirms no reservation"


def first_leg_scope(base, tokens):
    """A reservation is used only for the authorized service. Everyone else still gets the safe first leg."""
    coordinator = Client(base, token=tokens["coordinator-42"])
    travel, hold = book_first_leg(coordinator)
    direct = first_leg(Client(base, token=SERVICE_TOKEN), travel, hold["reservationId"])
    assert (direct["status"], direct["reservationId"]) == ("DirectShelter", hold["reservationId"]), direct
    safe_first_leg_only((Client(base), Client(base, token="not-a-token"), coordinator), travel, hold)


def service_scope(base, tokens):
    """With a service credential, only Sheltering reads, publishes and withdraws a Routing instruction."""
    coordinator = Client(base, token=tokens["coordinator-42"])
    service = Client(base, token=SERVICE_TOKEN)
    coordinator.configure("shelter-a", "reopen-a-protected", status="open")
    held = book(coordinator, "book-a-protected", "shelter-a")
    read_scope(base, tokens)
    hold = held["reservation"]
    before = instruction(coordinator)["instruction"]
    events = route_events(service)
    subject = {"kind": "shelter-assignment", "id": SUBJECT}
    # Each command is valid apart from the caller, so only the credential check can refuse it.
    publish = {"commandId": "direct-publish", "subject": subject, "expectedVersion": before["aggregateVersion"],
               "assignment": {"incidentId": INCIDENT, "caseId": CASE, "legId": LEG, "shelterId": hold["shelterId"],
                              "reservationId": hold["reservationId"], "assignmentVersion": held["version"]},
               "route": hold["route"]}
    callers = [Client(base), Client(base, token="not-a-token"), coordinator]
    for caller in callers:
        caller.query("routing/queries/route-instruction", subject, 401, "ServiceAuthenticationRequired")
        caller.query("routing/queries/route-outbox", {"after": 0}, 401, "ServiceAuthenticationRequired")
        caller.call("routing/commands/publish-route", publish, 401, "ServiceAuthenticationRequired")
    assert service.query("routing/queries/route-instruction", subject)["aggregateVersion"] == before["aggregateVersion"]
    assert instruction(coordinator)["instruction"] == before and route_events(service) == events

    # The authorized coordinator still publishes: Sheltering adds its own credential on the owner-to-owner call.
    current = reconcile(coordinator, "publish-protected", held["version"])
    assert current["state"] == "Current", current
    withdraw = {"commandId": "direct-withdraw", "subject": subject, "reasonCode": "CoordinatorReview",
                "expectedVersion": current["instruction"]["aggregateVersion"],
                "routeVersion": current["instruction"]["current"]["routeVersion"]}
    for caller in callers:
        caller.call("routing/commands/withdraw-route", withdraw, 401, "ServiceAuthenticationRequired")
    assert instruction(coordinator) == current
    coordinator.configure("shelter-a", "close-a-protected", status="closed")
    return invalidate(coordinator, "invalidate-protected")["version"]


def wrong_service_credential(base, tokens, version):
    """A credential Routing refuses is a service fault, not the coordinator's, and the route state reads as unknown."""
    coordinator = Client(base, token=tokens["coordinator-42"])
    reconcile(coordinator, "withdraw-protected", version, 503, "RoutingAccessDenied")
    unknown = instruction(coordinator)
    assert (unknown["state"], unknown["reason"], unknown["instruction"]) == (
        "PublicationUnknown", "RoutingAccessDenied", None), unknown


def party_instruction(client, case_id):
    return client.query("sheltering/queries/shelter-instruction", {"incidentId": INCIDENT, "caseId": case_id, "legId": LEG})


def party_publish(client, held, case_id, command_id, expected=200, code=None):
    return client.command("reconcile-shelter-instruction", {
        "commandId": command_id, "incidentId": INCIDENT, "caseId": case_id, "legId": LEG,
        "expectedAssignmentVersion": held[case_id]["version"]}, expected, code)


def group_plan_published(client):
    """Books a required-care pair and publishes one route. Ordinary movement does not put that route in doubt."""
    plan = setup_group(client)
    party = ["case-15", "case-16"]
    for case_id in party:
        client.command("open-shelter-assignment", {
            "commandId": "open-" + case_id, "incidentId": INCIDENT, "caseId": case_id, "legId": LEG,
            "needs": {"places": 1, "accessiblePlaces": 1}, "groupPlanRef": plan})
    client.configure("shelter-b", "b-for-party", resources={"places": 4, "accessiblePlaces": 2, "intakePerHour": 3})
    option = client.candidates(party, mode="driving", groupId="group-household", groupRevision=3,
                               transportId="transport-demo-north")["candidates"][0]
    _, booked = reserve(client, "book-party", option["shelterId"], option["shelterVersion"],
                        [target(client.assignment(case_id), option["route"]) for case_id in party], plan)
    held = {item["caseId"]: item for item in booked["assignments"]}
    assert party_publish(client, held, "case-15", "publish-approved")["state"] == "Current"
    case = client.call("management/queries/cases/case-15")
    client.call("management/commands/progress", {
        "commandId": "case-15-position", "caseId": "case-15", "expectedVersion": case["version"], "step": "position",
        "node": "pickup", "observedAt": AT})
    path = f"management/queries/approved-travel-plans/{plan['groupId']}?incidentId={INCIDENT}"
    moved = client.call(path)
    assert (moved["status"], moved["reviewReason"]) == ("ReviewRequired", "CaseVersionChanged"), moved
    assert party_instruction(client, "case-15")["state"] == "Current"
    return plan, held


def group_plan_unavailable(client, held):
    """Grouping refuses Sheltering, so the plan cannot be checked and the route is not shown as current."""
    events = route_outbox(client)
    for view in (party_instruction(client, "case-15"), party_publish(client, held, "case-15", "publish-approved")):
        assert (view["state"], view["reason"]) == ("PublicationUnknown", "GroupingUnavailable"), view
    assert route_outbox(client) == events


def group_plan_review(client, plan, held):
    """A plan under review blocks publication and marks the published route. The coordinator withdraws that route."""
    events = route_outbox(client)
    flagged = client.call("management/commands/flag-travel-plan-for-review", {
        "commandId": "flag-plan", "incidentId": INCIDENT, "groupId": plan["groupId"],
        "planRevision": plan["planRevision"], "reason": "CaregiverUnavailable", "evidenceRef": "synthetic-care-report"})
    assert flagged["status"] == "ReviewRequired", flagged
    group = client.call(f"management/queries/evacuation-groups/{plan['groupId']}?incidentId={INCIDENT}")
    assert group["groupRevision"] == 3, "the review alone does not change the group revision that Routing checks"
    party_publish(client, held, "case-16", "publish-under-review", 422, "GroupPlanReviewRequired")
    assert client.assignment("case-16") == held["case-16"]
    for _ in range(2):
        review = party_instruction(client, "case-15")
        assert (review["state"], review["reason"]) == ("ReviewRequired", "GroupPlanReviewRequired"), review
        assert review["instruction"]["current"]["routeVersion"] == 1, review
    assert route_outbox(client) == events, "reading the state changes nothing"

    withdrawn = party_publish(client, held, "case-15", "withdraw-under-review")
    assert (withdrawn["state"], withdrawn["instruction"]["current"]) == ("PendingPublication", None), withdrawn
    assert withdrawn["instruction"]["lastWithdrawal"]["reasonCode"] == "GroupPlanReviewRequired", withdrawn
    assert party_publish(client, held, "case-15", "withdraw-under-review") == withdrawn, "a retry returns the same result"
    assert [entry["event"]["type"] for entry in route_outbox(client)[len(events):]] == ["RouteWithdrawn.v1"]
    assert client.assignment("case-15") == held["case-15"], "withdrawing the route keeps the hold"
    party_publish(client, held, "case-15", "publish-again", 422, "GroupPlanReviewRequired")


def closure(client, segment, closed, revision):
    client.call("situation/commands/closure", {"commandId": f"closure-{revision}", "segmentId": segment,
                                               "closed": closed, "expectedRevision": revision})


def road_closures(client):
    """A published route is checked against new closures on its own segments (INV-01)."""
    client.command("open-shelter-assignment", {
        "commandId": "open-case-31", "incidentId": INCIDENT, "caseId": CASE, "legId": LEG,
        "needs": {"places": 1, "accessiblePlaces": 0}, "groupPlanRef": None})
    held = book(client, "book-road", "shelter-a")
    current = reconcile(client, "publish-road", held["version"])
    assert current["state"] == "Current", current
    published = client.query("routing/queries/route-instruction", {"kind": "shelter-assignment", "id": SUBJECT})
    assert published["current"].get("segments") == ["walk-to-pickup", "east-link", "bridge-2"], published
    events = route_events(client)

    closure(client, "north-link", True, 0)
    assert instruction(client) == current, "a closure elsewhere does not affect this route"
    closure(client, "bridge-2", True, 1)
    for _ in range(2):
        review = instruction(client)
        assert (review["state"], review["reason"]) == ("ReviewRequired", "RouteSegmentClosed"), review
    restrictions = client.query("routing/queries/route-restrictions", {"kind": "shelter-assignment", "id": SUBJECT})
    assert (restrictions["status"], restrictions["segments"], restrictions["situationRevision"]) == (
        "Conflict", ["bridge-2"], 2), restrictions
    closure(client, "bridge-2", False, 2)
    changed = instruction(client)
    assert (changed["state"], changed["reason"]) == ("ReviewRequired", "RouteSegmentChanged"), changed
    closure(client, "bridge-2", True, 3)
    assert route_events(client) == events and client.assignment(CASE) == held, "reading the state changes nothing"
    return held


def situation_unavailable(client):
    unknown = instruction(client)
    assert (unknown["state"], unknown["reason"]) == ("PublicationUnknown", "RoutingUnavailable"), unknown
    assert unknown["instruction"]["current"] is not None, unknown


def forget_segments(path):
    """Turns the stored instruction into one that was published before segments were stored."""
    text = path.read_text(encoding="utf-8")
    state = json.loads(text)
    removed = 0

    def strip(value):
        nonlocal removed
        if isinstance(value, dict):
            if "routeVersion" in value and "segments" in value:
                del value["segments"]
                removed += 1
            for item in value.values():
                strip(item)
        elif isinstance(value, list):
            for item in value:
                strip(item)

    strip(state)
    assert removed, "the published route stores its segments"
    path.write_text(json.dumps(state), encoding="utf-8")


def withdraw_closed_route(client, held):
    withdrawn = reconcile(client, "withdraw-road", held["version"])
    assert (withdrawn["state"], withdrawn["instruction"]["current"]) == ("PendingPublication", None), withdrawn
    assert withdrawn["instruction"]["lastWithdrawal"]["reasonCode"] == "RouteSegmentClosed", withdrawn
    assert reconcile(client, "withdraw-road", held["version"]) == withdrawn
    assert client.assignment(CASE) == held, "withdrawing the route keeps the hold"
    reconcile(client, "publish-closed-road", held["version"], 422, "RouteIneligible")
    assert [event[0] for event in route_events(client)] == ["RoutePublished.v1", "RouteWithdrawn.v1"]


def explicit_demo(port):
    """Without operator accounts, account operations are open only when `demo` is selected explicitly."""
    for mode in ("readonly", None):
        with TemporaryDirectory(prefix="sheltering-mode-", dir=ARTIFACTS) as directory:
            state = Path(directory)
            overrides = {"SiteCatalog__AccessMode": mode}
            with start_services(port, state, sheltering=True, overrides=overrides) as base:
                for token in (None, "not-a-token"):
                    account_operations(base, token, 403, "OperatorAccountsNotConfigured")
                client = Client(base)
                shelters = client.shelters()
                assert len(shelters) == 2, "public availability stays open"
                client.command("configure-shelter", {
                    **{key: shelters["shelter-a"][key] for key in (
                        "shelterId", "name", "place", "stepFree", "status", "operatingWindow", "evidence", "resources")},
                    "commandId": "readonly-catalog", "expectedVersion": shelters["shelter-a"]["version"]},
                    403, "CatalogReadOnly")
            # With accounts the same mode works for an authorized coordinator.
            with start_services(port, state, sheltering=True, shelter_operators=True, overrides=overrides) as base:
                tokens = json.loads((state / "operator-tokens.json").read_text(encoding="utf-8"))
                account_operations(base, None, 401, "AuthenticationRequired")
                coordinator = Client(base, token=tokens["coordinator-42"])
                listed = coordinator.query("sheltering/queries/shelter-assignments", {"incidentId": INCIDENT})
                assert listed["assignments"] == [], "nothing was written by the refused commands"
                coordinator.command("open-shelter-assignment", {
                    "commandId": "open-with-account", "incidentId": INCIDENT, "caseId": CASE, "legId": LEG,
                    "needs": {"places": 1, "accessiblePlaces": 0}, "groupPlanRef": None})


def instruction_operations(client, status, code):
    """Every Routing operation behind the service credential gives the same refusal."""
    subject = {"kind": "shelter-assignment", "id": SUBJECT}
    for name in ("route-instruction", "route-restrictions", "route-transport"):
        client.query("routing/queries/" + name, subject, status, code)
    client.query("routing/queries/route-outbox", {"after": 0}, status, code)
    for name in ("publish-route", "withdraw-route"):
        client.call("routing/commands/" + name, {"commandId": "no-access-" + name, "subject": subject}, status, code)


def explicit_routing_demo(port):
    """Without a token hash, Routing's instruction operations are open only when `demo` is selected explicitly."""
    unset = {"Routing__PublicationToken": None, "Routing__PublicationTokenSha256": None}
    with TemporaryDirectory(prefix="routing-mode-", dir=ARTIFACTS) as directory:
        state = Path(directory)

        def services(**changes):
            return start_services(port, state, sheltering=True, overrides={**unset, **changes})

        with services() as base:
            client = Client(base)
            client.command("open-shelter-assignment", {
                "commandId": "open-case-31", "incidentId": INCIDENT, "caseId": CASE, "legId": LEG,
                "needs": {"places": 1, "accessiblePlaces": 0}, "groupPlanRef": None})
            travel, hold = book_first_leg(client)
            client.configure("shelter-a", "more-places", resources={"places": 8, "accessiblePlaces": 2, "intakePerHour": 6})
            held = book(client, "book-mode", "shelter-a")
            current = reconcile(client, "publish-mode", held["version"])
            assert current["state"] == "Current", current
            events = route_outbox(client)

        for missing in (None, ""):
            with services(Routing__InstructionAccess=missing) as base:
                client = Client(base)
                for caller in (client, Client(base, token="not-a-token")):
                    instruction_operations(caller, 403, "PublicationAccessNotConfigured")
                safe_first_leg_only([client], travel, hold)
                direct = client.query("routing/queries/destination-route", {
                    **travel, "destinationKind": "exit", "destinationId": "exit-north"})
                assert direct["status"] == "Eligible", "route checks without instructions stay open"
                # The coordinator sees a service configuration problem, and the route is not shown as current.
                unknown = instruction(client)
                assert (unknown["state"], unknown["reason"]) == ("PublicationUnknown", "RoutingAccessDenied"), unknown
                reconcile(client, "publish-without-access", held["version"], 503, "RoutingAccessDenied")

        # A token hash always wins over the demo setting.
        token_hash = hashlib.sha256(SERVICE_TOKEN.encode()).hexdigest()
        with services(Routing__InstructionAccess="demo", Routing__PublicationToken=SERVICE_TOKEN,
                      Routing__PublicationTokenSha256=token_hash) as base:
            instruction_operations(Client(base), 401, "ServiceAuthenticationRequired")
            assert instruction(Client(base)) == current, "the service token still works"
        try:
            with services(Routing__InstructionAccess="Demo "):
                raise AssertionError("Routing must reject an unknown access setting")
        except RuntimeError as error:
            assert "Routing:InstructionAccess" in str(error), error

        with services() as base:
            assert instruction(Client(base)) == current and route_outbox(Client(base)) == events


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=5880)
    parser.add_argument("--no-build", action="store_true")
    args = parser.parse_args()
    if not args.no_build:
        build()
    use_fixtures()
    with TemporaryDirectory(prefix="sheltering-publication-", dir=ARTIFACTS) as directory:
        with start_services(args.port, Path(directory), sheltering=True) as base:
            saved = publication(Client(base))
        with start_services(args.port, Path(directory), sheltering=True) as base:
            after_restart(Client(base), saved)
        os.environ["Routing__PublicationToken"] = SERVICE_TOKEN
        os.environ["Routing__PublicationTokenSha256"] = hashlib.sha256(SERVICE_TOKEN.encode()).hexdigest()
        with start_services(args.port, Path(directory), sheltering=True, shelter_operators=True) as base:
            tokens = json.loads((Path(directory) / "operator-tokens.json").read_text(encoding="utf-8"))
            coordinator_scope(base, tokens, saved)
            version = service_scope(base, tokens)
        os.environ["Routing__PublicationToken"] = "synthetic-wrong-token"
        try:
            with start_services(args.port, Path(directory), sheltering=True, shelter_operators=True) as base:
                wrong_service_credential(base, tokens, version)
        finally:
            os.environ["Routing__PublicationToken"] = SERVICE_TOKEN
        # The same command succeeds once the credential is right again.
        with start_services(args.port, Path(directory), sheltering=True, shelter_operators=True) as base:
            coordinator = Client(base, token=tokens["coordinator-42"])
            assert instruction(coordinator)["state"] == "WithdrawalPending", "the refused call withdrew nothing"
            assert reconcile(coordinator, "withdraw-protected", version)["state"] == "Withdrawn"
            coordinator.configure("shelter-a", "reopen-a-reader", status="open")
            held = book(coordinator, "book-a-reader", "shelter-a")
            first_leg_scope(base, tokens)
        # Without a valid reader account Routing cannot verify the hold, so it publishes nothing.
        os.environ["Sheltering__ReadToken"] = "synthetic-wrong-token"
        try:
            with start_services(args.port, Path(directory), sheltering=True, shelter_operators=True) as base:
                coordinator = Client(base, token=tokens["coordinator-42"])
                service = Client(base, token=SERVICE_TOKEN)
                events = route_events(service)
                reconcile(coordinator, "publish-reader", held["version"], 503, "RoutingUnavailable")
                assert instruction(coordinator)["state"] == "PendingPublication" and route_events(service) == events
        finally:
            del os.environ["Sheltering__ReadToken"]
    with TemporaryDirectory(prefix="sheltering-plan-review-", dir=ARTIFACTS) as directory:
        with start_services(args.port, Path(directory), sheltering=True) as base:
            plan, held = group_plan_published(Client(base, token=SERVICE_TOKEN))
        # Grouping requires an account here and Sheltering has no Grouping:ReadToken.
        operators = Path(directory) / "grouping-operators.json"
        operators.write_text(json.dumps({"operators": [{
            "operatorId": "synthetic-reader", "role": "reader", "incidentId": INCIDENT,
            "tokenSha256": hashlib.sha256(secrets.token_bytes(24)).hexdigest()}]}), encoding="utf-8")
        os.environ["Grouping__OperatorsFile"] = str(operators.resolve())
        try:
            with start_services(args.port, Path(directory), sheltering=True) as base:
                group_plan_unavailable(Client(base, token=SERVICE_TOKEN), held)
        finally:
            del os.environ["Grouping__OperatorsFile"]
        with start_services(args.port, Path(directory), sheltering=True) as base:
            group_plan_review(Client(base, token=SERVICE_TOKEN), plan, held)
    with TemporaryDirectory(prefix="sheltering-closures-", dir=ARTIFACTS) as directory:
        state = Path(directory)
        with start_services(args.port, state, sheltering=True) as base:
            held = road_closures(Client(base, token=SERVICE_TOKEN))
        with start_services(args.port, state, sheltering=True,
                            overrides={"Situation__BaseUrl": "http://127.0.0.1:1"}) as base:
            situation_unavailable(Client(base, token=SERVICE_TOKEN))
        stored = state / "routing-instructions.json"
        original = stored.read_bytes()
        forget_segments(stored)
        with start_services(args.port, state, sheltering=True) as base:
            legacy = instruction(Client(base, token=SERVICE_TOKEN))
            assert (legacy["state"], legacy["reason"]) == ("ReviewRequired", "RouteSegmentsUnknown"), legacy
        stored.write_bytes(original)
        with start_services(args.port, state, sheltering=True) as base:
            withdraw_closed_route(Client(base, token=SERVICE_TOKEN), held)
    explicit_demo(args.port)
    explicit_routing_demo(args.port)
    print("SH-T06 publication passed: a booking stayed pending until Routing published it, a failed publication left "
          "it pending, retries kept one route version, a transfer superseded route 1 with route 2, a closure withdrew "
          "the guidance, stale commands were rejected and the state survived a restart. With operator accounts only the "
          "incident's coordinator changed assignments and instructions, Routing accepted only Sheltering's "
          "service credential, each account read only its own scope and a plan "
          "under review blocked publication and put the published route up for withdrawal. "
          "Closures on a published route did the same, and closures elsewhere did not. "
          "Without accounts or a token hash, operations were open only in the explicit demo modes.")


if __name__ == "__main__":
    main()
