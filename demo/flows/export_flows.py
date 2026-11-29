"""Exports evacuation flows from the task 03 model for the animation (demo/public/captures/flows.json).

Runs experiments/routing/model.py as a library with its defaults (Valencia graph, GHSL population estimate,
synthetic shelters and forecast) and records, without changing the model:
- peak flow per road (people per hour) and volume/capacity ratio, i.e. the congestion the model works with,
- the dominant walking direction on each road,
- "streams": long paths chained along the main flows, timed with the model's congested walking times,
  so particles slow down where roads are full,
- road nodes in and outside the flood zone, as points.
Only data inside the wide capture frame (manifest.wide.geo) is written. All results are model estimates.

Usage (repo root or demo/): python demo/flows/export_flows.py   (run `npm run capture` first; ~1-2 min)
"""
import argparse
import json
import random
import sys
from pathlib import Path
from types import SimpleNamespace

import numpy as np

HERE = Path(__file__).resolve().parent
DEMO = HERE.parent
sys.path.insert(0, str(DEMO.parent / "experiments" / "routing"))
import model as M  # noqa: E402


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--manifest", type=Path, default=DEMO / "public/captures/manifest.json")
    parser.add_argument("--output", type=Path, default=DEMO / "public/captures/flows.json")
    parser.add_argument("--roads", type=int, default=5000, help="Most loaded roads to draw")
    parser.add_argument("--streams", type=int, default=420, help="Particle paths")
    parser.add_argument("--nodes", type=int, default=5000, help="Node points per zone")
    args = parser.parse_args()

    geo = json.loads(args.manifest.read_text(encoding="utf-8"))["wide"]["geo"]
    model = M.build(SimpleNamespace(graph=M.DEFAULT_GRAPH, inputs=M.deadline_rules.INPUTS, params=M.deadline_rules.PARAMS,
                                    shelters=None, forecast=M.hazard_forecast.MOCK, close=[], theta=None,
                                    compliance=None, hazard_weight=None))
    graph = model.graph
    road_from = np.array([graph.index[road["from"]] for road in graph.roads])
    directed = np.zeros(len(graph.roads))      # + along from→to, - against
    peak_rate = np.zeros(len(graph.roads))     # highest people/h the model priced on each road

    def signed(network, tails, heads, amounts):
        roads = network.road[network.arc_of(tails, heads)]
        np.add.at(directed, roads, amounts * np.where(road_from[roads] == tails, 1.0, -1.0))

    road_factor = model.road_factor
    def recording_factor(rate):
        np.maximum(peak_rate, rate, out=peak_rate)
        return road_factor(rate)
    model.road_factor = recording_factor

    load = model.load
    def recording_load(groups, choices, trees):
        result = load(groups, choices, trees)
        for name, network in model.networks.items():
            distance, successor, _ = trees[name]
            for row in range(len(model.shelters)):
                demand = np.zeros(len(graph.nodes))
                for (node, profile, count, _), (share, *_rest) in zip(groups, choices):
                    if profile == name and share is not None:
                        demand[node] += count * share[row]
                if demand.any():
                    flow = M.accumulate(distance[row], successor[row], demand)
                    carrying = np.flatnonzero((flow > 0) & (successor[row] >= 0))
                    signed(network, carrying, successor[row][carrying], flow[carrying])
        return result
    model.load = recording_load

    print("Running the evacuation model (default inputs)…", flush=True)
    result = model.run()

    bpr = model.settings["bpr"]
    capacity = model.capacity_per_hour * model.settings["capacityFactor"]
    ratio = peak_rate / capacity
    seconds = model.road_seconds * (1 + M.congestion(ratio, bpr["alpha"], bpr["beta"]))

    def inside(lon, lat, margin=0.002):
        return geo["west"] - margin <= lon <= geo["east"] + margin and geo["south"] - margin <= lat <= geo["north"] + margin

    def oriented(i):
        line = graph.roads[i]["geometry"]
        return line if directed[i] >= 0 else line[::-1]

    in_view = [i for i, road in enumerate(graph.roads)
               if peak_rate[i] > 0 and any(inside(lon, lat) for lon, lat in road["geometry"])]
    top = sorted(in_view, key=lambda i: -peak_rate[i])[:args.roads]
    rnd = lambda pts: [[round(lon, 5), round(lat, 5)] for lon, lat in pts]
    roads = [{"g": rnd(oriented(i)), "r": round(float(ratio[i]), 3), "f": round(float(peak_rate[i]))} for i in top]

    # Streams: seed on a loaded road, then follow the flow forwards and backwards, choosing the next road
    # in proportion to its flow. Each vertex carries the cumulative congested walking time.
    head = lambda i: graph.index[graph.roads[i]["to"]] if directed[i] >= 0 else road_from[i]
    tail = lambda i: road_from[i] if directed[i] >= 0 else graph.index[graph.roads[i]["to"]]
    outgoing, incoming = {}, {}
    for i in in_view:
        outgoing.setdefault(tail(i), []).append(i)
        incoming.setdefault(head(i), []).append(i)
    rng = random.Random(7)
    pick = lambda options: rng.choices(options, weights=[peak_rate[i] for i in options])[0]
    weights = [peak_rate[i] for i in in_view]
    streams = []
    for _ in range(args.streams):
        seed = rng.choices(in_view, weights=weights)[0]
        chain, seen = [seed], {seed}
        while len(chain) < 80 and (options := [i for i in outgoing.get(head(chain[-1]), []) if i not in seen]):
            chain.append(pick(options)); seen.add(chain[-1])
        while len(chain) < 120 and (options := [i for i in incoming.get(tail(chain[0]), []) if i not in seen]):
            chain.insert(0, pick(options)); seen.add(chain[0])
        points, times, clock = [], [], 0.0
        for i in chain:
            line = oriented(i)
            step = float(seconds[i]) / max(1, len(line) - 1)
            for k, point in enumerate(line):
                if points and k == 0:
                    continue
                if points:
                    clock += step
                points.append(point)
                times.append(round(clock, 1))
        if len(points) > 3 and clock > 0:
            streams.append({"g": rnd(points), "t": times, "w": round(float(peak_rate[seed]))})

    nodes = {"hazard": [], "safe": []}
    for node in graph.nodes:
        if node["zone"] in nodes and inside(node["longitude"], node["latitude"], 0):
            nodes[node["zone"]].append([round(node["longitude"], 5), round(node["latitude"], 5)])
    for zone, points in nodes.items():
        rng.shuffle(points)
        nodes[zone] = points[:args.nodes]

    loaded = ratio[in_view]
    summary = {
        "model": "logit-sue (task 03 reference model, default inputs)",
        "roadsCarrying": len(in_view),
        "roadsNearCapacity": int((loaded >= 0.8).sum()),
        "roadsOverCapacity": int((loaded >= 1).sum()),
        "peakRatio": round(float(loaded.max()), 2) if len(loaded) else 0,
        "people": result.get("people"),
        "clearanceMinutes": result.get("clearanceMinutes"),
        "waves": len(result.get("waves", [])),
        "shelters": [{"id": s.get("id"), "name": s.get("name"), "capacity": s.get("capacity"),
                      "expectedLoad": s.get("expectedLoad")} for s in result.get("shelters", [])],
    }
    args.output.write_text(json.dumps({"summary": summary, "roads": roads, "streams": streams, "nodes": nodes},
                                      separators=(",", ":")), encoding="utf-8")
    print(json.dumps(summary, indent=1, ensure_ascii=False))
    print(f"wrote {args.output} · roads {len(roads)} · streams {len(streams)} · nodes "
          f"{len(nodes['hazard'])}+{len(nodes['safe'])}")


if __name__ == "__main__":
    main()
