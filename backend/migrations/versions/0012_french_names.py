"""french names: the name a French-speaking Athlete sees for a shared Exercise

Revision ID: 0012_french_names
Revises: 0011_password_resets
Create Date: 2026-12-18
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0012_french_names"
down_revision: str | None = "0011_password_resets"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("exercises", sa.Column("name_fr", sa.String(length=200), nullable=True))


def downgrade() -> None:
    op.drop_column("exercises", "name_fr")
