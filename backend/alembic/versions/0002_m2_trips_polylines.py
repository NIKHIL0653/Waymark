"""M2: Offline-first trips, GPS point batches, and simplified polylines.

Revision ID: 0002_m2_trips_polylines
Revises: 0001_m1_quests_badges
Create Date: 2026-12-29
"""

from __future__ import annotations

from collections.abc import Sequence

import geoalchemy2
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0002_m2_trips_polylines"
down_revision: str | None = "0001_m1_quests_badges"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "trips",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("app.users_profile.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("title", sa.String(120), nullable=False),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("visibility", sa.String(16), nullable=False, server_default="private"),
        sa.Column("status", sa.String(16), nullable=False, server_default="recording"),
        sa.Column(
            "route_geom",
            geoalchemy2.Geography(geometry_type="LINESTRINGZ", srid=4326, spatial_index=False),
            nullable=True,
        ),
        sa.Column("feed_polyline", sa.Text(), nullable=True),
        sa.Column("detail_polyline", sa.Text(), nullable=True),
        sa.Column("distance_m", sa.Float(), nullable=False, server_default="0"),
        sa.Column("elevation_gain_m", sa.Float(), nullable=False, server_default="0"),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("ended_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("quest_evaluated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("like_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("comment_count", sa.Integer(), nullable=False, server_default="0"),
        sa.CheckConstraint(
            "visibility IN ('private', 'followers', 'public')",
            name="ck_trips_visibility",
        ),
        sa.CheckConstraint(
            "status IN ('recording', 'processing', 'published')",
            name="ck_trips_status",
        ),
        sa.CheckConstraint("distance_m >= 0", name="ck_trips_distance_nonneg"),
        sa.CheckConstraint("elevation_gain_m >= 0", name="ck_trips_elevation_gain_nonneg"),
        sa.CheckConstraint("like_count >= 0", name="ck_trips_like_count_nonneg"),
        sa.CheckConstraint("comment_count >= 0", name="ck_trips_comment_count_nonneg"),
        schema="app",
    )
    op.create_index("idx_trips_user_id", "trips", ["user_id"], schema="app")
    op.create_index(
        "idx_trips_route_geom",
        "trips",
        ["route_geom"],
        schema="app",
        postgresql_using="gist",
    )
    op.create_index(
        "idx_trips_feed",
        "trips",
        ["visibility", "status", "started_at"],
        schema="app",
    )

    op.create_table(
        "trip_points",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True, nullable=False),
        sa.Column(
            "trip_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("app.trips.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("seq", sa.Integer(), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "location",
            geoalchemy2.Geography(geometry_type="POINTZ", srid=4326, spatial_index=False),
            nullable=False,
        ),
        sa.Column("accuracy_m", sa.Float(), nullable=True),
        sa.Column("speed_mps", sa.Float(), nullable=True),
        sa.UniqueConstraint("trip_id", "seq", name="uq_trip_points_trip_seq"),
        schema="app",
    )
    op.create_index("idx_trip_points_trip_id", "trip_points", ["trip_id"], schema="app")
    op.create_index(
        "idx_trip_points_location",
        "trip_points",
        ["location"],
        schema="app",
        postgresql_using="gist",
    )

    op.create_table(
        "trip_point_batches",
        sa.Column("client_batch_id", sa.String(128), primary_key=True, nullable=False),
        sa.Column(
            "trip_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("app.trips.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        schema="app",
    )
    op.create_index("idx_trip_point_batches_trip_id", "trip_point_batches", ["trip_id"], schema="app")

    op.execute(
        """
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
                GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
                    app.trips,
                    app.trip_points,
                    app.trip_point_batches
                TO app_user;
            END IF;
        END $$;
        """
    )

    op.execute("ALTER TABLE app.trips ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE app.trip_points ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE app.trip_point_batches ENABLE ROW LEVEL SECURITY")

    op.execute(
        """
        DROP POLICY IF EXISTS trips_select_visible ON app.trips;
        CREATE POLICY trips_select_visible ON app.trips
            FOR SELECT USING (
                user_id::text = app.current_actor_id()
                OR (visibility = 'public' AND status = 'published')
            );

        DROP POLICY IF EXISTS trips_owner_write ON app.trips;
        CREATE POLICY trips_owner_write ON app.trips
            FOR ALL USING (user_id::text = app.current_actor_id())
            WITH CHECK (user_id::text = app.current_actor_id());

        DROP POLICY IF EXISTS trip_points_owner_only ON app.trip_points;
        CREATE POLICY trip_points_owner_only ON app.trip_points
            FOR ALL USING (
                EXISTS (
                    SELECT 1 FROM app.trips t
                    WHERE t.id = trip_id AND t.user_id::text = app.current_actor_id()
                )
            )
            WITH CHECK (
                EXISTS (
                    SELECT 1 FROM app.trips t
                    WHERE t.id = trip_id AND t.user_id::text = app.current_actor_id()
                )
            );

        DROP POLICY IF EXISTS trip_point_batches_owner_only ON app.trip_point_batches;
        CREATE POLICY trip_point_batches_owner_only ON app.trip_point_batches
            FOR ALL USING (
                EXISTS (
                    SELECT 1 FROM app.trips t
                    WHERE t.id = trip_id AND t.user_id::text = app.current_actor_id()
                )
            )
            WITH CHECK (
                EXISTS (
                    SELECT 1 FROM app.trips t
                    WHERE t.id = trip_id AND t.user_id::text = app.current_actor_id()
                )
            );
        """
    )


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS trip_point_batches_owner_only ON app.trip_point_batches")
    op.execute("DROP POLICY IF EXISTS trip_points_owner_only ON app.trip_points")
    op.execute("DROP POLICY IF EXISTS trips_owner_write ON app.trips")
    op.execute("DROP POLICY IF EXISTS trips_select_visible ON app.trips")

    op.drop_index("idx_trip_point_batches_trip_id", table_name="trip_point_batches", schema="app")
    op.drop_table("trip_point_batches", schema="app")

    op.drop_index("idx_trip_points_location", table_name="trip_points", schema="app")
    op.drop_index("idx_trip_points_trip_id", table_name="trip_points", schema="app")
    op.drop_table("trip_points", schema="app")

    op.drop_index("idx_trips_feed", table_name="trips", schema="app")
    op.drop_index("idx_trips_route_geom", table_name="trips", schema="app")
    op.drop_index("idx_trips_user_id", table_name="trips", schema="app")
    op.drop_table("trips", schema="app")
