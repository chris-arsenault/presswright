"""Read-only studio discovery. Pass a publication UUID to generate a new proof."""
import json
import os
import sys
import urllib.request

client = urllib.request.build_opener(urllib.request.ProxyHandler({}))

def call(name, **args):
    msg = dict(id=1, jsonrpc="2.0", method="tools/call", params=dict(name=name, arguments=args))
    req = urllib.request.Request("http://127.0.0.1:3610/mcp", json.dumps(msg).encode(),
                                 {"Content-Type":"application/json"})
    response = json.load(client.open(req))["result"]
    if response.get("isError"):
        raise RuntimeError(response["content"][0]["text"])
    return json.loads(response["content"][0]["text"])

print(len(call("studio")["publications"]), "publications")
if len(sys.argv) > 1:
    pub = sys.argv[1]
    docs = call("list_documents", publication=pub)
    print(len(docs), "works")
    print(call("render_spread", publication=pub, id=docs[0]["id"])["url"])
