"""Demo user seeding.

Idempotent: existing accounts are left alone, so restarting the service never
overwrites a password someone changed. Runs only when ``SEED_DEMO_USERS=true``.
"""

from __future__ import annotations

import logging

from sqlalchemy import select

from app.core.config import get_settings
from app.core.security import hash_password
from app.db.base import SessionFactory
from app.db.models import User

log = logging.getLogger("fmr.api")

# Names mirror the fund managers and developers used across the corpus and the
# ticketing server, so demo data lines up with what the agent talks about.
DEMO_USERS: list[dict[str, str]] = [
    {"email": "priya.narayan@fmr.example.com", "full_name": "Priya Narayan"},
    {"email": "arun.balakrishnan@fmr.example.com", "full_name": "Arun Balakrishnan"},
    {"email": "kavitha.raghunathan@fmr.example.com", "full_name": "Kavitha Raghunathan"},
    {"email": "analyst@fmr.example.com", "full_name": "Research Analyst"},
]


async def seed_demo_users() -> list[str]:
    """Insert any missing demo users. Returns the emails that now exist."""
    settings = get_settings()
    if not settings.seed_demo_users:
        log.info("demo user seeding disabled")
        return []

    created: list[str] = []
    async with SessionFactory() as session:
        for spec in DEMO_USERS:
            existing = await session.scalar(select(User).where(User.email == spec["email"]))
            if existing:
                continue
            session.add(
                User(
                    email=spec["email"],
                    full_name=spec["full_name"],
                    password_hash=hash_password(settings.demo_user_password),
                    is_active=True,
                )
            )
            created.append(spec["email"])
        await session.commit()

    if created:
        log.info("seeded %d demo user(s): %s", len(created), ", ".join(created))
    else:
        log.info("demo users already present, nothing seeded")
    return [u["email"] for u in DEMO_USERS]
