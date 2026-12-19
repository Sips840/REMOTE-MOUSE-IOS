"""Command line entry point.

  python -m ember            start the app and open it in your browser
  python -m ember doctor     check that everything is set up
  python -m ember --no-browser --port 8800
"""
from __future__ import annotations

import argparse
import sys

from . import config


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="ember", description="Local-first voice AI assistant for your PC.")
    parser.add_argument("command", nargs="?", default="run", choices=["run", "doctor", "where"],
                        help="run (default), doctor (system check) or where (show the data folder)")
    parser.add_argument("--port", type=int, default=config.DEFAULT_PORT)
    parser.add_argument("--no-browser", action="store_true", help="don't open the browser automatically")
    args = parser.parse_args(argv)

    if args.command == "where":
        print(config.data_dir())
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
