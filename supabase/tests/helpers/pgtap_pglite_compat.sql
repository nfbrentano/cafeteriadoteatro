-- ==============================================================================
-- Camada de compatibilidade pgTAP para execução local via PGlite (CAF-000138)
-- Usada EXCLUSIVAMENTE quando TEST_DATABASE_URL/DATABASE_URL não está definido
-- (no CI com PostgreSQL + postgresql-17-pgtap, a extensão oficial pgtap é usada).
-- Instalada no schema `tap` (nunca polui `public`).
-- ==============================================================================

CREATE SCHEMA IF NOT EXISTS tap;
GRANT USAGE ON SCHEMA tap TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION tap._inc_test(p_passed BOOLEAN, p_desc TEXT, p_diag TEXT DEFAULT NULL)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  v_ran INT := COALESCE(NULLIF(current_setting('tap.ran', true), ''), '0')::int + 1;
  v_failed INT := COALESCE(NULLIF(current_setting('tap.failed', true), ''), '0')::int;
  v_line TEXT;
BEGIN
  PERFORM set_config('tap.ran', v_ran::text, true);
  IF p_passed THEN
    v_line := format('ok %s%s', v_ran, CASE WHEN COALESCE(p_desc, '') <> '' THEN ' - ' || p_desc ELSE '' END);
  ELSE
    v_failed := v_failed + 1;
    PERFORM set_config('tap.failed', v_failed::text, true);
    v_line := format('not ok %s%s', v_ran, CASE WHEN COALESCE(p_desc, '') <> '' THEN ' - ' || p_desc ELSE '' END);
    IF p_diag IS NOT NULL AND p_diag <> '' THEN
      v_line := v_line || E'\n# ' || replace(p_diag, E'\n', E'\n# ');
    END IF;
  END IF;
  RETURN v_line;
END;
$$;

