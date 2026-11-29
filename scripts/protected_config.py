"""Generate synthetic exercise accounts and service tokens for compose.protected.yaml, outside Git.

    python scripts/protected_config.py ../cassini-protected

Writes three files to a new folder:
- operators.json: accounts with token hashes only; mounted into Sheltering;
- operator-tokens.json: the account tokens to hand out;
- protected.env: the values for `docker compose --env-file`.
The last two contain secrets. The script prints no secrets and does not use an existing folder."""

import argparse
import hashlib
import json
from pathlib import Path
import secrets
import sys

from offline_demo import ARTIFACTS, ROOT, exercise_operators


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("directory", type=Path, help="New folder outside the repository (or in artifacts/)")
    directory = parser.parse_args().directory.resolve()
    if directory.is_relative_to(ROOT) and not directory.is_relative_to(ARTIFACTS):
        sys.exit("Choose a folder outside the repository or in artifacts/, so secrets are not committed.")
    if any(character in str(directory) for character in "'\n\r"):
        sys.exit("Choose a path without apostrophes or line breaks.")
    if directory.exists():
        sys.exit(f"{directory} already exists. Choose a new folder; nothing was changed.")

    directory.mkdir(parents=True, mode=0o700)
    operators = exercise_operators(directory)
    tokens_file = directory / "operator-tokens.json"
    tokens = json.loads(tokens_file.read_text(encoding="utf-8"))
    publication = secrets.token_urlsafe(32)
    env_file = directory / "protected.env"
    env_file.touch(mode=0o600)
    env_file.write_text("\n".join([
        "# Secrets for compose.protected.yaml. Do not commit or share this file.",
        f"CASSINI_OPERATORS_FILE='{operators.as_posix()}'",
        f"CASSINI_PUBLICATION_TOKEN='{publication}'",
        f"CASSINI_PUBLICATION_TOKEN_SHA256='{hashlib.sha256(publication.encode()).hexdigest()}'",
        f"CASSINI_ASSIGNMENT_READ_TOKEN='{tokens['routing-reader']}'",
        "",
    ]), encoding="utf-8")
    tokens_file.chmod(0o600)
    operators.chmod(0o644)  # the container user reads the mounted file, which holds only hashes
    print(f"Synthetic exercise settings written to {directory}. Keep operator-tokens.json and protected.env private.")


if __name__ == "__main__":
    main()
