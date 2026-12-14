-- Song keys (docs/roadmap/SONG_KEYS.md).
--
-- The key each song was played in at a service, so the library can show the
-- key a team usually plays it in ("usual key") and where it's been played
-- ("Played in G x6 · A x2"). Written at the service start from the item's
-- service key, or the chart's written key when it has none. NULL: not known
-- (a service logged before this column, or by an older client).
ALTER TABLE service_songs ADD COLUMN song_key TEXT;

-- Keys that work for the people who lead the song, low to high: "G-Bb", or
-- one key on its own ("A"). Empty or NULL: not set.
ALTER TABLE songs ADD COLUMN key_range TEXT;

-- What history survives: a service's setlist that still holds the song with
-- a key. Setlists get reused and edited, so this is partial, but better than
-- starting with none.
UPDATE service_songs SET song_key = (
  SELECT i.song_key FROM setlist_items i JOIN services s ON s.setlist_id = i.setlist_id
  WHERE s.id = service_songs.service_id AND i.song_id = service_songs.song_id
    AND i.song_key IS NOT NULL AND TRIM(i.song_key) <> ''
  ORDER BY i.position LIMIT 1
) WHERE song_key IS NULL;
