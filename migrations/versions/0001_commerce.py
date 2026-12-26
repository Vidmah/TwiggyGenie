"""Initial Twiggy catalog and user-scoped commerce tables."""
from alembic import op
import sqlalchemy as sa

revision = "0001_commerce"
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    op.create_table("restaurants",
                    sa.Column("id", sa.String(24), primary_key=True),
                    sa.Column("city", sa.String(), nullable=False),
                    sa.Column("data", sa.JSON(), nullable=False))
    op.create_index("ix_restaurants_city", "restaurants", ["city"])
    op.create_table("dishes",
                    sa.Column("id", sa.String(24), primary_key=True),
                    sa.Column("restaurant_id", sa.String(24), sa.ForeignKey("restaurants.id"), nullable=False),
                    sa.Column("data", sa.JSON(), nullable=False))
    op.create_index("ix_dishes_restaurant_id", "dishes", ["restaurant_id"])
    op.create_table("users",
                    sa.Column("id", sa.String(40), primary_key=True),
                    sa.Column("email", sa.String(), unique=True),
                    sa.Column("password_hash", sa.String()),
                    sa.Column("profile", sa.JSON(), nullable=False),
                    sa.Column("cart_version", sa.Integer(), nullable=False),
                    sa.Column("request_budget", sa.Integer()),
                    sa.Column("restrictions", sa.JSON(), nullable=False))
    op.create_table("sessions",
                    sa.Column("digest", sa.String(64), primary_key=True),
                    sa.Column("user_id", sa.String(40), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
                    sa.Column("expires", sa.Float(), nullable=False))
    op.create_index("ix_sessions_user_id", "sessions", ["user_id"])
    op.create_table("cart_lines",
                    sa.Column("user_id", sa.String(40), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
                    sa.Column("dish_id", sa.String(24), sa.ForeignKey("dishes.id"), primary_key=True),
                    sa.Column("quantity", sa.Integer(), nullable=False),
                    sa.CheckConstraint("quantity BETWEEN 1 AND 99"))
    op.create_table("confirmations",
                    sa.Column("digest", sa.String(64), primary_key=True),
                    sa.Column("user_id", sa.String(40), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
                    sa.Column("version", sa.Integer(), nullable=False),
                    sa.Column("snapshot", sa.JSON(), nullable=False),
                    sa.Column("expires", sa.Float(), nullable=False),
                    sa.Column("consumed", sa.Boolean(), nullable=False))
    op.create_index("ix_confirmations_user_id", "confirmations", ["user_id"])
    op.create_table("orders",
                    sa.Column("id", sa.String(40), primary_key=True),
                    sa.Column("user_id", sa.String(40), sa.ForeignKey("users.id"), nullable=False),
                    sa.Column("confirmation_digest", sa.String(64), sa.ForeignKey("confirmations.digest"), nullable=False, unique=True),
                    sa.Column("snapshot", sa.JSON(), nullable=False),
                    sa.Column("created", sa.Float(), nullable=False),
                    sa.Column("status", sa.String(), nullable=False))
    op.create_index("ix_orders_user_id", "orders", ["user_id"])
    op.create_index("ix_orders_status", "orders", ["status"])


def downgrade():
    for name in ("orders", "confirmations", "cart_lines", "sessions", "users", "dishes", "restaurants"):
        op.drop_table(name)
