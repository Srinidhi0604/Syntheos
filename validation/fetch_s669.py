"""Download the S669 experimental ddG benchmark.

S669 is 669 single-point variants across 94 proteins with measured ddG, the
matching PDB structures, and predictions from 20 published tools, which is what
makes it usable as a baseline comparison rather than just a correlation.

    Pancotti C. et al., "Predicting protein stability changes upon single-point
    mutation: a thorough comparison of the available tools on a new dataset",
    Briefings in Bioinformatics 23(2), bbab555 (2022).
    https://doi.org/10.1093/bib/bbab555

The archive is 44 MB and expands to about 200 MB of structures, so it is not
committed. Usage:

    python validation/fetch_s669.py <dest_dir>
"""
import os
import sys
import urllib.request
import zipfile

ZENODO = "https://zenodo.org/api/records/7568094/files/S669.zip/content"


def main(dest):
    os.makedirs(dest, exist_ok=True)
    archive = os.path.join(dest, "S669.zip")
    if not os.path.exists(archive):
        print(f"downloading S669.zip (44 MB) from zenodo.org/records/7568094")
        urllib.request.urlretrieve(ZENODO, archive)
    with zipfile.ZipFile(archive) as zf:
        zf.extractall(dest)
    csv_path = os.path.join(dest, "S669", "S669.csv")
    pdb_dir = os.path.join(dest, "S669", "pdbs")
    rows = sum(1 for _ in open(csv_path)) - 1
    print(f"ready: {rows} variants in {csv_path}")
    print(f"       {len(os.listdir(pdb_dir))} structures in {pdb_dir}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "validation/data")
