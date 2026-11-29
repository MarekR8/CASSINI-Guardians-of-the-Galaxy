"""The optional protected Compose overlay: it refuses an incomplete configuration and enforces accounts on built images.

Needs Docker and the images from `docker compose build`. Accounts and tokens are synthetic and generated for each run."""

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parent))
from sheltering_publication_integration import CASE, SUBJECT, book, instruction, reconcile
from sheltering_rehearsal import Stack
from sheltering_reservations_integration import INCIDENT, LEG, Client
from offline_demo import ARTIFACTS, ROOT

FILES = ["compose.yaml", "compose.protected.yaml"]
REQUIRED = ["CASSINI_OPERATORS_FILE", "CASSINI_PUBLICATION_TOKEN", "CASSINI_PUBLICATION_TOKEN_SHA256",
            "CASSINI_ASSIGNMENT_READ_TOKEN"]


def generate(directory, expected=0):
    result = subprocess.run([sys.executable, "scripts/protected_config.py", str(directory)], cwd=ROOT,
                            capture_output=True, text=True)
    assert (result.returncode == 0) == (expected == 0), result.stdout + result.stderr
    return result.stdout + result.stderr


def read_env(directory):
    lines = (directory / "protected.env").read_text(encoding="utf-8").splitlines()
    return {name: value.strip("'") for name, value in
            (line.split("=", 1) for line in lines if line and not line.startswith("#"))}


def config(docker, files, values, *options):
    command = [docker, "compose", *options, *sum((["-f", name] for name in files), []), "config"]
    return subprocess.run(command, cwd=ROOT, env={**os.environ, **values}, capture_output=True, text=True,
                          encoding="utf-8")


def configuration(docker, directory):
    output = generate(directory)
    values = read_env(directory)
    tokens = json.loads((directory / "operator-tokens.json").read_text(encoding="utf-8"))
    secrets = [*tokens.values(), values["CASSINI_PUBLICATION_TOKEN"]]
    assert sorted(values) == sorted(REQUIRED), sorted(values)
    assert not any(secret in output for secret in secrets), "the generator prints no secrets"
    accounts = (directory / "operators.json").read_text(encoding="utf-8")
    assert not any(secret in accounts for secret in secrets), "the mounted accounts hold only hashes"

    before = {path.name: path.read_bytes() for path in directory.iterdir()}
    generate(directory, expected=1)
    assert {path.name: path.read_bytes() for path in directory.iterdir()} == before, "nothing is overwritten"
    generate(ROOT / "docs" / "protected-test", expected=1)
    assert not (ROOT / "docs" / "protected-test").exists(), "no secrets are written to a tracked folder"

    complete = config(docker, FILES, values)
    assert complete.returncode == 0, complete.stderr
    documented = config(docker, FILES, {}, "--env-file", str(directory / "protected.env"))
    assert documented.returncode == 0 and documented.stdout == complete.stdout, documented.stderr
    for name in REQUIRED:
        refused = config(docker, FILES, {**values, name: ""})
        assert refused.returncode != 0 and name in refused.stderr, (name, refused.stderr)

    # The default offline stack needs none of these values and does not use them.
    default = config(docker, ["compose.yaml"], {name: "" for name in REQUIRED})
    assert default.returncode == 0, default.stderr
    for setting in ("OperatorsFile", "PublicationToken", "Sheltering__ReadToken"):
        assert setting not in default.stdout and setting in complete.stdout, setting
    assert "Routing__InstructionAccess: demo" in default.stdout
    assert "Routing__InstructionAccess: demo" not in complete.stdout, "the overlay turns the demo access off"
    return values, tokens


def missing_accounts_file(docker, directory, values, port):
    """Sheltering must never run open without its accounts file.

    `create_host_path: false` should stop this earlier, but Docker Desktop for Windows creates a folder anyway.
    Sheltering then cannot read its accounts and exits, so `up --wait` fails in both cases."""
    missing = directory / "missing.json"
    stack = Stack(docker, "cassini-protected-missing", FILES, port)
    stack.env.update(values, CASSINI_OPERATORS_FILE=missing.as_posix())
    try:
        result = stack.compose("up", "-d", "--no-build", "--pull", "never", "--wait", check=False)
        running = stack.compose("ps", "--status", "running", "--services").stdout.split()
        assert result.returncode != 0 and "sheltering" not in running, (running, result.stderr)
    finally:
        stack.compose("down", "-v", check=False)


def enforcement(base, values, tokens):
    anonymous = Client(base)
    coordinator = Client(base, token=tokens["coordinator-42"])
    service = Client(base, token=values["CASSINI_PUBLICATION_TOKEN"])
    opened = {"commandId": "protected-open", "incidentId": INCIDENT, "caseId": CASE, "legId": LEG,
              "needs": {"places": 1, "accessiblePlaces": 0}, "groupPlanRef": None}
    ref = {"incidentId": INCIDENT, "caseId": CASE, "legId": LEG}
    subject = {"kind": "shelter-assignment", "id": SUBJECT}

    anonymous.command("open-shelter-assignment", opened, 401, "AuthenticationRequired")
    Client(base, token=tokens["op-shelter-a"]).command("open-shelter-assignment", opened, 403, "RoleNotPermitted")
    coordinator.command("open-shelter-assignment", opened)
    held = book(coordinator, "protected-book", "shelter-a")
    for name, args in (("shelter-assignment", ref), ("shelter-assignments", {"incidentId": INCIDENT}),
                       ("shelter-instruction", ref), ("shelter-reception", {"incidentId": INCIDENT})):
        anonymous.query("sheltering/queries/" + name, args, 401, "AuthenticationRequired")
    reconcile(anonymous, "protected-publish", held["version"], 401, "AuthenticationRequired")

    # Publication needs Sheltering's service token and Routing's reader account to work between the containers.
    current = reconcile(coordinator, "protected-publish", held["version"])
    assert current["state"] == "Current" and instruction(coordinator) == current, current
    for caller in (anonymous, coordinator):
        for name in ("route-instruction", "route-restrictions", "route-transport"):
            caller.query("routing/queries/" + name, subject, 401, "ServiceAuthenticationRequired")
        caller.query("routing/queries/route-outbox", {"after": 0}, 401, "ServiceAuthenticationRequired")
        caller.call("routing/commands/withdraw-route", {
            "commandId": "protected-direct", "subject": subject, "expectedVersion": 1, "routeVersion": 1,
            "reasonCode": "CoordinatorReview"}, 401, "ServiceAuthenticationRequired")
    assert service.query("routing/queries/route-instruction", subject)["current"]["routeVersion"] == 1


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=5990)
    args = parser.parse_args()
    docker = shutil.which("docker")
    assert docker, "Docker is required"
    ARTIFACTS.mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="compose-protected-", dir=ARTIFACTS) as folder:
        directory = Path(folder) / "config with spaces"
        values, tokens = configuration(docker, directory)
        missing_accounts_file(docker, directory, values, args.port)
        stack = Stack(docker, "cassini-protected", FILES, args.port)
        stack.env.update(values)
        with stack:
            enforcement(stack.url, values, tokens)
    print("Protected Compose passed: incomplete settings and a missing accounts file were refused, the default stack was "
          "unchanged, and accounts and service tokens were enforced on the images.")


if __name__ == "__main__":
    main()
