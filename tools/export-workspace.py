"""Export a consistent research workspace snapshot for recovery with older builds."""
import argparse
import json
import os
from pathlib import Path
import sqlite3


def snapshot(database):
    with sqlite3.connect(database.resolve().as_uri() + "?mode=ro", uri=True) as connection:
        connection.execute("BEGIN")
        version, generation = connection.execute(
            "SELECT version,generation FROM workspace_meta WHERE id=1"
        ).fetchone()
        if version != 1 or generation < 1:
            raise ValueError("Unknown workspace format")
        rows = dict(connection.execute("SELECT key,body FROM workspace_records"))
    state = json.loads(rows.pop("@manifest"))
    for field, keys in state.items():
        if isinstance(keys, list):
            if not all(key.startswith(field + "/") for key in keys):
                raise ValueError("Invalid workspace index")
            state[field] = [json.loads(rows.pop(key)) for key in keys]
    if rows:
        raise ValueError("Unreferenced records")
    return state


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--database", type=Path, default=Path("data/workspace.json.sqlite"))
    args = parser.parse_args()
    state = snapshot(args.database)
    with open(args.destination, "x", encoding="utf-8", opener=lambda path, flags: os.open(path, flags, 0o600)) as output:
        json.dump(state, output, ensure_ascii=False)
    print("Workspace exported. Protect this file as private research data.")
