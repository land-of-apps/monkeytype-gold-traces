#!/usr/bin/env python3
"""Print the call tree of one appmap-node recording and the value new-quotes.approve returned.

usage: tree.py <file.appmap.json>
"""
import json
import re
import sys

m = json.load(open(sys.argv[1]))
calls = {e["id"]: e for e in m["events"] if e["event"] == "call"}
returns = {e["parent_id"]: e for e in m["events"] if e["event"] == "return"}
print(f"{sys.argv[1]}  test_status={m['metadata'].get('test_status')}  events={len(m['events'])}")

depth = 0
for e in m["events"]:
    if e["event"] == "call":
        name = f"{e.get('defined_class', '?')}.{e.get('method_id', '?')}"
        args = ", ".join(
            f"{p.get('name', '')}={str(p.get('value'))[:32]!s}" for p in e.get("parameters", [])
        )
        print("  " * depth + f"{name}({args})  {e.get('path', '')}:{e.get('lineno', '')}")
        depth += 1
    else:
        depth -= 1

for pid, e in returns.items():
    if calls[pid].get("method_id") == "approve":
        v = e.get("return_value", {}).get("value", "")
        text = re.search(r"text: '([^']*)'", v)
        length = re.search(r"length: (\d+)", v)
        print()
        print("approve returned:")
        print(f"  text length (measured) = {len(text.group(1)) if text else '?'}")
        print(f"  length (field)         = {length.group(1) if length else '?'}")
        print("  " + v.replace("\n", "\n  "))