CREATE OR REPLACE FUNCTION tap._norm_type(p_type TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_type IS NULL THEN ''
    ELSE lower(
      regexp_replace(
        trim(both from regexp_replace(p_type, '\s+', ' ', 'g')),
        '^public\.', ''
      )
    )
  END;
$$;

CREATE OR REPLACE FUNCTION tap._canonical_type(p_type TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v TEXT := tap._norm_type(p_type);
BEGIN
  IF v = '' THEN RETURN ''; END IF;
  BEGIN
    RETURN lower(format_type(v::regtype, NULL));
  EXCEPTION WHEN OTHERS THEN
    RETURN CASE v
      WHEN 'int' THEN 'integer'
      WHEN 'int4' THEN 'integer'
      WHEN 'int8' THEN 'bigint'
      WHEN 'int2' THEN 'smallint'
      WHEN 'bool' THEN 'boolean'
      WHEN 'timestamptz' THEN 'timestamp with time zone'
      WHEN 'varchar' THEN 'character varying'
      ELSE v
    END;
  END;
END;
$$;

CREATE OR REPLACE FUNCTION tap.plan(p_plan INT)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM set_config('tap.plan', p_plan::text, true);
  PERFORM set_config('tap.ran', '0', true);
  PERFORM set_config('tap.failed', '0', true);
  RETURN format('1..%s', p_plan);
END;
$$;

CREATE OR REPLACE FUNCTION tap.finish()
RETURNS SETOF TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  v_plan INT := COALESCE(NULLIF(current_setting('tap.plan', true), ''), '0')::int;
  v_ran INT := COALESCE(NULLIF(current_setting('tap.ran', true), ''), '0')::int;
  v_failed INT := COALESCE(NULLIF(current_setting('tap.failed', true), ''), '0')::int;
BEGIN
  IF v_plan > 0 AND v_ran <> v_plan THEN
    RETURN NEXT format('# Looks like you planned %s tests but ran %s.', v_plan, v_ran);
  END IF;
  IF v_failed > 0 THEN
    RETURN NEXT format('# Looks like you failed %s test%s of %s.', v_failed, CASE WHEN v_failed = 1 THEN '' ELSE 's' END, v_ran);
  END IF;
  RETURN;
END;
$$;

CREATE OR REPLACE FUNCTION tap.ok(p_test BOOLEAN, p_desc TEXT DEFAULT '')
RETURNS TEXT
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN tap._inc_test(COALESCE(p_test, false), p_desc,
    CASE WHEN NOT COALESCE(p_test, false) THEN format('Failed test %s', COALESCE(p_desc, '')) ELSE NULL END);
END;
$$;

CREATE OR REPLACE FUNCTION tap.is(p_have ANYELEMENT, p_want ANYELEMENT, p_desc TEXT DEFAULT '')
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  v_ok BOOLEAN := (p_have IS NOT DISTINCT FROM p_want);
BEGIN
  RETURN tap._inc_test(
    v_ok,
    p_desc,
    CASE WHEN NOT v_ok THEN format('        have: %s%s        want: %s', COALESCE(p_have::text, 'NULL'), E'\n', COALESCE(p_want::text, 'NULL')) ELSE NULL END
  );
END;
$$;

CREATE OR REPLACE FUNCTION tap.has_table(p_schema NAME, p_table NAME, p_desc TEXT DEFAULT '')
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT tap._inc_test(
    EXISTS (
      SELECT 1 FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = p_schema AND c.relname = p_table AND c.relkind IN ('r', 'p')
    ),
    COALESCE(NULLIF(p_desc, ''), format('Table %I.%I should exist', p_schema, p_table)),
    format('Table %I.%I does not exist', p_schema, p_table)
  );
$$;

CREATE OR REPLACE FUNCTION tap.has_view(p_schema NAME, p_view NAME, p_desc TEXT DEFAULT '')
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT tap._inc_test(
    EXISTS (
      SELECT 1 FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = p_schema AND c.relname = p_view AND c.relkind IN ('v', 'm')
    ),
    COALESCE(NULLIF(p_desc, ''), format('View %I.%I should exist', p_schema, p_view)),
    format('View %I.%I does not exist', p_schema, p_view)
  );
$$;

CREATE OR REPLACE FUNCTION tap.has_column(p_schema NAME, p_table NAME, p_col NAME, p_desc TEXT DEFAULT '')
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT tap._inc_test(
    EXISTS (
      SELECT 1 FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = p_schema AND c.relname = p_table AND a.attname = p_col
        AND a.attnum > 0 AND NOT a.attisdropped
    ),
    COALESCE(NULLIF(p_desc, ''), format('Column %I.%I.%I should exist', p_schema, p_table, p_col)),
    format('Column %I.%I.%I does not exist', p_schema, p_table, p_col)
  );
$$;

CREATE OR REPLACE FUNCTION tap.columns_are(p_schema NAME, p_table NAME, p_want TEXT[], p_desc TEXT DEFAULT '')
RETURNS TEXT
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_have TEXT[];
  v_want_sorted TEXT[];
  v_ok BOOLEAN;
BEGIN
  SELECT COALESCE(array_agg(a.attname::text ORDER BY a.attname), ARRAY[]::text[])
  INTO v_have
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = p_schema AND c.relname = p_table
    AND a.attnum > 0 AND NOT a.attisdropped;

  SELECT COALESCE(array_agg(x ORDER BY x), ARRAY[]::text[]) INTO v_want_sorted
  FROM unnest(COALESCE(p_want, ARRAY[]::text[])) x;

  v_ok := (v_have = v_want_sorted);
  RETURN tap._inc_test(
    v_ok,
    COALESCE(NULLIF(p_desc, ''), format('Table %I.%I should have the right columns', p_schema, p_table)),
    CASE WHEN NOT v_ok THEN format('        have: %s%s        want: %s', v_have::text, E'\n', v_want_sorted::text) ELSE NULL END
  );
END;
$$;

CREATE OR REPLACE FUNCTION tap.col_type_is(p_schema NAME, p_table NAME, p_col NAME, p_want TEXT, p_desc TEXT DEFAULT '')
RETURNS TEXT
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_have TEXT;
  v_want TEXT := tap._canonical_type(p_want);
  v_ok BOOLEAN;
BEGIN
  SELECT lower(format_type(a.atttypid, a.atttypmod))
  INTO v_have
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = p_schema AND c.relname = p_table AND a.attname = p_col
    AND a.attnum > 0 AND NOT a.attisdropped;

  v_ok := (v_have IS NOT NULL AND tap._canonical_type(v_have) = v_want);
  RETURN tap._inc_test(
    v_ok,
    COALESCE(NULLIF(p_desc, ''), format('Column %I.%I.%I should be type %s', p_schema, p_table, p_col, p_want)),
    CASE WHEN NOT v_ok THEN format('        have: %s%s        want: %s', COALESCE(v_have, 'MISSING'), E'\n', v_want) ELSE NULL END
  );
END;
$$;

CREATE OR REPLACE FUNCTION tap.has_function(p_schema NAME, p_func NAME, p_desc TEXT DEFAULT '')
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT tap._inc_test(
    EXISTS (
      SELECT 1 FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = p_schema AND p.proname = p_func
    ),
    COALESCE(NULLIF(p_desc, ''), format('Function %I.%I should exist', p_schema, p_func)),
    format('Function %I.%I does not exist', p_schema, p_func)
  );
$$;

CREATE OR REPLACE FUNCTION tap.has_function(p_schema NAME, p_func NAME, p_args TEXT[], p_desc TEXT DEFAULT '')
RETURNS TEXT
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_want TEXT[];
  v_found BOOLEAN;
BEGIN
  SELECT COALESCE(array_agg(tap._canonical_type(a)), ARRAY[]::text[])
  INTO v_want
  FROM unnest(COALESCE(p_args, ARRAY[]::text[])) a;

  SELECT EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = p_schema
      AND p.proname = p_func
      AND COALESCE((
        SELECT array_agg(tap._canonical_type(format_type(oid_arg, NULL)) ORDER BY ord)
        FROM unnest(p.proargtypes) WITH ORDINALITY AS t(oid_arg, ord)
      ), ARRAY[]::text[]) = v_want
  ) INTO v_found;

  RETURN tap._inc_test(
    v_found,
    COALESCE(NULLIF(p_desc, ''), format('Function %I.%I(%s) should exist', p_schema, p_func, array_to_string(v_want, ', '))),
    format('Function %I.%I(%s) does not exist', p_schema, p_func, array_to_string(v_want, ', '))
  );
END;
$$;

CREATE OR REPLACE FUNCTION tap.has_trigger(p_schema NAME, p_table NAME, p_trigger NAME, p_desc TEXT DEFAULT '')
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT tap._inc_test(
    EXISTS (
      SELECT 1 FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = p_schema AND c.relname = p_table AND t.tgname = p_trigger
        AND NOT t.tgisinternal
    ),
    COALESCE(NULLIF(p_desc, ''), format('Trigger %I on %I.%I should exist', p_trigger, p_schema, p_table)),
    format('Trigger %I on %I.%I does not exist', p_trigger, p_schema, p_table)
  );
$$;

CREATE OR REPLACE FUNCTION tap.has_index(p_schema NAME, p_table NAME, p_index NAME, p_cols TEXT[], p_desc TEXT DEFAULT '')
RETURNS TEXT
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_have TEXT[];
  v_found BOOLEAN := false;
BEGIN
  SELECT array_agg(a.attname::text ORDER BY k.ord)
  INTO v_have
  FROM pg_index i
  JOIN pg_class tc ON tc.oid = i.indrelid
  JOIN pg_class ic ON ic.oid = i.indexrelid
  JOIN pg_namespace n ON n.oid = tc.relnamespace
  JOIN unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord) ON true
  JOIN pg_attribute a ON a.attrelid = tc.oid AND a.attnum = k.attnum
  WHERE n.nspname = p_schema AND tc.relname = p_table AND ic.relname = p_index;

  v_found := (v_have IS NOT NULL AND v_have = p_cols);
  RETURN tap._inc_test(
    v_found,
    COALESCE(NULLIF(p_desc, ''), format('Index %I on %I.%I should exist', p_index, p_schema, p_table)),
    CASE WHEN NOT v_found THEN format('        have: %s%s        want: %s', COALESCE(v_have::text, 'MISSING'), E'\n', p_cols::text) ELSE NULL END
  );
