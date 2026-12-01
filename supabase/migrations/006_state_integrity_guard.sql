-- v1.7 defense-in-depth. Run once after 001-005. All logic here is server-side.
-- STATUS 2026-12-02: NOT applied to production. The alias-qualified COALESCE typo was fixed: it
-- installed cleanly but made every save fail at runtime. The planned normalized tables
-- will replace this whole-JSON check, so apply it only after testing in a staging project.
-- Not a substitute for normalized booking/membership tables and scoped RLS.
-- Before applying to a database with real records, run in staging and inspect any rejected legacy rows.

CREATE OR REPLACE FUNCTION public.aesthetic_validate_shop_state_v17()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  r jsonb;
  c jsonb;
  p jsonb;
  rdate text;
  rtime text;
  duration numeric;
  from_min integer;
BEGIN
  IF jsonb_typeof(NEW.data) IS DISTINCT FROM 'object'
     OR jsonb_typeof(NEW.data->'customers') IS DISTINCT FROM 'array'
     OR jsonb_typeof(NEW.data->'reservations') IS DISTINCT FROM 'array'
  THEN RAISE EXCEPTION 'invalid_state_payload' USING errcode = '23514'; END IF;

  FOR r IN SELECT value FROM jsonb_array_elements(NEW.data->'reservations') LOOP
    IF COALESCE(r->>'id','')='' THEN RAISE EXCEPTION 'reservation_id_required' USING errcode = '23514'; END IF;
    IF COALESCE((r->>'archived')::boolean,false) OR r->>'status' IN ('NO_SHOW','CANCELLED') THEN CONTINUE; END IF;
    IF COALESCE(r->>'status','') NOT IN ('CONFIRMED','ARRIVED','IN_SERVICE','COMPLETED')
       OR COALESCE(r->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       OR COALESCE(r->>'time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
       OR jsonb_typeof(r->'minutes') IS DISTINCT FROM 'number'
       OR COALESCE(r->>'staff','')='' OR COALESCE(r->>'room','')=''
       OR COALESCE(r->>'cid','')=''
    THEN RAISE EXCEPTION 'invalid_reservation_state' USING errcode = '23514'; END IF;
    rtime := r->>'time';
    from_min := left(rtime,2)::int*60 + right(rtime,2)::int;
    duration := (r->>'minutes')::numeric;
    IF from_min < 540 OR from_min%15<>0 OR duration < 15 OR duration > 720
       OR duration%15<>0 OR from_min+duration > 1260
    THEN RAISE EXCEPTION 'invalid_reservation_slot' USING errcode = '23514'; END IF;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.data->'customers') cc
                   WHERE cc->>'id'=r->>'cid')
    THEN RAISE EXCEPTION 'reservation_customer_missing' USING errcode = '23514'; END IF;
  END LOOP;

  IF (SELECT count(*) FROM jsonb_array_elements(NEW.data->'reservations')) >
     (SELECT count(DISTINCT item->>'id') FROM jsonb_array_elements(NEW.data->'reservations') item)
  THEN RAISE EXCEPTION 'duplicate_reservation_id' USING errcode = '23514'; END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(NEW.data->'reservations') WITH ORDINALITY a(r,idx)
    JOIN jsonb_array_elements(NEW.data->'reservations') WITH ORDINALITY b(r,idx)
      ON a.idx < b.idx
    WHERE NOT COALESCE((a.r->>'archived')::boolean,false)
      AND NOT COALESCE((b.r->>'archived')::boolean,false)
      AND COALESCE(a.r->>'status','') NOT IN ('NO_SHOW','CANCELLED')
      AND COALESCE(b.r->>'status','') NOT IN ('NO_SHOW','CANCELLED')
      AND a.r->>'date' = b.r->>'date'
      AND ((a.r->>'staff'=b.r->>'staff') OR (a.r->>'room'=b.r->>'room'))
      AND (left(a.r->>'time',2)::int*60+right(a.r->>'time',2)::int) <
          (left(b.r->>'time',2)::int*60+right(b.r->>'time',2)::int)+(b.r->>'minutes')::numeric
      AND (left(b.r->>'time',2)::int*60+right(b.r->>'time',2)::int) <
          (left(a.r->>'time',2)::int*60+right(a.r->>'time',2)::int)+(a.r->>'minutes')::numeric
  ) THEN RAISE EXCEPTION 'reservation_conflict' USING errcode = '23514'; END IF;

  FOR c IN SELECT value FROM jsonb_array_elements(NEW.data->'customers') LOOP
    IF c->'membership' IS NOT NULL AND jsonb_typeof(c->'membership')='object' THEN
      IF jsonb_typeof(c->'membership'->'used') IS DISTINCT FROM 'number'
         OR jsonb_typeof(c->'membership'->'total') IS DISTINCT FROM 'number'
         OR (c->'membership'->>'used')::numeric < 0
         OR (c->'membership'->>'total')::numeric <= 0
         OR (c->'membership'->>'used')::numeric > (c->'membership'->>'total')::numeric
         OR (c->'membership'->>'used')::numeric % 1 <> 0
         OR (c->'membership'->>'total')::numeric % 1 <> 0
      THEN RAISE EXCEPTION 'invalid_membership_balance' USING errcode = '23514'; END IF;
    END IF;
  END LOOP;
  IF NEW.data ? 'payments' AND jsonb_typeof(NEW.data->'payments')='array' THEN
    FOR p IN SELECT value FROM jsonb_array_elements(NEW.data->'payments') LOOP
      IF jsonb_typeof(p->'amount') IS DISTINCT FROM 'number'
         OR (p->>'amount')::numeric < 0 OR (p->>'amount')::numeric%1<>0
      THEN RAISE EXCEPTION 'invalid_payment_amount' USING errcode = '23514'; END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END;$$;

REVOKE ALL ON FUNCTION public.aesthetic_validate_shop_state_v17() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS aesthetic_validate_shop_state_v17 ON public.shop_states;
CREATE TRIGGER aesthetic_validate_shop_state_v17
  BEFORE INSERT OR UPDATE OF data ON public.shop_states
  FOR EACH ROW EXECUTE FUNCTION public.aesthetic_validate_shop_state_v17();
