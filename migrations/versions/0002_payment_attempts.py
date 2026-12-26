"""Store owner-bound Stripe test payment attempts."""
from alembic import op
import sqlalchemy as sa

revision = "0002_payment_attempts"
down_revision = "0001_commerce"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "payment_attempts",
        sa.Column("confirmation_digest", sa.String(64), sa.ForeignKey("confirmations.digest", ondelete="CASCADE"), primary_key=True),
        sa.Column("user_id", sa.String(40), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("checkout_id", sa.String(200), nullable=False, unique=True),
        sa.Column("checkout_url", sa.String(), nullable=False),
        sa.Column("amount", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("intent_id", sa.String(200), unique=True),
        sa.Column("reserved_at", sa.Float()),
    )
    op.create_index("ix_payment_attempts_user_id", "payment_attempts", ["user_id"])


def downgrade():
    op.drop_table("payment_attempts")
