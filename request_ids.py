"""The one definition of a valid PDB id and chain id.

main.py's request model and pipeline.py's guard both read these, so a request the API accepts cannot fail inside the pipeline as
a 502. The Java app and the pages check the same id in their own languages (ProteinSources.PDB_ID, benchmarks.js, protein-lab-viz.js)
and must keep the same shape; tools/check-page-parity.py is where drift is caught. The name avoids validation/, the research folder.
"""
import re

# A PDB id is a digit 1-9 then three letters or digits. A leading 0 is not issued.
PDB_ID_PATTERN = r"^[1-9][A-Za-z0-9]{3}$"
# Legacy PDB-format files carry a one-character chain id; two covers the files that spill into the next column.
CHAIN_ID_PATTERN = r"^[A-Za-z0-9]{1,2}$"

_PDB_ID = re.compile(PDB_ID_PATTERN)
_CHAIN_ID = re.compile(CHAIN_ID_PATTERN)


def valid_pdb_id(value):
    return isinstance(value, str) and _PDB_ID.fullmatch(value) is not None


def valid_chain_id(value):
    return isinstance(value, str) and _CHAIN_ID.fullmatch(value) is not None
