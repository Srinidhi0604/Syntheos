"""Dataset layer: one fetcher per tier, one normalized record out.

Run:  python validation/datasets/run.py <tier> <fetch|normalize|inspect|signcheck> [--dest validation/data]

Tiers: s669, ssym, fireprotdb, tsuboyama, proteingym, meltome, alphafold.
(ProTherm/ThermoMutDB have no verified bulk URL; see thermo.py.)

Every fetcher is resumable, records sha256 + retrieval date in
<dest>/<tier>/sources.json, and refuses to download unless run explicitly.
Assays are never pooled: ddG / dG / fitness / Tm each get their own table.
"""
SCHEMA = (
    "protein_id", "uniprot", "structure_source", "structure", "chain", "numbering",
    "position", "wt", "mut", "value", "assay", "sign_convention", "source", "confidence",
    "variant_id", "extra",
)
TIERS = ("s669", "ssym", "fireprotdb", "tsuboyama", "proteingym", "meltome", "alphafold")
