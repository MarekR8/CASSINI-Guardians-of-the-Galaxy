# CASSINI Guardians of the Galaxy

A prototype for coordinating civilian evacuation during a flood. The offline demo starts with a hazard alert, plots a pedestrian route with estimated travel times, dispatches assistance, and updates instructions after a bridge closure. The local `sample` stack also includes the Sheltering service, which manages shelter assignments, reservations, and admissions.

- [Pitch and flood demo](docs/pitch/README.md) and [project one-pager](docs/pitch/project-one-pager.md)
- [Business processes](docs/domain/business-processes.md) and [domain invariants](docs/domain/domain-invariants.md)
- [Current source layout and technology stack](src/README.md) and [sample data](data/sample/README.md)
- [Space technologies and tools](docs/tools/README.md)
- [Git workflow](CONTRIBUTING.md) and [agent guide](docs/agents/README.md)

## Run the Valencia demo offline

The demo requires the .NET 10 SDK and Python 3.

```sh
python -m pip install -r experiments/network/requirements.txt
python experiments/network/prepare_valencia.py
python scripts/offline_demo.py
```

Open the [CASSINI dashboard](http://127.0.0.1:5080). Once the files are ready, the OpenStreetMap map, the archived EMSR773 flood extent, and both Sentinel‑1 images are available locally. See the [Valencia setup guide](data/local/valencia.md) for data preparation, the FlyPix browser workflow, Docker setup, and the road graph contract.

See also the [guide to running the demo and transferring container images](docs/offline-demo.md), the [Android app](apps/offline-android/README.md), the [templates for team-supplied data](data/local/README.md), and the [instructions for agents](AGENTS.md).

The dashboard includes a presentation mode that walks through the Valencia scenario, a map legend that identifies each layer’s source, and a metrics panel. To run the same scenario in Docker, use `docker compose -f compose.yaml -f compose.valencia.yaml up -d`. See the [presentation walkthrough, Keycloak sign-in, and test instructions](docs/offline-demo.md).

The `sample` scenario (Kłodzko) is used for local tests and CI. Run the tests with `python scripts/offline_demo.py --test`.

The earlier [full architecture plan](docs/mvp-implementation-guide.md) describes the next deployment stage, including authentication, relational databases, and event delivery.

## Resident app

Run `python scripts/offline_demo.py --scenario sample` or, once the container images are ready, `docker compose up -d --wait`. Then open the [resident app](http://127.0.0.1:5080/resident/). The coordinator dashboard is available at the base URL.

Create a test alert in the dashboard to display it in the resident app. Residents can check the status of their assistance request, see their pickup point when available, and report that they have left the evacuation zone.

Automatic pickup point assignment requires integration with a service that selects pickup points.

The demo Gateway listens on localhost. A public deployment requires HTTPS, resident authentication, and an interface that restricts each resident’s access to their own case.
