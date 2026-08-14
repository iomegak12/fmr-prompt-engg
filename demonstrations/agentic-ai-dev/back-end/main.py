"""FMR Enterprise Agent API.

Entrypoint only. Everything else - logging, signal handling, the application
factory and the startup sequence - lives in ``app.bootstrap``.

    python main.py
"""

from app.bootstrap.server import run

if __name__ == "__main__":
    run()
