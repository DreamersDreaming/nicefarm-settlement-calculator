"""Deterministic checker for the orders-api team standards (rules R1-R6).

The checker is the measuring instrument of the benchmark: it turns a piece of
generated code into a pass/fail list, so "rule violations before vs after
Meko" is a number anyone can recompute.  Each rule is mechanical on purpose;
the wording of the rule lives in ``sample-project/STANDARDS.md`` and in the
Meko knowledge base.
"""

from __future__ import annotations

import ast
import re

RULES = [
    ("R1", "Errors are RFC 7807 problem+json with trace_id"),
    ("R2", "Route handlers are named handle_<resource>_<action>"),
    ("R3", "Bodies are Pydantic v2 models with extra='forbid'"),
    ("R4", "Money is integer minor units (cents)"),
    ("R5", "Order ids carry the ord_ prefix"),
    ("R6", "DB access goes through repository functions that take conn"),
]

MONEY_WORDS = r"(?:price|amount|total|subtotal|cents|cost)"
HANDLER_NAME = re.compile(r"^handle_[a-z0-9]+(?:_[a-z0-9]+)+$")
ROUTE_METHODS = {"get", "post", "put", "patch", "delete"}


def _route_handlers(source: str):
    """Names of functions decorated as FastAPI/Flask style route handlers."""
    try:
        tree = ast.parse(source)
    except SyntaxError:
        return None
    names = []
    for node in ast.walk(tree):
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        for dec in node.decorator_list:
            target = dec.func if isinstance(dec, ast.Call) else dec
            if isinstance(target, ast.Attribute) and target.attr in ROUTE_METHODS:
                names.append(node.name)
            elif isinstance(target, ast.Name) and target.id in ROUTE_METHODS:
                names.append(node.name)
    return names


def check_source(source: str) -> dict:
    """Return {"violations": [...], "passed": [...], "checked": 6}."""
    violations, passed = [], []

    def fail(rule, evidence):
        violations.append({"rule": rule, "title": dict(RULES)[rule], "evidence": evidence})

    def ok(rule):
        passed.append(rule)

    # R1 — RFC 7807 problem+json with trace_id
    has_problem_type = "application/problem+json" in source or "problem+json" in source
    has_fields = all(tok in source for tok in ('"type"', '"title"', "trace_id"))
    if has_problem_type and has_fields:
        ok("R1")
    else:
        missing = [n for n, c in (("problem+json media type", has_problem_type),
                                  ("type/title/trace_id fields", has_fields)) if not c]
        fail("R1", "missing " + ", ".join(missing))

    # R2 — handler naming
    handlers = _route_handlers(source)
    if handlers is None:
        fail("R2", "source is not valid Python")
    elif not handlers:
        fail("R2", "no route handler found")
    else:
        bad = [h for h in handlers if not HANDLER_NAME.match(h)]
        if bad:
            fail("R2", "handler(s) " + ", ".join(bad[:4]))
        else:
            ok("R2")

    # R3 — Pydantic v2 models with extra='forbid'
    has_base = re.search(r"\bBaseModel\b", source) is not None
    has_config = "ConfigDict" in source and re.search(r"extra\s*=\s*[\"']forbid[\"']", source) is not None
    if has_base and has_config:
        ok("R3")
    else:
        missing = [n for n, c in (("BaseModel", has_base), ("ConfigDict(extra='forbid')", has_config)) if not c]
        fail("R3", "missing " + ", ".join(missing))

    # R4 — money as integer minor units
    money_present = re.search(rf"\b{MONEY_WORDS}\b", source, re.I) is not None
    if not money_present:
        ok("R4")
    else:
        float_money = re.search(rf"\bfloat\b[^\n]{{0,60}}\b{MONEY_WORDS}\b|\b{MONEY_WORDS}\b[^\n]{{0,60}}\bfloat\b", source, re.I)
        rounding = re.search(r"\bround\s*\(", source)
        if float_money or rounding:
            fail("R4", "float/round on a money value")
        elif re.search(r"\bcents?\b", source, re.I):
            ok("R4")
        else:
            fail("R4", "money value without minor-unit (cents) representation")

    # R5 — ord_ prefix for order ids
    if "ord_" in source:
        ok("R5")
    elif "uuid" in source.lower():
        fail("R5", "raw uuid order id without ord_ prefix")
    else:
        fail("R5", "order id is not prefixed with ord_")

    # R6 — repository functions take conn; no ad-hoc connections
    direct_connect = re.search(r"\b(?:sqlite3|psycopg2?|asyncpg)\.connect\s*\(|SessionLocal\s*\(", source)
    takes_conn = re.search(r"def\s+\w+\s*\([^)]*\bconn\b", source) is not None
    if direct_connect:
        fail("R6", "opens a DB connection directly")
    elif takes_conn:
        ok("R6")
    else:
        fail("R6", "no repository function taking conn")

    return {"violations": violations, "passed": passed, "checked": len(RULES)}


def claimed_rules(source: str) -> list[str]:
    """Rule ids the agent claimed in its ``# rules:`` header comment."""
    match = re.search(r"#\s*rules?\s*:\s*([^\n]+)", source, re.I)
    if not match:
        return []
    return re.findall(r"R\d", match.group(1))


def check_citations(source: str, result: dict | None = None) -> list[str]:
    """Return rule ids the agent claimed but that failed the checker."""
    result = result or check_source(source)
    failed = {v["rule"] for v in result["violations"]}
    return sorted({r for r in claimed_rules(source) if r in failed})
