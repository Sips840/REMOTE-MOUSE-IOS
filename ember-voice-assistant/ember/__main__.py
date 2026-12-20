"""Command line entry point.

  python -m ember            start the app and open it in your browser
  python -m ember doctor     check that everything is set up
  python -m ember stop       stop a running Ember
  python -m ember status     is it running?
  python -m ember --no-browser --port 8800
"""
from __future__ import annotations

import argparse
import sys

from . import config


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="ember", description="Local-first voice AI assistant for your PC.")
    parser.add_argument("command", nargs="?", default="run", choices=["run", "doctor", "where", "stop", "status", "open"],
                        help="run (default), open, stop, status, doctor (system check) or where (data folder)")
    parser.add_argument("--port", type=int, default=config.DEFAULT_PORT)
    parser.add_argument("--no-browser", action="store_true", help="don't open the browser automatically")
    args = parser.parse_args(argv)

    if args.command == "where":
        print(config.data_dir())
        return 0
    if args.command in ("stop", "status", "open"):
        import httpx
        url = f"http://{config.HOST}:{args.port}"
        try:
            httpx.get(url + "/api/health", timeout=2).raise_for_status()
        except httpx.HTTPError:
            print("Ember is not running.")
            return 1 if args.command != "stop" else 0
        if args.command == "status":
            print(f"Ember is running at {url}")
        elif args.command == "open":
            from .server import open_ui
            open_ui(args.port)
        else:
            try:
                httpx.post(url + "/api/shutdown", timeout=3, headers={"Origin": url})
            except httpx.HTTPError:
                pass
            print("Ember stopped.")
        return 0
    if args.command == "doctor":
        from .db import Database
        from .doctor import print_report
        return print_report(Database())
    from .server import run
    try:
        run(port=args.port, open_browser=not args.no_browser)
    except KeyboardInterrupt:
        print("\nEmber stopped. Your conversations are saved.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
