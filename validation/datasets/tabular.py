"""Read csv / tsv / xlsx / .gz into a list of dict rows, and fail loudly on missing columns."""
import csv
import gzip
import io


def read_table(path, member=None):
    if path.endswith(".xlsx"):
        try:
            import openpyxl
        except ImportError as exc:
            raise SystemExit("xlsx source: pip install openpyxl") from exc
        ws = openpyxl.load_workbook(path, read_only=True).worksheets[0]
        it = ws.iter_rows(values_only=True)
        head = [str(h) for h in next(it)]
        return [dict(zip(head, r)) for r in it]
    opener = gzip.open if path.endswith(".gz") else open
    with opener(path, "rt", newline="") as fh:
        text = fh.read()
    dialect = csv.excel_tab if text[:2000].count("\t") > text[:2000].count(",") else csv.excel
    return list(csv.DictReader(io.StringIO(text), dialect=dialect))


def require(rows, cols, tier):
    have = set(rows[0]) if rows else set()
    missing = [c for c in cols if c not in have]
    if missing:
        raise SystemExit(
            f"{tier}: expected columns {missing} not in source (has {sorted(have)[:25]}). "
            f"Column mapping in validation/datasets/{tier}.py was written before the file was "
            f"inspected; run `inspect` and fix the mapping, do not guess.")
