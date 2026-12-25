"""Tier 3: ProThermDB / ThermoMutDB. NOT implemented: no verified bulk-download URL.

Neither database was reachable through a stable file URL when checked (2026-12-25), and
the counts in the plan (~31k / ~14k) are from memory. Add a fetcher only after a file URL,
size and licence are confirmed with the user. Entries overlap heavily with S669/FireProtDB, so
they also need de-duplication against those tiers before any pooled-looking number appears.
"""
SOURCES = []


def fetch(dest):
    raise SystemExit(__doc__)
