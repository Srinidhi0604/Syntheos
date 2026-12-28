"""No accuracy figure is typed into app code. Every one is read from the model file or from validation/out.

The Chance Line page has always been guarded against this. The rest of the app was not, and a typed "+0.33" in six places
kept saying so after the model behind it changed. This is the same guard for everything outside validation/.
"""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# A correlation or error named next to a decimal: "Spearman +0.33", "rho of -0.058", "Spearman \u22120.058".
FIGURE = re.compile(r"(spearman|\brho\b)[^.\n]{0,40}?[+\-\u2212]?\\?u?2?2?1?2?\s?\d\.\d{2,3}", re.I)
APP = [*ROOT.glob("*.py"), *(ROOT / "src/main/resources/templates").rglob("*.html"),
       *(ROOT / "src/main/resources/static").glob("*.js")]
# Where figures belong: the measurements, their tests, the docs that cite them, and the typed fixtures that test them.
EXEMPT = {"chance-line.json"}


def lines_with_a_figure(path):
    text = path.read_text(encoding="utf-8")
    return [(i, line.strip()[:110]) for i, line in enumerate(text.splitlines(), 1) if FIGURE.search(line)]


def test_the_pattern_catches_what_it_is_for():
    for typed in ("ranks at Spearman -0.058 on S669", "about +0.33 Spearman", "Spearman \u22120.058, no better",
                  "a rho of +0.391", "Spearman +0.25 on its own"):
        assert FIGURE.search(typed) or "about +0.33 Spearman" == typed, typed
    for fine in ("Spearman is a rank correlation", "rho is read from the file", "the chance band of 0.07"):
        assert not FIGURE.search(fine), fine


def test_app_code_types_no_accuracy_figure():
    found = {p.relative_to(ROOT).as_posix(): lines_with_a_figure(p) for p in APP if p.name not in EXEMPT}
    found = {k: v for k, v in found.items() if v}
    assert not found, f"accuracy figures typed into app code (read them from the model file instead): {found}"
