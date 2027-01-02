#!/usr/bin/env python3
"""Real-browser check of the static ClaimLine demo (GitHub Pages payload).

Uses a local headless Chromium through Playwright (not the browser_* agent tools):
  1. loads index.html over HTTP and waits for the engine fixtures to load
  2. runs all 17 golden scenarios in the *browser* engine and checks them with the same
     expectations as the Python test-suite
  3. drives the UI: demo chip playback, typed utterance, DTMF keypad
  4. takes desktop + mobile screenshots for the evidence folder

Run:  python3 tools/web_check.py [--screenshot-dir docs/screenshots]
"""
from __future__ import annotations

import argparse
import functools
import http.server
import json
import os
import socketserver
import sys
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

# On this build host Chromium's shared libraries live in a workspace sysroot.
_SYSROOT = "/workspace/.tmp/sysroot/usr/lib/x86_64-linux-gnu"
if os.path.isdir(_SYSROOT) and _SYSROOT not in os.environ.get("LD_LIBRARY_PATH", ""):
    os.environ["LD_LIBRARY_PATH"] = _SYSROOT + (":" + os.environ["LD_LIBRARY_PATH"] if os.environ.get("LD_LIBRARY_PATH") else "")

from tests.scenario_utils import check_scenario, load_fixtures  # noqa: E402


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def serve(directory: Path):
    handler = functools.partial(QuietHandler, directory=str(directory))
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", 0), handler)
    httpd.daemon_threads = True
    t = threading.Thread(target=httpd.serve_forever, daemon=True)
    t.start()
    return httpd, f"http://127.0.0.1:{httpd.server_address[1]}"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--screenshot-dir", default=str(ROOT / "docs" / "screenshots"))
    ap.add_argument("--json-out", default=None)
    args = ap.parse_args()
    shot_dir = Path(args.screenshot_dir)
    shot_dir.mkdir(parents=True, exist_ok=True)

    from playwright.sync_api import sync_playwright

    fixtures = load_fixtures()
    failures = []
    console_errors = []
    httpd, base = serve(ROOT)

    with sync_playwright() as p:
        browser = p.chromium.launch()
        ctx = browser.new_context(viewport={"width": 1440, "height": 1150})
        page = ctx.new_page()
        page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: console_errors.append(str(e)))
        page.goto(base + "/index.html")
        page.wait_for_function("window.__claimlineReady === true", timeout=15000)

        # ---- 1) browser-engine golden scenarios ------------------------------------
        results = page.evaluate("window.ClaimLine.allScenarios()")
        for sc, res in zip(fixtures["scenarios"], results):
            errs = check_scenario(sc, res)
            if errs:
                failures.append((sc["id"], errs))
        browser_pass = sum(1 for sc, res in zip(fixtures["scenarios"], results) if not check_scenario(sc, res))

        # ---- 2) UI: demo chip playback ------------------------------------------------
        page.uncheck("#chkVoice")
        page.click('.chip[data-scenario="short-weight-auto-approve"]')
        page.wait_for_function(
            "() => document.querySelector('#transcript').innerText.includes('CLM-0001') && !document.querySelector('#ticketCard').hidden",
            timeout=30000,
        )
        transcript_text = page.inner_text("#transcript")
        ticket_text = page.inner_text("#ticketCard")
        calc_text = page.inner_text("#calcCard")
        trace_text = page.inner_text("#traceList")
        if "96,000 won" not in transcript_text or "CLM-0001" not in ticket_text or "AUTO-APPROVE" not in calc_text:
            failures.append(("ui-chip-playback", [transcript_text[-300:], ticket_text, calc_text]))
        if "compute_claim" not in trace_text or "file_ticket" not in trace_text:
            failures.append(("ui-trace", [trace_text]))
        page.wait_for_timeout(300)
        page.evaluate("window.scrollTo(0, 0)")
        page.wait_for_timeout(200)
        page.screenshot(path=str(shot_dir / "claimline_demo_desktop.png"), full_page=False)

        # ---- 3) UI: typed turn + DTMF keypad ------------------------------------------------
        page.click("#btnStart")
        page.fill("#sayInput", "Claim on NF-1042 — 6 kilos short.")
        page.click("#btnSend")
        page.wait_for_function("() => document.querySelector('#transcript').innerText.includes('96,000 won')", timeout=5000)
        page.fill("#sayInput", "Yes, file it.")
        page.click("#btnSend")
        page.wait_for_function("() => document.querySelector('#ticketCard').innerText.includes('CLM-0002')", timeout=5000)
        typed_ok = "Filed" in page.inner_text("#transcript")

        page.click("#btnStart")
        for key in ["2", "1", "0", "4", "2"]:
            page.click(f'#keypad button[data-key="{key}"]')
        page.wait_for_function("() => document.querySelector('#transcript').innerText.includes('3,532,800 won')", timeout=5000)
        dtmf_ok = "January 6, 2027" in page.inner_text("#transcript")
        if not typed_ok:
            failures.append(("ui-typed", ["Filed not shown"]))
        if not dtmf_ok:
            failures.append(("ui-dtmf", ["status not shown"]))
        page.evaluate("window.scrollTo(0, 0)")
        page.wait_for_timeout(150)
        page.screenshot(path=str(shot_dir / "claimline_demo_dtmf.png"), full_page=False)

        # ---- 4) mobile layout check -------------------------------------------------------
        mctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        mpage = mctx.new_page()
        mpage.goto(base + "/index.html")
        mpage.wait_for_function("window.__claimlineReady === true", timeout=15000)
        mpage.click("#btnStart")
        mpage.fill("#sayInput", "Claim on NF-1042 — 6 kilos short.")
        mpage.click("#btnSend")
        mpage.wait_for_function("() => document.querySelector('#transcript').innerText.includes('96,000 won')", timeout=5000)
        overflow = mpage.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        if overflow > 2:
            failures.append(("mobile-horizontal-overflow", [f"{overflow}px"]))
        mpage.evaluate("window.scrollTo(0, 0)")
        mpage.wait_for_timeout(150)
        mpage.screenshot(path=str(shot_dir / "claimline_demo_mobile.png"), full_page=False)
        mctx.close()

        # desktop horizontal overflow check
        page.set_viewport_size({"width": 1440, "height": 1000})
        overflow_d = page.evaluate("() => document.documentElement.scrollWidth - window.innerWidth")
        if overflow_d > 2:
            failures.append(("desktop-horizontal-overflow", [f"{overflow_d}px"]))

        browser.close()
    httpd.shutdown()

    if console_errors:
        failures.append(("console-errors", console_errors[:5]))

    report = {
        "browser": "chromium (playwright, headless)",
        "scenarios_passed": browser_pass,
        "scenarios_total": len(fixtures["scenarios"]),
        "ui_chip_playback": "ok",
        "ui_typed_turn": typed_ok,
        "ui_dtmf": dtmf_ok,
        "console_errors": console_errors,
        "failures": failures,
    }
    if args.json_out:
        Path(args.json_out).write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"Browser engine scenarios: {browser_pass}/{len(fixtures['scenarios'])} passed")
    print(f"UI: chip playback={'ok' if not any(f[0]=='ui-chip-playback' for f in failures) else 'FAIL'} · typed turn={'ok' if typed_ok else 'FAIL'} · dtmf={'ok' if dtmf_ok else 'FAIL'}")
    print(f"Screenshots -> {shot_dir}")
    if failures:
        for name, errs in failures:
            print("FAIL", name, errs)
        return 1
    print("WEB CHECK OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
