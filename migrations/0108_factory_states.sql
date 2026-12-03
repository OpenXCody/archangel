-- 0108: eighteen factories filed under the state across a river or a line from the one their town is in.
--
-- Each one's town and point agree (Morrisville and Fairless Hills are in Bucks County, PA; South Sioux City in
-- Dakota County, NE; West Memphis and Blytheville in Arkansas; Iron Mountain in Michigan; Keokuk in Iowa; Duluth
-- in Minnesota; Pearlington in Mississippi; Penns Grove in New Jersey): the stored state was the registry's slip,
-- found by scripts/geo/assign-keys.mjs, which leaves a factory without a county while its point and state
-- disagree. A factory still filed as it was is moved to its town's state; one an admin or a load changed since
-- is left. Each move is a line in load_log (load 'factory-states'). Applied twice, it changes nothing.
-- Run assign-keys afterwards to give the eighteen their counties.

WITH fix(id, was, now) AS (VALUES
  ('5020b974-0437-4c58-b36a-12da4c41aa11'::uuid, 'NJ', 'PA'),
  ('1517ef40-6515-4f03-92cb-f34655e0ad35'::uuid, 'NJ', 'PA'),
  ('052b2c9a-4359-4b5c-a9c8-249a14f0e092'::uuid, 'NJ', 'PA'),
  ('6ea8f61f-ee44-4028-8cd3-b76e24580e9e'::uuid, 'TN', 'AR'),
  ('67427a59-f698-4e02-a8e3-d21e8f175ed8'::uuid, 'NJ', 'PA'),
  ('9058fdf3-7bb1-4d86-aad4-1a9160d328d1'::uuid, 'NJ', 'PA'),
  ('33661b60-2cb2-447c-b707-022f77f1bf97'::uuid, 'LA', 'MS'),
  ('97b8e824-0a37-4175-aea8-1bab5cf2cb16'::uuid, 'WI', 'MN'),
  ('0cdd639b-ee68-4719-9764-4daad7ef56d0'::uuid, 'IA', 'NE'),
  ('53ea2363-da7b-4ed2-ad48-ec6469b589e4'::uuid, 'TN', 'AR'),
  ('c386d36e-cf9c-4e94-b4d2-6c05a04c92f1'::uuid, 'DE', 'NJ'),
  ('446ec6f9-e9fd-47f4-83dc-0fb080937160'::uuid, 'IA', 'NE'),
  ('4ec34019-f4ff-42d2-87c2-631a86d9c3ef'::uuid, 'NJ', 'PA'),
  ('8db6b98b-6bae-4201-8e96-dd67b193c6f1'::uuid, 'TN', 'AR'),
  ('a1a597ab-ccae-42b7-a31d-b441a1fc6dd0'::uuid, 'IA', 'NE'),
  ('19647337-82dd-4f07-8378-725ac7156057'::uuid, 'IL', 'IA'),
  ('674fc5aa-7495-499b-aab4-e8aee240b9b8'::uuid, 'WI', 'MI'),
  ('d356483d-dc37-4075-95c7-b504b59ba162'::uuid, 'WI', 'MI')
), moved AS (
  UPDATE factories f SET state = fix.now, updated_at = now()
  FROM fix WHERE f.id = fix.id AND f.state = fix.was
  RETURNING f.id, f.name, fix.was, fix.now
)
INSERT INTO load_log (load, kind, action, look, plant, detail, entity_id, evidence)
SELECT 'factory-states', 'factory', 'state corrected', false, moved.name,
       moved.was || ' -> ' || moved.now || ': its town and its point are in ' || moved.now, moved.id,
       jsonb_build_object('was', moved.was, 'now', moved.now)
FROM moved;
