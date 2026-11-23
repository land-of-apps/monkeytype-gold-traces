#!/usr/bin/env python3
"""One line per HTTP request in a recording: the client address sent in cf-connecting-ip,
the key the rate limiter stored it under (return value of rate-limit.getKey), whether the
429 handler ran, and the response status. Usage: tree.py <appmap.json>"""
import json
import sys

m = json.load(open(sys.argv[1]))
events = m["events"]
print(sys.argv[1].rsplit("/", 1)[-1], "test_status:", m["metadata"].get("test_status"), "events:", len(events))

returns = {e["parent_id"]: e for e in events if e["event"] == "return" and "parent_id" in e}

requests = []
for e in events:
    if e["event"] != "call":
        continue
    if "http_server_request" in e:
        r = e["http_server_request"]
        headers = {k.lower(): v for k, v in r.get("headers", {}).items()}
        status = returns.get(e["id"], {}).get("http_server_response", {}).get("status_code")
        requests.append({
            "line": f"{r['request_method']} {r['path_info']}",
            "ip": headers.get("cf-connecting-ip", "?"),
            "status": status,
            "key": None,
            "limited": False,
        })
    elif requests and e.get("defined_class") == "rate-limit":
        if e.get("method_id") == "getKey":
            requests[-1]["key"] = returns.get(e["id"], {}).get("return_value", {}).get("value")
        elif e.get("method_id") == "customHandler":
            requests[-1]["limited"] = True

for i, q in enumerate(requests, 1):
    flag = "  429 handler" if q["limited"] else ""
    print(f"{i:3d} {q['line']}  ip={q['ip']}  key={q['key']}  -> {q['status']}{flag}")
