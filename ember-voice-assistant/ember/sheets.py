"""Spreadsheet doctor: finds and fixes the classic "#VALUE!" problems.

The most common cause is a number typed as text ("35 USD", "R1 200", "45%").
check() explains the problems; fix() writes a corrected *copy* and never
touches the original file.
"""
from __future__ import annotations

import re
from pathlib import Path

from openpyxl import load_workbook
from openpyxl.utils import column_index_from_string, get_column_letter, range_boundaries

ERROR_VALUES = {"#VALUE!", "#REF!", "#DIV/0!", "#NAME?", "#N/A", "#NUM!", "#NULL!"}
CURRENCY_WORDS = r"(usd|zar|eur|gbp|aud|cad|inr|ngn|kes|r|\$|€|£|¥|₹)"
NUMBER_TEXT = re.compile(
    rf"^\s*{CURRENCY_WORDS}?\s*(?P<num>[-+]?\d[\d\s,]*(\.\d+)?)\s*(?P<suffix>%|{CURRENCY_WORDS})?\s*$",
    re.IGNORECASE,
)
CELL_REF = re.compile(r"(?<![A-Za-z_])\$?([A-Z]{1,3})\$?(\d{1,7})(?::\$?([A-Z]{1,3})\$?(\d{1,7}))?")


def parse_number_text(value: object) -> float | int | None:
    """'35 USD' -> 35, 'R1 200' -> 1200, '45%' -> 0.45. Returns None if not a number."""
    if not isinstance(value, str):
        return None
    m = NUMBER_TEXT.match(value)
    if not m:
        return None
    raw = m.group("num").replace(",", "").replace(" ", "")
    try:
        num = float(raw)
    except ValueError:
        return None
    if (m.group("suffix") or "") == "%":
        num /= 100
    return int(num) if num.is_integer() else num


def _formula_refs(formula: str) -> set[str]:
    refs: set[str] = set()
    for c1, r1, c2, r2 in CELL_REF.findall(formula):
        if c2:
            min_col, min_row, max_col, max_row = range_boundaries(f"{c1}{r1}:{c2}{r2}")
            if (max_col - min_col + 1) * (max_row - min_row + 1) > 5000:
                continue
            for col in range(min_col, max_col + 1):
                for row in range(min_row, max_row + 1):
                    refs.add(f"{get_column_letter(col)}{row}")
        else:
            refs.add(f"{c1}{r1}")
    return refs


def _scan(path: Path) -> dict:
    wb = load_workbook(path)  # formulas
    try:
        wb_values = load_workbook(path, data_only=True)  # cached results from Excel
    except Exception:
        wb_values = None
    sheets = []
    for ws in wb.worksheets:
        ws_values = wb_values[ws.title] if wb_values else None
        numeric_per_col: dict[int, int] = {}
        formulas: dict[str, str] = {}
        for row in ws.iter_rows():
            for cell in row:
                if isinstance(cell.value, (int, float)) and not isinstance(cell.value, bool):
                    numeric_per_col[cell.column] = numeric_per_col.get(cell.column, 0) + 1
                elif isinstance(cell.value, str) and cell.value.startswith("="):
                    formulas[cell.coordinate] = cell.value
                    numeric_per_col[cell.column] = numeric_per_col.get(cell.column, 0) + 1
        referenced: dict[str, list[str]] = {}
        for coord, formula in formulas.items():
            for ref in _formula_refs(formula):
                referenced.setdefault(ref, []).append(coord)

        text_numbers, errors = [], []
        for row in ws.iter_rows():
            for cell in row:
                val = cell.value
                if isinstance(val, str) and not val.startswith("="):
                    num = parse_number_text(val)
                    in_numeric_col = numeric_per_col.get(cell.column, 0) >= 1
                    if num is not None and (in_numeric_col or cell.coordinate in referenced):
                        text_numbers.append({
                            "cell": cell.coordinate, "text": val, "number": num,
                            "used_by": sorted(referenced.get(cell.coordinate, [])),
                        })
                cached = ws_values[cell.coordinate].value if ws_values else None
                if isinstance(cached, str) and cached in ERROR_VALUES:
                    errors.append({"cell": cell.coordinate, "error": cached,
                                   "formula": formulas.get(cell.coordinate, "")})
        sheets.append({"sheet": ws.title, "text_numbers": text_numbers, "errors": errors})
    return {"workbook": wb, "sheets": sheets}


def check(path: Path) -> dict:
    scan = _scan(path)
    sheets = scan["sheets"]
    n_text = sum(len(s["text_numbers"]) for s in sheets)
    n_err = sum(len(s["errors"]) for s in sheets)
    if not n_text and not n_err:
        summary = f"{path.name} looks healthy. I didn't find errors or numbers stored as text."
    else:
        bits = []
        if n_err:
            bits.append(f"{n_err} error cell{'s' if n_err != 1 else ''}")
        if n_text:
            bits.append(f"{n_text} number{'s' if n_text != 1 else ''} typed as text")
        summary = f"In {path.name} I found " + " and ".join(bits) + "."
        first = next((t for s in sheets for t in s["text_numbers"]), None)
        if first:
            summary += f" For example {first['cell']} says '{first['text']}'"
            if first["used_by"]:
                summary += f", which breaks the formula in {', '.join(first['used_by'][:2])}"
            summary += "."
    return {"file": str(path), "sheets": sheets, "summary": summary,
            "fixable": n_text > 0, "text_numbers": n_text, "errors": n_err}


def fixed_copy_path(path: Path) -> Path:
    candidate = path.with_name(f"{path.stem}.fixed{path.suffix}")
    n = 2
    while candidate.exists():
        candidate = path.with_name(f"{path.stem}.fixed-{n}{path.suffix}")
        n += 1
    return candidate


def fix(path: Path, output: Path | None = None) -> dict:
    scan = _scan(path)
    wb = scan["workbook"]
    changes = []
    for sheet in scan["sheets"]:
        ws = wb[sheet["sheet"]]
        for item in sheet["text_numbers"]:
            cell = ws[item["cell"]]
            cell.value = item["number"]
            if isinstance(item["text"], str) and item["text"].strip().endswith("%"):
                cell.number_format = "0%"
            changes.append({"sheet": sheet["sheet"], **item})
    out = output or fixed_copy_path(path)
    wb.save(out)
    n = len(changes)
    if n:
        summary = (f"Fixed {n} cell{'s' if n != 1 else ''} and saved a corrected copy as {out.name}. "
                   "Excel recalculates the totals when you open it.")
    else:
        summary = f"There was nothing to fix, but I saved a copy as {out.name}."
    return {"file": str(path), "output": str(out), "output_name": out.name, "changes": changes, "summary": summary}


__all__ = ["check", "fix", "parse_number_text", "fixed_copy_path", "column_index_from_string"]
