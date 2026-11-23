#!/usr/bin/env python3
"""Per recording: the DAL calls under review and the MongoDB operations they issue.
Prints leaderboards.getCount/get/getRank and user.checkIfPb with their return values,
and every mongodb Collection.aggregate/updateOne/countDocuments call underneath them.
Usage: tree.py <appmap.json>"""
import json
import sys

m = json.load(open(sys.argv[1]))
events = m["events"]
print(sys.argv[1].rsplit("/", 1)[-1], "test_status:", m["metadata"].get("test_status"), "events:", len(events))

returns = {e["parent_id"]: e for e in events if e["event"] == "return" and "parent_id" in e}
WATCH = {("leaderboards", "getCount"), ("leaderboards", "get"), ("leaderboards", "getRank"),
         ("user", "checkIfPb"), ("connections", "aggregateWithAcceptedConnections")}
MONGO = {"aggregate", "updateOne", "countDocuments", "find", "findOne"}

stack = []
for e in events:
    if e["event"] == "call":
        key = (e.get("defined_class"), e.get("method_id"))
        depth = len(stack)
        if key in WATCH:
            rv = returns.get(e["id"], {}).get("return_value", {}).get("value", "")
            print("  " * depth + f"{key[0]}.{key[1]} -> {str(rv)[:60]}")
        elif e.get("method_id") in MONGO and "mongodb" in (e.get("path") or ""):
            args = e.get("parameters", [])
            a0 = str(args[0]["value"])[:90] if args else ""
            print("  " * depth + f"mongodb.{e['method_id']} {a0}")
        stack.append(e["id"])
    else:
        if stack:
            stack.pop()