END;
$$;

CREATE OR REPLACE FUNCTION tap.throws_ok(p_sql TEXT, p_errcode CHAR(5), p_errmsg TEXT, p_desc TEXT DEFAULT '')
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  v_state TEXT;
  v_msg TEXT;
  v_ok BOOLEAN := false;
  v_diag TEXT := NULL;
BEGIN
  BEGIN
    EXECUTE p_sql;
    RETURN tap._inc_test(false, p_desc, '    No exception was thrown');
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    v_ok := (p_errcode IS NULL OR v_state = p_errcode)
        AND (p_errmsg IS NULL OR v_msg = p_errmsg);
    IF NOT v_ok THEN
      v_diag := format('      caught: %s: %s%s      wanted: %s: %s',
        v_state, v_msg, E'\n', COALESCE(p_errcode, 'any'), COALESCE(p_errmsg, 'any'));
    END IF;
    RETURN tap._inc_test(v_ok, p_desc, v_diag);
  END;
END;
$$;

CREATE OR REPLACE FUNCTION tap.throws_ok(p_sql TEXT, p_errmsg TEXT, p_desc TEXT DEFAULT '')
RETURNS TEXT
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN tap.throws_ok(p_sql, NULL::char(5), p_errmsg, p_desc);
END;
$$;

CREATE OR REPLACE FUNCTION tap.lives_ok(p_sql TEXT, p_desc TEXT DEFAULT '')
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  v_state TEXT;
  v_msg TEXT;
BEGIN
  BEGIN
    EXECUTE p_sql;
    RETURN tap._inc_test(true, p_desc, NULL);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
    RETURN tap._inc_test(false, p_desc, format('    died: %s: %s', v_state, v_msg));
  END;
END;
$$;

CREATE OR REPLACE FUNCTION tap.isnt_empty(p_sql TEXT, p_desc TEXT DEFAULT '')
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  v_has_rows BOOLEAN := false;
  v_clean_sql TEXT := regexp_replace(trim(p_sql), ';+\s*$', '');
BEGIN
  EXECUTE format('SELECT EXISTS (%s)', v_clean_sql) INTO v_has_rows;
  RETURN tap._inc_test(
    COALESCE(v_has_rows, false),
    COALESCE(NULLIF(p_desc, ''), 'Query should return at least one row'),
    CASE WHEN NOT COALESCE(v_has_rows, false) THEN '    Query returned no rows' ELSE NULL END
  );
END;
$$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA tap TO anon, authenticated, service_role;
