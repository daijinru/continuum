-- Optional, per-invocation details. Older calls only have a total.
ALTER TABLE model_calls ADD COLUMN input_tokens INTEGER;
ALTER TABLE model_calls ADD COLUMN output_tokens INTEGER;
ALTER TABLE model_calls ADD COLUMN cached_input INTEGER;
