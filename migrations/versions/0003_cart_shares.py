"""Add revocable links for shared carts."""
from alembic import op
import sqlalchemy as sa

revision = "0003_cart_shares"
down_revision = "0002_payment_attempts"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "cart_shares",
        sa.Column("owner_id", sa.String(40), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("restaurant_id", sa.String(24), sa.ForeignKey("restaurants.id"), nullable=False),
        sa.Column("invite_digest", sa.String(64), nullable=False, unique=True),
        sa.Column("expires", sa.Float(), nullable=False),
    )


def downgrade():
    op.drop_table("cart_shares")
