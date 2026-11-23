#!/usr/bin/env python3
"""Print the application call tree of one recording (HTTP request, then every call in
backend/src) and the queue jobs it enqueued. Usage: tree.py <appmap.json>"""
import json
import sys

# the configuration deep-merge on the first request is hundreds of tiny calls; not the path under review
NOISE = {"misc.isPlainObject", "misc.identity", "configuration.merge"}

m = json.load(open(sys.argv[1]))
print(sys.argv[1].rsplit("/", 1)[-1], "test_status:", m["metadata"].get("test_status"), "events:", len(m["events"]))
depth = {}
for e in m["events"]:
    if e["event"] != "call":
        continue
    d = depth.get(e.get("parent_id"), -1) + 1
    depth[e["id"]] = d
    if "http_server_request" in e:
        r = e["http_server_request"]
        print("  " * d + f"{r['request_method']} {r['path_info']}")
    elif "sql_query" in e:
        print("  " * d + "SQL " + e["sql_query"]["sql"][:80])
    else:
        path = e.get("path", "")
        if not path.startswith("src/") and "mongodb" not in path:
            continue
        cls = e.get("defined_class") or path
        name = f"{cls}.{e.get('method_id')}"
        if name in NOISE:
            continue
        print("  " * d + name)
for e in m["events"]:
    if e["event"] == "call" and e.get("method_id") == "add" and e.get("defined_class") == "MonkeyQueue":
        args = [p.get("value") for p in e.get("parameters", [])]
        print("enqueued:", args)
