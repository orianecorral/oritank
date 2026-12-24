"""the steps of each day, from the watch

Revision ID: 0017_steps
Revises: 0016_health
Create Date: 2026-12-24
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0017_steps"
down_revision: str | None = "0016_health"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("health_days", sa.Column("steps", sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column("health_days", "steps")
