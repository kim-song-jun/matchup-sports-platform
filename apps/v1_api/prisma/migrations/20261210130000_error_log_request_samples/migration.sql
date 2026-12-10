ALTER TABLE "v1_error_logs"
  ADD COLUMN "minute_counts" JSONB NOT NULL DEFAULT '{}',
  ADD COLUMN "latest_release_sha" TEXT,
  ADD COLUMN "request_samples" JSONB NOT NULL DEFAULT '[]';

-- Each upsert supplies the new sample. PostgreSQL holds the row lock while trimming history.
CREATE FUNCTION v1_merge_error_request_samples() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT COALESCE(jsonb_agg(sample ORDER BY sample->>'at' DESC, position), '[]'::jsonb)
    INTO NEW.request_samples
    FROM (
      SELECT sample, position FROM jsonb_array_elements(NEW.request_samples || OLD.request_samples)
        WITH ORDINALITY AS samples(sample, position)
      ORDER BY sample->>'at' DESC, position LIMIT 16
    ) AS recent;
  RETURN NEW;
END;
$$;

CREATE TRIGGER v1_error_request_samples
BEFORE UPDATE OF request_samples ON v1_error_logs
FOR EACH ROW EXECUTE FUNCTION v1_merge_error_request_samples();

CREATE INDEX "v1_error_logs_request_samples_idx" ON v1_error_logs USING GIN (request_samples);

-- 5xx rows occupy one hourly bucket, so each row has at most 60 minute keys.
CREATE FUNCTION v1_count_error_minute() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  minute_key text := floor(extract(epoch FROM NEW.last_seen_at) / 60)::bigint::text;
BEGIN
  NEW.minute_counts := jsonb_set(NEW.minute_counts, ARRAY[minute_key],
    to_jsonb(coalesce((NEW.minute_counts ->> minute_key)::integer, 0) + 1));
  RETURN NEW;
END;
$$;

CREATE TRIGGER v1_error_minute_count
BEFORE INSERT OR UPDATE OF occurrence_count ON v1_error_logs
FOR EACH ROW WHEN (NEW.source = 'server' AND NEW.status_code BETWEEN 500 AND 599)
EXECUTE FUNCTION v1_count_error_minute();

-- The minute counter runs first (alphabetical trigger order). Preserve the actual event
-- minute even when an older request acquires the row lock after a newer request.
CREATE FUNCTION v1_keep_latest_error_observation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.last_seen_at > NEW.last_seen_at THEN
    NEW.last_seen_at := OLD.last_seen_at;
    NEW.latest_release_sha := OLD.latest_release_sha;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER v1_keep_latest_error_observation
BEFORE UPDATE OF last_seen_at ON v1_error_logs
FOR EACH ROW EXECUTE FUNCTION v1_keep_latest_error_observation();
