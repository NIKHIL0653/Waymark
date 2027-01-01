-- Idempotent seed catalog for Waymark (matches app/infra/store.py).
-- Run after migrations/001_init_schema.sql.

INSERT INTO app.badges (id, name, subtitle, icon, rarity, accent_color, track) VALUES
  ('bdg_triund', 'Triund Ridge', '2,850m Summit Stamp', 'mountain', 'summit', '#E5A93C', 'expedition'),
  ('bdg_pine_pass', 'Pine Switchbacks', 'Alpine Forest Checkpoint', 'trees', 'rare', '#2AA876', 'expedition'),
  ('bdg_golden_cafe', 'First Roast', 'City Micro-Quest Pin', 'coffee', 'common', '#E5A93C', 'city_micro'),
  ('bdg_sunset_pier', 'Golden Overlook', 'Coastal Sunset Stamp', 'sunset', 'rare', '#F08A5D', 'city_micro'),
  ('bdg_solstice', 'Solstice Dawn', 'Limited Seasonal Drop', 'sun', 'seasonal', '#A78BFA', 'seasonal'),
  ('bdg_anywhere_spark', 'First Footstep', 'Global Day-1 Pin', 'compass', 'common', '#2AA876', 'anywhere'),
  ('bdg_squad_clear', 'Party Trailblazer', 'Co-op Async Relay Clear', 'users', 'rare', '#38BDF8', 'expedition')
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.quests (id, title, subtitle, region, track, difficulty, estimated_time, accent_color, badge_id) VALUES
  ('q_himachal_ridge', 'Ridge Runners of Himachal', 'Classic alpine ridge climb from McLeod Ganj to Triund meadow.', 'Himachal Pradesh, IN', 'expedition', 'Moderate', '4-6 hrs', '#2AA876', 'bdg_triund'),
  ('q_lisbon_golden', 'City Golden Hour Circuit', 'A 60-minute urban loop: indie coffee, terrace viewpoint & riverside walk.', 'Lisbon, PT', 'city_micro', 'Easy', '45-75 mins', '#E5A93C', 'bdg_sunset_pier'),
  ('q_solstice_drop', 'Solstice Sunrise Drop', 'Limited-window seasonal challenge — vault the Solstice Dawn enamel pin.', 'Global', 'seasonal', 'Easy', '30 mins', '#A78BFA', 'bdg_solstice'),
  ('q_anywhere_day1', 'First Footstep (Anywhere)', 'Works in any city on Earth — unlock your first Waymark pin today.', 'Global', 'anywhere', 'Easy', '15-30 mins', '#38BDF8', 'bdg_anywhere_spark')
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.spots (id, quest_id, name, region, location, radius_meters, elevation_meters, points, access_type, recommended_hours, safety_note, badge_id) VALUES
  ('sp_gallu_gate', 'q_himachal_ridge', 'Gallu Devi Trailhead Gate', 'Himachal Pradesh, IN', ST_SetSRID(ST_MakePoint(76.3326, 32.2533), 4326)::geography, 120, 2090, 150, 'Public Outdoor', 'Daylight Only', 'Public trailhead approach. Start before 11:00 AM.', 'bdg_pine_pass'),
  ('sp_magic_view', 'q_himachal_ridge', 'Magic View Ridge Rest', 'Himachal Pradesh, IN', ST_SetSRID(ST_MakePoint(76.3422, 32.2571), 4326)::geography, 120, 2450, 200, 'Public Outdoor', 'Daylight Only', 'Stay clear of cliff edges during wind gusts.', 'bdg_pine_pass'),
  ('sp_triund_top', 'q_himachal_ridge', 'Triund Summit Overlook', 'Himachal Pradesh, IN', ST_SetSRID(ST_MakePoint(76.3511, 32.2602), 4326)::geography, 150, 2850, 350, 'Public Outdoor', 'Daylight Only', 'Open meadow summit. Carry water & warm layer.', 'bdg_triund'),
  ('sp_roaster_corner', 'q_lisbon_golden', 'Old Quarter Coffee Roaster', 'Lisbon, PT', ST_SetSRID(ST_MakePoint(-9.1393, 38.7117), 4326)::geography, 60, 35, 50, 'Public Indoor', '08:00-19:00', 'Sidewalk entrance; public cafe access.', 'bdg_golden_cafe'),
  ('sp_miradouro_deck', 'q_lisbon_golden', 'Miradouro Sunset Terrace', 'Lisbon, PT', ST_SetSRID(ST_MakePoint(-9.1304, 38.7155), 4326)::geography, 60, 92, 75, 'Public Outdoor', '06:00-22:00', 'Well-lit public overlook with guardrails.', 'bdg_sunset_pier'),
  ('sp_dawn_park', 'q_solstice_drop', 'Any Verified Sunrise Overlook', 'Global', ST_SetSRID(ST_MakePoint(72.8777, 19.0760), 4326)::geography, 150, 20, 120, 'Public Outdoor', 'Dawn / Daylight', 'Stick to open, lit public parks or waterfronts.', 'bdg_solstice'),
  ('sp_local_park', 'q_anywhere_day1', 'Local Public Park Entrance', 'Global', ST_SetSRID(ST_MakePoint(77.5946, 12.9716), 4326)::geography, 150, 920, 60, 'Public Outdoor', 'Daylight Only', 'Use a public sidewalk, park gate, or plaza.', 'bdg_anywhere_spark'),
  ('sp_corner_brew', 'q_anywhere_day1', 'Neighborhood Cafe Stop', 'Global', ST_SetSRID(ST_MakePoint(77.6050, 12.9750), 4326)::geography, 80, 915, 50, 'Public Indoor', 'Venue Hours', 'Public storefront doorway only.', 'bdg_golden_cafe')
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.traveling_relics (id, name, origin_region, description, icon, current_region, stamps) VALUES
  ('rel_brass_compass', 'Brass Compass of Spiti', 'Himachal Pradesh, IN', 'Passed between hikers who clear a sunrise ridge or city overlook.', 'compass', 'Kyoto, JP', '[{"explorer_handle":"maya_trails","macro_region":"Himachal Pradesh, IN","note":"Carried through light clouds at Triund.","stamped_at_bucket":"3d ago"},{"explorer_handle":"kenji_paths","macro_region":"Kyoto, JP","note":"Left at a quiet dawn overlook above the pines.","stamped_at_bucket":"1d ago"}]'::jsonb),
  ('rel_monsoon_lantern', 'Monsoon Lantern', 'Mumbai Metropolitan, IN', 'Digital lantern marking rainy-day walks and cozy cafe stops.', 'sun', 'Lisbon, PT', '[{"explorer_handle":"leo_roams","macro_region":"Lisbon, PT","note":"Warm espresso stop right before golden hour.","stamped_at_bucket":"12h ago"}]'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO app.league_members (handle, display_name, region, points) VALUES
  ('maya_trails', 'Maya K.', 'Himachal Pradesh, IN', 680),
  ('leo_roams', 'Leo T.', 'Lisbon, PT', 510),
  ('arjun_peaks', 'Arjun R.', 'Bengaluru, IN', 420),
  ('sara_maps', 'Sara M.', 'Alps, CH', 290),
  ('kenji_paths', 'Kenji N.', 'Kyoto, JP', 180)
ON CONFLICT (handle) DO NOTHING;
