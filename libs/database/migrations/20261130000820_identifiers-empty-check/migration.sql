-- Identity numbers become each institute's own rows in the next migration, which adds a
-- required institute column. A row written before that names no institute, so it cannot be
-- carried over: stop here and say so, instead of failing later on the new column.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "user_identifiers") THEN
    RAISE EXCEPTION 'user_identifiers holds rows that name no institute'
      USING HINT = 'Give each row its institute or remove it, then run the migrations again.';
  END IF;
END
$$;
