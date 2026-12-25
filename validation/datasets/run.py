"""python validation/datasets/run.py <tier> <fetch|inspect|normalize> [--dest validation/data]

`fetch` downloads; run it only after the user has approved the file/size in sources.
`normalize` writes <dest>/<tier>/normalized.jsonl and sign_evidence.json.
"""
import importlib
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def main(argv):
    tier, action = argv[0], argv[1]
    dest = argv[argv.index("--dest") + 1] if "--dest" in argv else "validation/data"
    mod = importlib.import_module(f"datasets.{tier}")
    if action == "fetch":
        print(json.dumps(mod.SOURCES, indent=1))
        mod.fetch(dest)
    elif action == "inspect":
        print(json.dumps(mod.inspect(dest), indent=1, default=str))
    elif action == "normalize":
        n, ev = mod.build(dest)
        print(f"{tier}: {n} records; sign evidence: {json.dumps(ev)}")
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
