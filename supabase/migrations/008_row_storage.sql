-- 008: row storage (Phase 3 of docs/ROADMAP_KO.md)
--
-- Until now each shop's business data was one JSONB document in shop_states, saved whole on
-- every click with a single revision check. That caps a shop at 2 MB, blocks the second device
-- on any concurrent edit, cannot stop a membership pass from being deducted twice, and cannot
-- record who looked at which customer.
--
-- This migration stores the data as rows instead:
--   customers, reservations, treatments, membership_passes, membership_ledger, payments
--     typed tables for the records that carry money, bookings or personal data;
--   shop_records
--     everything else (consultations, waitlist, inventory, settings, ...), one row per record;
--   audit_events, access_logs, applied_ops
--     who changed what, who loaded what, and idempotency for retried saves.
--
-- Access rules:
--   * No table here is readable or writable through the REST API. Clients use two functions:
--     ongeol_pull(shop, since)            -> rows changed after `since`, and an access log entry
--     ongeol_apply(shop, op_id, changes)  -> an atomic batch of row writes with per-row versions
--   * Every write batch takes the shop row lock and gets the next shops.change_seq. Batches for
--     one shop therefore run one at a time, and seq order equals commit order (the pull relies
--     on this to never miss a row).
--   * Money and ledger rules live in triggers, so they hold for every write path:
--     ledger rows are append-only, a pass can never go below zero, a treatment can be completed
--     once per reservation, payments and passes cannot be edited after the fact (only voided or
--     closed), and a reservation cannot overlap another one for the same staff member or room.
--
-- Cut-over is per shop: shops.storage_mode moves from 'document' to 'rows' through
-- ongeol_migrate_to_rows(). After that the legacy ongeol_save_state() refuses to write, so a
-- stale browser tab cannot silently save into the retired document.
--
-- Error codes: every refusal uses an SQLSTATE that PostgREST answers with 4xx (P0001 -> 400,
-- 23xxx -> 400/409, 42501 -> 403). Classes 40/55/P0-other become HTTP 500, which the app treats as
-- a connection problem and retries, so they must not be used for refusals.
--
-- Tested locally with PGlite: tests/db/test_row_storage.mjs.

alter table public.shops add column if not exists storage_mode text not null default 'document';
alter table public.shops drop constraint if exists shops_storage_mode_check;
alter table public.shops add constraint shops_storage_mode_check check (storage_mode in ('document', 'rows'));
alter table public.shops add column if not exists change_seq bigint not null default 0;

-- ---------------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------------

create table if not exists public.customers (
  shop_id uuid not null references public.shops(id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  phone text not null check (char_length(phone) <= 40),
  extra jsonb not null check (jsonb_typeof(extra) = 'object'),
  version integer not null default 1,
  seq bigint not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  deleted_at timestamptz,
  primary key (shop_id, id)
);

create table if not exists public.reservations (
  shop_id uuid not null references public.shops(id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  customer_id text not null,
  date date not null,
  start_time text not null check (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  start_min integer not null default 0, -- derived from start_time by trigger
  minutes integer not null check (minutes between 1 and 1440),
  service text not null check (char_length(service) <= 100),
  staff text not null check (char_length(staff) <= 80),
  room text not null check (char_length(room) <= 80),
  status text not null check (status in ('CONFIRMED', 'ARRIVED', 'IN_SERVICE', 'COMPLETED', 'CANCELLED', 'NO_SHOW')),
  archived boolean not null,
  extra jsonb not null check (jsonb_typeof(extra) = 'object'),
  version integer not null default 1,
  seq bigint not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  deleted_at timestamptz,
  primary key (shop_id, id),
  foreign key (shop_id, customer_id) references public.customers(shop_id, id) deferrable initially deferred
);
create index if not exists reservations_day_idx on public.reservations(shop_id, date);

create table if not exists public.membership_passes (
  shop_id uuid not null references public.shops(id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  customer_id text not null,
  name text not null check (char_length(btrim(name)) between 1 and 100),
  kind text not null check (kind in ('COUNT', 'AMOUNT')),
  total_count integer check (total_count between 1 and 10000),
  total_amount integer check (total_amount between 1 and 1000000000),
  paid_amount integer not null check (paid_amount between 0 and 1000000000),
  bonus_amount integer not null check (bonus_amount between 0 and 1000000000),
  sold_on date not null,
  expires_on date,
  status text not null check (status in ('ACTIVE', 'REFUNDED', 'CANCELLED')),
  extra jsonb not null check (jsonb_typeof(extra) = 'object'),
  version integer not null default 1,
  seq bigint not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  deleted_at timestamptz,
  primary key (shop_id, id),
  foreign key (shop_id, customer_id) references public.customers(shop_id, id) deferrable initially deferred,
  check ((kind = 'COUNT' and total_count is not null and total_amount is null)
      or (kind = 'AMOUNT' and total_amount is not null and total_count is null))
);

create table if not exists public.treatments (
  shop_id uuid not null references public.shops(id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  reservation_id text not null,
  customer_id text not null,
  date date not null,
  service text not null check (char_length(service) <= 100),
  staff text not null check (char_length(staff) <= 80),
  pay_type text not null check (pay_type in ('membership', 'NONE', 'CARD', 'CASH', 'TRANSFER')),
  amount integer not null check (amount between 0 and 1000000000),
  pass_id text,
  voided boolean not null,
  extra jsonb not null check (jsonb_typeof(extra) = 'object'),
  version integer not null default 1,
  seq bigint not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  deleted_at timestamptz,
  primary key (shop_id, id),
  foreign key (shop_id, reservation_id) references public.reservations(shop_id, id) deferrable initially deferred,
  foreign key (shop_id, customer_id) references public.customers(shop_id, id) deferrable initially deferred,
  foreign key (shop_id, pass_id) references public.membership_passes(shop_id, id) deferrable initially deferred,
  check ((pay_type = 'membership') = (pass_id is not null))
);
create unique index if not exists treatments_one_active_per_reservation
  on public.treatments(shop_id, reservation_id) where not voided;

create table if not exists public.membership_ledger (
  shop_id uuid not null references public.shops(id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  pass_id text not null,
  customer_id text not null,
  type text not null check (type in ('ISSUE', 'CONSUME', 'REVERSAL', 'ADJUST', 'REFUND', 'EXPIRE')),
  count_delta integer not null check (count_delta between -10000 and 10000),
  amount_delta integer not null check (amount_delta between -1000000000 and 1000000000),
  treatment_id text,
  reservation_id text,
  reverses_id text,
  date date not null,
  extra jsonb not null check (jsonb_typeof(extra) = 'object'),
  version integer not null default 1,
  seq bigint not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  deleted_at timestamptz,
  primary key (shop_id, id),
  foreign key (shop_id, pass_id) references public.membership_passes(shop_id, id) deferrable initially deferred,
  foreign key (shop_id, customer_id) references public.customers(shop_id, id) deferrable initially deferred,
  foreign key (shop_id, treatment_id) references public.treatments(shop_id, id) deferrable initially deferred,
  foreign key (shop_id, reverses_id) references public.membership_ledger(shop_id, id) deferrable initially deferred,
  check ((type = 'CONSUME') = (treatment_id is not null) or type = 'REVERSAL'),
  check ((type = 'REVERSAL') = (reverses_id is not null))
);
create unique index if not exists membership_ledger_one_issue on public.membership_ledger(shop_id, pass_id) where type = 'ISSUE';
create unique index if not exists membership_ledger_one_consume on public.membership_ledger(shop_id, treatment_id) where type = 'CONSUME';
create unique index if not exists membership_ledger_one_reversal on public.membership_ledger(shop_id, reverses_id) where reverses_id is not null;

create table if not exists public.payments (
  shop_id uuid not null references public.shops(id) on delete cascade,
  id text not null check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  customer_id text,
  amount integer not null check (amount between 0 and 1000000000),
  method text not null check (method in ('CARD', 'CASH', 'TRANSFER', 'GIFT', 'OTHER')),
  reservation_id text,
  pass_id text,
  date date not null,
  voided boolean not null,
  extra jsonb not null check (jsonb_typeof(extra) = 'object'),
  version integer not null default 1,
  seq bigint not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  deleted_at timestamptz,
  primary key (shop_id, id),
  foreign key (shop_id, customer_id) references public.customers(shop_id, id) deferrable initially deferred,
  foreign key (shop_id, reservation_id) references public.reservations(shop_id, id) deferrable initially deferred,
  foreign key (shop_id, pass_id) references public.membership_passes(shop_id, id) deferrable initially deferred
);

create table if not exists public.shop_records (
  shop_id uuid not null references public.shops(id) on delete cascade,
  kind text not null check (kind in (
    'consultations', 'followups', 'waitlist', 'inventory', 'staffShifts', 'shopTasks', 'messageQueue',
    'messageDrafts', 'campaigns', 'intakeForms', 'consents', 'photos', 'snapshots', 'services',
    'hygieneTasks', 'settings')),
  id text not null check (id ~ '^[A-Za-z0-9_-]{1,64}$'),
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  version integer not null default 1,
  seq bigint not null,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  deleted_at timestamptz,
  primary key (shop_id, kind, id)
);

create index if not exists customers_seq_idx on public.customers(shop_id, seq);
create index if not exists reservations_seq_idx on public.reservations(shop_id, seq);
create index if not exists membership_passes_seq_idx on public.membership_passes(shop_id, seq);
create index if not exists treatments_seq_idx on public.treatments(shop_id, seq);
create index if not exists membership_ledger_seq_idx on public.membership_ledger(shop_id, seq);
create index if not exists payments_seq_idx on public.payments(shop_id, seq);
create index if not exists shop_records_seq_idx on public.shop_records(shop_id, seq);
create index if not exists membership_ledger_pass_idx on public.membership_ledger(shop_id, pass_id);

-- Who changed what. Values of customer fields are not copied here (only field names), so this
-- log does not become a second copy of personal data. Money rows keep their amounts.
create table if not exists public.audit_events (
  id bigint generated always as identity primary key,
  shop_id uuid not null references public.shops(id) on delete cascade,
  at timestamptz not null default now(),
  actor uuid,
  op_id uuid,
  table_name text not null,
  row_id text not null,
  action text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  changed text[] not null default '{}',
  detail jsonb not null default '{}'::jsonb
);
create index if not exists audit_events_shop_idx on public.audit_events(shop_id, at desc);

-- Who loaded customer data, and when (개인정보 접속기록). Kept for at least 2 years.
create table if not exists public.access_logs (
  id bigint generated always as identity primary key,
  shop_id uuid not null references public.shops(id) on delete cascade,
  at timestamptz not null default now(),
  user_id uuid not null,
  action text not null check (char_length(action) between 1 and 40),
  detail jsonb not null default '{}'::jsonb
);
create index if not exists access_logs_shop_idx on public.access_logs(shop_id, at desc);

-- A save that reached the server but whose answer was lost is retried with the same op id;
-- the server then returns the stored result instead of applying it twice.
create table if not exists public.applied_ops (
  shop_id uuid not null references public.shops(id) on delete cascade,
  op_id uuid not null,
  user_id uuid not null,
  applied_at timestamptz not null default now(),
  result jsonb not null,
  primary key (shop_id, op_id)
);

do $$
declare t text;
begin
  foreach t in array array['customers', 'reservations', 'membership_passes', 'treatments', 'membership_ledger',
                           'payments', 'shop_records', 'audit_events', 'access_logs', 'applied_ops'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Integrity triggers
-- ---------------------------------------------------------------------------------------------

create or replace function public.ongeol__reservation_guard()
returns trigger language plpgsql set search_path = '' as $$
declare v_conflict text;
begin
  new.start_min := substr(new.start_time, 1, 2)::integer * 60 + substr(new.start_time, 4, 2)::integer;
  if new.start_min + new.minutes > 1440 then
    raise exception 'reservation_crosses_midnight' using errcode = '23514', detail = new.id;
  end if;
  if new.deleted_at is not null or new.archived or new.status in ('CANCELLED', 'NO_SHOW') then
    return new;
  end if;
  select r.id into v_conflict from public.reservations r
   where r.shop_id = new.shop_id and r.date = new.date and r.id <> new.id
     and r.deleted_at is null and not r.archived and r.status not in ('CANCELLED', 'NO_SHOW')
     and r.start_min < new.start_min + new.minutes and new.start_min < r.start_min + r.minutes
     and ((new.staff <> '' and r.staff = new.staff) or (new.room <> '' and r.room = new.room))
   limit 1;
  if v_conflict is not null then
    raise exception 'reservation_conflict' using errcode = '23P01', detail = new.id || ':' || v_conflict;
  end if;
  return new;
end $$;
drop trigger if exists ongeol_reservation_guard on public.reservations;
create trigger ongeol_reservation_guard before insert or update on public.reservations
  for each row execute function public.ongeol__reservation_guard();

-- Money records are never edited in place. A treatment or payment can only be voided, a pass
-- can only change its name, expiry, status or notes, and nothing here can be deleted.
create or replace function public.ongeol__money_guard()
returns trigger language plpgsql set search_path = '' as $$
declare v_old jsonb; v_new jsonb; v_allowed text[];
begin
  if tg_op = 'DELETE' then
    raise exception 'money_records_cannot_be_deleted' using errcode = '23514', detail = tg_table_name || ':' || old.id;
  end if;
  if new.deleted_at is not null then
    raise exception 'money_records_cannot_be_deleted' using errcode = '23514', detail = tg_table_name || ':' || new.id;
  end if;
  v_allowed := case tg_table_name
    when 'treatments' then array['voided', 'extra']
    when 'payments' then array['voided', 'extra']
    when 'membership_passes' then array['name', 'expires_on', 'status', 'extra']
    when 'membership_ledger' then array['extra']
  end || array['version', 'seq', 'updated_at', 'updated_by', 'deleted_at'];
  v_old := to_jsonb(old);
  v_new := to_jsonb(new);
  if exists (select 1 from jsonb_object_keys(v_new) k
             where not k = any(v_allowed) and v_new -> k is distinct from v_old -> k) then
    raise exception 'money_record_is_immutable' using errcode = '23514', detail = tg_table_name || ':' || new.id;
  end if;
  if (v_old ->> 'voided')::boolean and not (v_new ->> 'voided')::boolean then
    raise exception 'void_cannot_be_undone' using errcode = '23514', detail = tg_table_name || ':' || new.id;
  end if;
  return new;
end $$;
do $$
declare t text;
begin
  foreach t in array array['treatments', 'payments', 'membership_passes', 'membership_ledger'] loop
    execute format('drop trigger if exists ongeol_money_guard on public.%I', t);
    execute format('create trigger ongeol_money_guard before update or delete on public.%I
                    for each row execute function public.ongeol__money_guard()', t);
  end loop;
end $$;

-- Ledger rules, checked as each row is written. Writes for a shop are serialized by the shop row
-- lock in ongeol_apply, so the balance read here cannot race with another batch.
create or replace function public.ongeol__ledger_guard()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_pass public.membership_passes%rowtype;
  v_orig public.membership_ledger%rowtype;
  v_count bigint;
  v_amount bigint;
begin
  select * into v_pass from public.membership_passes where shop_id = new.shop_id and id = new.pass_id;
  if not found then
    raise exception 'membership_pass_not_found' using errcode = '23503', detail = new.id;
  end if;
  if new.customer_id <> v_pass.customer_id then
    raise exception 'membership_pass_customer_mismatch' using errcode = '23514', detail = new.id;
  end if;
  if v_pass.kind = 'COUNT' and new.amount_delta <> 0 or v_pass.kind = 'AMOUNT' and new.count_delta <> 0 then
    raise exception 'membership_delta_wrong_unit' using errcode = '23514', detail = new.id;
  end if;
  if new.type = 'ISSUE' then
    if v_pass.kind = 'COUNT' and new.count_delta <> v_pass.total_count
       or v_pass.kind = 'AMOUNT' and new.amount_delta <> v_pass.total_amount then
      raise exception 'membership_issue_must_match_pass' using errcode = '23514', detail = new.id;
    end if;
  elsif not exists (select 1 from public.membership_ledger
                    where shop_id = new.shop_id and pass_id = new.pass_id and type = 'ISSUE') then
    raise exception 'membership_not_issued' using errcode = '23514', detail = new.id;
  end if;
  if new.type = 'CONSUME' then
    if new.count_delta + new.amount_delta >= 0 then
      raise exception 'membership_consume_must_be_negative' using errcode = '23514', detail = new.id;
    end if;
    if v_pass.status <> 'ACTIVE' then
      raise exception 'membership_pass_not_active' using errcode = '23514', detail = new.id;
    end if;
    if v_pass.expires_on is not null and new.date > v_pass.expires_on then
      raise exception 'membership_pass_expired' using errcode = '23514', detail = new.id;
    end if;
  elsif new.type = 'REVERSAL' then
    select * into v_orig from public.membership_ledger where shop_id = new.shop_id and id = new.reverses_id;
    if not found or v_orig.type <> 'CONSUME' or v_orig.pass_id <> new.pass_id
       or new.count_delta <> -v_orig.count_delta or new.amount_delta <> -v_orig.amount_delta
       or new.treatment_id is distinct from v_orig.treatment_id then
      raise exception 'membership_reversal_must_mirror_consume' using errcode = '23514', detail = new.id;
    end if;
  elsif new.type in ('REFUND', 'EXPIRE') and new.count_delta + new.amount_delta > 0 then
    raise exception 'membership_refund_must_be_negative' using errcode = '23514', detail = new.id;
  end if;
  select coalesce(sum(count_delta), 0), coalesce(sum(amount_delta), 0) into v_count, v_amount
    from public.membership_ledger where shop_id = new.shop_id and pass_id = new.pass_id;
  if v_count + new.count_delta < 0 or v_amount + new.amount_delta < 0 then
    raise exception 'membership_balance_insufficient' using errcode = '23514', detail = new.id;
  end if;
  return new;
end $$;
drop trigger if exists ongeol_ledger_guard on public.membership_ledger;
create trigger ongeol_ledger_guard before insert on public.membership_ledger
  for each row execute function public.ongeol__ledger_guard();

-- A treatment paid by membership must have exactly one deduction for as long as it stands, and
-- that deduction must be reversed when the treatment is voided. Checked at commit, so the client
-- can send the treatment and its ledger rows in any order within one batch.
create or replace function public.ongeol__treatment_ledger_check()
returns trigger language plpgsql set search_path = '' as $$
declare v_t public.treatments%rowtype; v_open integer; v_total integer;
begin
  if tg_table_name = 'treatments' then
    select * into v_t from public.treatments where shop_id = new.shop_id and id = new.id;
  else
    if new.treatment_id is null then return null; end if;
    select * into v_t from public.treatments where shop_id = new.shop_id and id = new.treatment_id;
    if not found then return null; end if; -- the foreign key reports this
  end if;
  select count(*) filter (where c.type = 'CONSUME' and not exists (
           select 1 from public.membership_ledger r where r.shop_id = c.shop_id and r.reverses_id = c.id)),
         count(*) filter (where c.type = 'CONSUME')
    into v_open, v_total
    from public.membership_ledger c where c.shop_id = v_t.shop_id and c.treatment_id = v_t.id;
  if v_t.pay_type = 'membership' then
    if not v_t.voided and v_open <> 1 then
      raise exception 'membership_treatment_needs_one_deduction' using errcode = '23514', detail = v_t.id;
    end if;
    if v_t.voided and v_open <> 0 then
      raise exception 'voided_treatment_deduction_not_reversed' using errcode = '23514', detail = v_t.id;
    end if;
    if exists (select 1 from public.membership_ledger c where c.shop_id = v_t.shop_id
               and c.treatment_id = v_t.id and c.type = 'CONSUME' and c.pass_id <> v_t.pass_id) then
      raise exception 'membership_treatment_pass_mismatch' using errcode = '23514', detail = v_t.id;
    end if;
  elsif v_total > 0 then
    raise exception 'deduction_for_non_membership_treatment' using errcode = '23514', detail = v_t.id;
  end if;
  return null;
end $$;
drop trigger if exists ongeol_treatment_ledger_check on public.treatments;
create constraint trigger ongeol_treatment_ledger_check after insert or update on public.treatments
  deferrable initially deferred for each row execute function public.ongeol__treatment_ledger_check();
drop trigger if exists ongeol_ledger_treatment_check on public.membership_ledger;
create constraint trigger ongeol_ledger_treatment_check after insert on public.membership_ledger
  deferrable initially deferred for each row execute function public.ongeol__treatment_ledger_check();

-- ---------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------

create or replace function public.ongeol__member_role(p_shop uuid)
returns text language sql stable security definer set search_path = '' as $$
  select m.role from public.shop_members m where m.shop_id = p_shop and m.user_id = auth.uid()
$$;

-- Writable columns per table. Everything else on a row is set by the server.
create or replace function public.ongeol__columns(p_table text)
returns text[] language sql immutable set search_path = '' as $$
  select case p_table
    when 'customers' then array['name', 'phone', 'extra']
    when 'reservations' then array['customer_id', 'date', 'start_time', 'minutes', 'service', 'staff', 'room',
                                   'status', 'archived', 'extra']
    when 'membership_passes' then array['customer_id', 'name', 'kind', 'total_count', 'total_amount', 'paid_amount',
                                        'bonus_amount', 'sold_on', 'expires_on', 'status', 'extra']
    when 'treatments' then array['reservation_id', 'customer_id', 'date', 'service', 'staff', 'pay_type', 'amount',
                                 'pass_id', 'voided', 'extra']
    when 'membership_ledger' then array['pass_id', 'customer_id', 'type', 'count_delta', 'amount_delta',
                                        'treatment_id', 'reservation_id', 'reverses_id', 'date', 'extra']
    when 'payments' then array['customer_id', 'amount', 'method', 'reservation_id', 'pass_id', 'date', 'voided',
                               'extra']
    when 'shop_records' then array['kind', 'data']
  end
$$;

-- Field names whose values differ between two rows ('extra.x' for keys inside extra/data).
create or replace function public.ongeol__changed_keys(p_old jsonb, p_new jsonb)
returns text[] language sql immutable set search_path = '' as $$
  select coalesce(array_agg(k order by k), '{}') from (
    select key as k from jsonb_each(coalesce(p_new, '{}'::jsonb))
     where key not in ('extra', 'data', 'version', 'seq', 'updated_at', 'updated_by', 'created_at', 'created_by', 'start_min')
       and value is distinct from coalesce(p_old, '{}'::jsonb) -> key
    union
    select key from jsonb_each(coalesce(p_old, '{}'::jsonb))
     where key not in ('extra', 'data', 'version', 'seq', 'updated_at', 'updated_by', 'created_at', 'created_by', 'start_min')
       and not coalesce(p_new, '{}'::jsonb) ? key
    union
    select f || '.' || e.key from (values ('extra'), ('data')) as x(f),
      lateral (select key, value from jsonb_each(coalesce(p_new -> f, '{}'::jsonb))
               union all
               select key, null from jsonb_each(coalesce(p_old -> f, '{}'::jsonb))
                where not coalesce(p_new -> f, '{}'::jsonb) ? key) e
     where e.value is distinct from coalesce(p_old -> f, '{}'::jsonb) -> e.key
  ) s
$$;

-- The legal-basis rules that ongeol_save_state enforced for the whole document, per customer.
create or replace function public.ongeol__check_customer_privacy(p_shop uuid, p_id text, p_extra jsonb)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.privacy_shop_documents where shop_id = p_shop and document_key = 'processing_agreement')
     or not exists (select 1 from public.privacy_shop_documents where shop_id = p_shop and document_key = 'shop_privacy_responsibility') then
    raise exception 'shop_privacy_documents_required' using errcode = '42501';
  end if;
  if not public.aesthetic_has_privacy_evidence(p_shop, p_id, 'customer_basic') then
    raise exception 'customer_lawful_basis_missing' using errcode = '42501', detail = p_id;
  end if;
  if (jsonb_typeof(p_extra -> 'allergies') = 'array' and jsonb_array_length(p_extra -> 'allergies') > 0
      or jsonb_typeof(p_extra -> 'concerns') = 'array' and jsonb_array_length(p_extra -> 'concerns') > 0
      or jsonb_typeof(p_extra -> 'precautions') = 'array' and jsonb_array_length(p_extra -> 'precautions') > 0
      or length(coalesce(p_extra ->> 'intake', '')) > 0)
     and not public.aesthetic_has_privacy_evidence(p_shop, p_id, 'customer_sensitive') then
    raise exception 'separate_sensitive_consent_evidence_required' using errcode = '42501', detail = p_id;
  end if;
  if coalesce(p_extra ->> 'recordingConsent', 'false') = 'true'
     and not public.aesthetic_has_privacy_evidence(p_shop, p_id, 'recording') then
    raise exception 'recording_consent_evidence_required' using errcode = '42501', detail = p_id;
  end if;
  if coalesce(p_extra ->> 'photoConsent', 'false') = 'true'
     and not public.aesthetic_has_privacy_evidence(p_shop, p_id, 'photo') then
    raise exception 'photo_consent_evidence_required' using errcode = '42501', detail = p_id;
  end if;
  if coalesce(p_extra ->> 'marketingConsent', 'false') = 'true'
     and not public.aesthetic_has_privacy_evidence(p_shop, p_id, 'marketing') then
    raise exception 'marketing_consent_evidence_required' using errcode = '42501', detail = p_id;
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------
-- ongeol_apply: one atomic batch of row writes
-- ---------------------------------------------------------------------------------------------
--
-- p_changes is an array of
--   {"t": table, "id": text, "op": "put" | "del", "v": version the client last saw (null = new row),
--    "row": {writable columns}}                       -- shop_records rows also carry "kind"
-- Every put sends all writable columns of the table. A version that does not match the stored
-- row fails the whole batch with 'version_conflict' (detail 'table:id'); the client then pulls
-- and reapplies. Returns {"seq": n, "rows": [{"t", "id", "kind"?, "version"}]}.

create or replace function public.ongeol_apply(p_shop uuid, p_op uuid, p_changes jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_mode text;
  v_seq bigint;
  v_prev jsonb;
  c jsonb;
  v_t text;
  v_id text;
  v_kind text;
  v_op text;
  v_row jsonb;
  v_cols text[];
  v_old jsonb;
  v_new jsonb;
  v_version integer;
  v_out jsonb := '[]'::jsonb;
  v_key_sql text;
  v_bad text;
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  v_role := public.ongeol__member_role(p_shop);
  if v_role is null or v_role not in ('owner', 'manager') then
    raise exception 'edit_access_denied' using errcode = '42501';
  end if;
  if p_op is null or jsonb_typeof(p_changes) is distinct from 'array'
     or jsonb_array_length(p_changes) not between 1 and 500 then
    raise exception 'invalid_changes' using errcode = '22023';
  end if;
  if pg_column_size(p_changes) > 4000000 then raise exception 'changes_too_large' using errcode = '22023'; end if;

  -- Commit-time checks run at the end of this call (see below). Reset them to deferred first, in case an
  -- earlier call in the same transaction switched them to immediate.
  set constraints all deferred;

  -- Serialize all writes for this shop and take the next change number.
  update public.shops set change_seq = change_seq + 1 where id = p_shop
    returning change_seq, storage_mode into v_seq, v_mode;
  if not found then raise exception 'shop_not_found'; end if;
  if v_mode <> 'rows' then raise exception 'storage_not_migrated' using errcode = 'P0001'; end if;

  select result into v_prev from public.applied_ops where shop_id = p_shop and op_id = p_op;
  if found then
    update public.shops set change_seq = change_seq - 1 where id = p_shop; -- nothing new was written
    return v_prev;
  end if;

  for c in select value from jsonb_array_elements(p_changes) loop
    v_t := c ->> 't';
    v_id := c ->> 'id';
    v_op := c ->> 'op';
    v_row := coalesce(c -> 'row', '{}'::jsonb);
    v_cols := public.ongeol__columns(v_t);
    if v_cols is null then raise exception 'unknown_table' using errcode = '22023', detail = coalesce(v_t, ''); end if;
    if v_id is null or v_id !~ '^[A-Za-z0-9_-]{1,64}$' then
      raise exception 'invalid_id' using errcode = '22023', detail = v_t || ':' || coalesce(v_id, '');
    end if;
    if v_op not in ('put', 'del') then raise exception 'invalid_op' using errcode = '22023', detail = v_t || ':' || v_id; end if;
    if jsonb_typeof(v_row) <> 'object' or pg_column_size(v_row) > 512000 then
      raise exception 'invalid_row' using errcode = '22023', detail = v_t || ':' || v_id;
    end if;
    select k into v_bad from jsonb_object_keys(v_row) k where not k = any(v_cols) limit 1;
    if v_bad is not null then
      raise exception 'unknown_field' using errcode = '22023', detail = v_t || ':' || v_id || ':' || v_bad;
    end if;

    if v_t = 'shop_records' then
      v_kind := coalesce(v_row ->> 'kind', c ->> 'kind');
      if v_kind is null then raise exception 'invalid_row' using errcode = '22023', detail = v_t || ':' || v_id; end if;
      v_key_sql := 'shop_id = $1 and kind = ' || quote_literal(v_kind) || ' and id = $2';
    else
      v_kind := null;
      v_key_sql := 'shop_id = $1 and id = $2';
    end if;

    execute format('select to_jsonb(r) from public.%I r where ' || v_key_sql || ' for update', v_t)
      into v_old using p_shop, v_id;

    if v_old is null then
      if v_op = 'del' or c -> 'v' is not null and c -> 'v' <> 'null'::jsonb then
        raise exception 'version_conflict' using errcode = 'P0001', detail = v_t || ':' || v_id;
      end if;
    elsif c -> 'v' is null or c -> 'v' = 'null'::jsonb or (c ->> 'v')::integer <> (v_old ->> 'version')::integer then
      raise exception 'version_conflict' using errcode = 'P0001', detail = v_t || ':' || v_id;
    end if;

    if v_op = 'put' then
      if v_t = 'customers' then
        perform public.ongeol__check_customer_privacy(p_shop, v_id, coalesce(v_row -> 'extra', '{}'::jsonb));
      elsif v_t = 'shop_records' and v_kind = 'photos'
            and not public.aesthetic_has_privacy_evidence(p_shop, coalesce(v_row -> 'data' ->> 'cid', ''), 'photo') then
        raise exception 'photo_consent_evidence_required' using errcode = '42501', detail = v_id;
      end if;
      if v_old is null then
        execute format(
          'insert into public.%1$I (shop_id, id, %2$s, version, seq, created_by, updated_by)
           select $1, $2, %3$s, 1, $3, $4, $4 from jsonb_populate_record(null::public.%1$I, $5) r',
          v_t,
          (select string_agg(quote_ident(x), ', ') from unnest(v_cols) x),
          (select string_agg('r.' || quote_ident(x), ', ') from unnest(v_cols) x))
          using p_shop, v_id, v_seq, v_uid, v_row;
      else
        execute format(
          'update public.%1$I d set (%2$s) = (select %3$s from jsonb_populate_record(null::public.%1$I, $5) r),
             version = d.version + 1, seq = $3, updated_at = now(), updated_by = $4, deleted_at = null
           where ' || replace(replace(v_key_sql, 'shop_id', 'd.shop_id'), ' id = ', ' d.id = '),
          v_t,
          (select string_agg(quote_ident(x), ', ') from unnest(v_cols) x),
          (select string_agg('r.' || quote_ident(x), ', ') from unnest(v_cols) x))
          using p_shop, v_id, v_seq, v_uid, v_row;
      end if;
    else
      execute format(
        'update public.%1$I d set deleted_at = now(), version = d.version + 1, seq = $3, updated_at = now(), updated_by = $4
         where ' || replace(replace(v_key_sql, 'shop_id', 'd.shop_id'), ' id = ', ' d.id = '), v_t)
        using p_shop, v_id, v_seq, v_uid;
    end if;

    execute format('select to_jsonb(r) from public.%I r where ' || v_key_sql, v_t) into v_new using p_shop, v_id;
    v_version := (v_new ->> 'version')::integer;
    insert into public.audit_events (shop_id, actor, op_id, table_name, row_id, action, changed, detail)
    values (p_shop, v_uid, p_op, v_t, coalesce(v_kind || '/', '') || v_id,
            case when v_op = 'del' then 'DELETE' when v_old is null then 'INSERT' else 'UPDATE' end,
            public.ongeol__changed_keys(v_old, v_new),
            case when v_t in ('treatments', 'payments', 'membership_passes', 'membership_ledger')
                 then v_new - 'extra' - 'created_at' - 'updated_at' - 'created_by' - 'updated_by' - 'shop_id'
                 else '{}'::jsonb end);
    v_out := v_out || jsonb_build_array(jsonb_build_object('t', v_t, 'id', v_id, 'version', v_version)
                   || case when v_kind is null then '{}'::jsonb else jsonb_build_object('kind', v_kind) end);
  end loop;

  -- Run the commit-time checks now, so a broken batch fails before the result is stored.
  set constraints all immediate;

  v_prev := jsonb_build_object('seq', v_seq, 'rows', v_out);
  insert into public.applied_ops (shop_id, op_id, user_id, result) values (p_shop, p_op, v_uid, v_prev);
  return v_prev;
end $$;

-- ---------------------------------------------------------------------------------------------
-- ongeol_pull: rows changed after a change number
-- ---------------------------------------------------------------------------------------------
--
-- Returns {"mode", "role", "seq", "staff": [names], "tables": {table: [rows]}}. Deleted rows come
-- back with "deleted": true so other devices drop them. Therapists get the schedule, customers
-- and memberships but not payments or marketing data.

create or replace function public.ongeol_pull(p_shop uuid, p_since bigint default 0)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_mode text;
  v_high bigint;
  v_since bigint := greatest(coalesce(p_since, 0), 0);
  v_tables jsonb := '{}'::jsonb;
  v_rows jsonb;
  v_counts jsonb := '{}'::jsonb;
  t text;
  v_kinds text[];
begin
  if v_uid is null then raise exception 'not_signed_in' using errcode = '42501'; end if;
  v_role := public.ongeol__member_role(p_shop);
  if v_role is null then raise exception 'access_denied' using errcode = '42501'; end if;
  -- Read the high-water mark first. Rows from a batch that commits after this point carry a
  -- higher seq and arrive on the next pull.
  select storage_mode, change_seq into v_mode, v_high from public.shops where id = p_shop;
  if v_mode <> 'rows' then
    return jsonb_build_object('mode', v_mode, 'role', v_role, 'seq', 0);
  end if;
  v_kinds := case when v_role = 'therapist'
    then array['services', 'settings', 'staffShifts', 'inventory', 'waitlist', 'followups']
    else null end;

  foreach t in array array['customers', 'reservations', 'membership_passes', 'treatments', 'membership_ledger',
                           'payments', 'shop_records'] loop
    if v_role = 'therapist' and t = 'payments' then continue; end if;
    execute format(
      'select coalesce(jsonb_agg((to_jsonb(r) - ''shop_id'' - ''seq'' - ''start_min'' - ''created_at'' - ''created_by''
                                   - ''updated_by'' - ''deleted_at'') || jsonb_build_object(''deleted'', r.deleted_at is not null)
                                 order by r.seq), ''[]''::jsonb)
         from public.%I r where r.shop_id = $1 and r.seq > $2 and r.seq <= $3 %s',
      t, case when t = 'shop_records' and v_kinds is not null then 'and r.kind = any($4)' else '' end)
      into v_rows using p_shop, v_since, v_high, v_kinds;
    v_tables := v_tables || jsonb_build_object(t, v_rows);
    if jsonb_array_length(v_rows) > 0 then
      v_counts := v_counts || jsonb_build_object(t, jsonb_array_length(v_rows));
    end if;
  end loop;

  if v_counts ? 'customers' or v_counts ? 'treatments' or v_counts ? 'shop_records' then
    insert into public.access_logs (shop_id, user_id, action, detail)
    values (p_shop, v_uid, case when v_since = 0 then 'LOAD_ALL' else 'LOAD_CHANGES' end,
            jsonb_build_object('since', v_since, 'seq', v_high, 'counts', v_counts));
  end if;

  return jsonb_build_object(
    'mode', v_mode, 'role', v_role, 'seq', v_high,
    'staff', (select coalesce(jsonb_agg(s.name order by s.created_at), '[]'::jsonb)
                from public.staff_profiles s where s.shop_id = p_shop and s.active),
    'tables', v_tables);
end $$;

-- ---------------------------------------------------------------------------------------------
-- Cut-over from the JSON document
-- ---------------------------------------------------------------------------------------------
--
-- Copies the settings-type parts of the shop document into shop_records and switches the shop to
-- row storage. Shops that already hold customers, bookings or money records in the document need
-- a client-side import instead (none exist as of 2026-12-06), so this refuses them.

create or replace function public.ongeol_migrate_to_rows(p_shop uuid)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_data jsonb;
  v_mode text;
  v_seq bigint;
  v_key text;
  v_item jsonb;
begin
  if v_uid is null or public.ongeol__member_role(p_shop) not in ('owner', 'manager') then
    raise exception 'edit_access_denied' using errcode = '42501';
  end if;
  update public.shops set change_seq = change_seq + 1 where id = p_shop
    returning change_seq, storage_mode into v_seq, v_mode;
  if not found then raise exception 'shop_not_found'; end if;
  if v_mode = 'rows' then
    update public.shops set change_seq = change_seq - 1 where id = p_shop;
    return v_seq - 1;
  end if;
  select data into v_data from public.shop_states where shop_id = p_shop for update;
  v_data := coalesce(v_data, '{}'::jsonb);

  foreach v_key in array array['customers', 'reservations', 'treatments', 'payments', 'membershipUsages', 'photos',
                               'consultations', 'consents', 'intakeForms', 'campaigns', 'messageQueue',
                               'messageDrafts', 'followups', 'waitlist'] loop
    if jsonb_typeof(v_data -> v_key) = 'array' and jsonb_array_length(v_data -> v_key) > 0 then
      raise exception 'manual_migration_required' using errcode = 'P0001', detail = v_key;
    end if;
  end loop;

  foreach v_key in array array['inventory', 'staffShifts', 'shopTasks', 'snapshots', 'services', 'hygieneTasks'] loop
    for v_item in select value from jsonb_array_elements(case when jsonb_typeof(v_data -> v_key) = 'array'
                                                              then v_data -> v_key else '[]'::jsonb end) loop
      insert into public.shop_records (shop_id, kind, id, data, seq, created_by, updated_by)
      values (p_shop, v_key, v_item ->> 'id', v_item - 'id', v_seq, v_uid, v_uid);
    end loop;
  end loop;
  if jsonb_typeof(v_data -> 'rooms') = 'array' then
    insert into public.shop_records (shop_id, kind, id, data, seq, created_by, updated_by)
    values (p_shop, 'settings', 'rooms', jsonb_build_object('value', v_data -> 'rooms'), v_seq, v_uid, v_uid);
  end if;
  if jsonb_typeof(v_data -> 'shopConfig') = 'object' then
    insert into public.shop_records (shop_id, kind, id, data, seq, created_by, updated_by)
    values (p_shop, 'settings', 'shopConfig', jsonb_build_object('value', v_data -> 'shopConfig'), v_seq, v_uid, v_uid);
  end if;
  if jsonb_typeof(v_data -> 'marketingPlaybook') = 'object' then
    insert into public.shop_records (shop_id, kind, id, data, seq, created_by, updated_by)
    values (p_shop, 'settings', 'marketingPlaybook', jsonb_build_object('value', v_data -> 'marketingPlaybook'), v_seq, v_uid, v_uid);
  end if;

  update public.shops set storage_mode = 'rows' where id = p_shop;
  insert into public.audit_events (shop_id, actor, table_name, row_id, action, detail)
  values (p_shop, v_uid, 'shops', p_shop::text, 'UPDATE', jsonb_build_object('storage_mode', 'rows'));
  return v_seq;
end $$;

-- New shops start on row storage. The document row is still created by the existing
-- shop-creation functions; it is simply never written again.
alter table public.shops alter column storage_mode set default 'rows';

-- The legacy whole-document save refuses shops that moved to rows. Same body as 005 otherwise.
create or replace function public.ongeol_save_state(p_shop uuid,p_expected_revision bigint,p_data jsonb)
returns bigint language plpgsql security definer set search_path='' as $$
declare v_revision bigint; v_customer jsonb; v_cid text;
begin
 if auth.uid() is null or not exists(
  select 1 from public.shop_members where shop_id=p_shop and user_id=auth.uid() and role in ('owner','manager')
 ) then raise exception 'edit_access_denied' using errcode='42501'; end if;
 if exists(select 1 from public.shops where id=p_shop and storage_mode='rows')
 then raise exception 'app_update_required' using errcode='P0001'; end if;
 if p_data is null or jsonb_typeof(p_data)<>'object' or
  jsonb_typeof(p_data->'customers')<>'array' or jsonb_typeof(p_data->'reservations')<>'array'
  then raise exception 'invalid_state_payload'; end if;
 if pg_column_size(p_data)>2000000 then raise exception 'state_too_large'; end if;
 if jsonb_array_length(p_data->'customers')>0 then
  if not exists(select 1 from public.privacy_shop_documents where shop_id=p_shop and document_key='processing_agreement')
   or not exists(select 1 from public.privacy_shop_documents where shop_id=p_shop and document_key='shop_privacy_responsibility')
  then raise exception 'shop_privacy_documents_required' using errcode='42501'; end if;
  for v_customer in select value from jsonb_array_elements(p_data->'customers') loop
    v_cid:=v_customer->>'id';
    if v_cid is null or not exists(
      select 1 from public.privacy_subject_evidence e
      where e.shop_id=p_shop and e.subject_kind='customer' and e.subject_ref=v_cid and e.purpose='customer_basic'
       and e.event_action='RECORDED' and not exists(
          select 1 from public.privacy_subject_evidence e2 where e2.shop_id=e.shop_id and e2.subject_ref=e.subject_ref
          and e2.purpose=e.purpose and (e2.acted_at,e2.id)>(e.acted_at,e.id) and e2.event_action='WITHDRAWN')
    ) then raise exception 'customer_lawful_basis_missing' using errcode='42501'; end if;
    if (jsonb_array_length(coalesce(v_customer->'allergies','[]'::jsonb))>0 or
        jsonb_array_length(coalesce(v_customer->'concerns','[]'::jsonb))>0 or
        jsonb_array_length(coalesce(v_customer->'precautions','[]'::jsonb))>0 or
        length(coalesce(v_customer->>'intake',''))>0)
       and not public.aesthetic_has_privacy_evidence(p_shop,v_cid,'customer_sensitive')
    then raise exception 'separate_sensitive_consent_evidence_required' using errcode='42501'; end if;
    if coalesce((v_customer->>'recordingConsent')::boolean,false) and not public.aesthetic_has_privacy_evidence(p_shop,v_cid,'recording')
    then raise exception 'recording_consent_evidence_required' using errcode='42501'; end if;
    if coalesce((v_customer->>'photoConsent')::boolean,false) and not public.aesthetic_has_privacy_evidence(p_shop,v_cid,'photo')
    then raise exception 'photo_consent_evidence_required' using errcode='42501'; end if;
    if coalesce((v_customer->>'marketingConsent')::boolean,false) and not public.aesthetic_has_privacy_evidence(p_shop,v_cid,'marketing')
    then raise exception 'marketing_consent_evidence_required' using errcode='42501'; end if;
  end loop;
  if exists(select 1 from jsonb_array_elements(coalesce(p_data->'photos','[]'::jsonb)) p
      where not public.aesthetic_has_privacy_evidence(p_shop,p->>'cid','photo'))
  then raise exception 'photo_consent_evidence_required' using errcode='42501'; end if;
 end if;
 select revision into v_revision from public.shop_states where shop_id=p_shop for update;
 if not found then raise exception 'shop_not_found'; end if;
 if v_revision<>p_expected_revision then raise exception 'stale_revision' using errcode='P0001'; end if;
 update public.shop_states set data=p_data,revision=v_revision+1,updated_at=now(),updated_by=auth.uid() where shop_id=p_shop;
 return v_revision+1;
end;$$;

-- ---------------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------------

revoke all on function public.ongeol__reservation_guard() from public, anon, authenticated;
revoke all on function public.ongeol__money_guard() from public, anon, authenticated;
revoke all on function public.ongeol__ledger_guard() from public, anon, authenticated;
revoke all on function public.ongeol__treatment_ledger_check() from public, anon, authenticated;
revoke all on function public.ongeol__member_role(uuid) from public, anon, authenticated;
revoke all on function public.ongeol__columns(text) from public, anon, authenticated;
revoke all on function public.ongeol__changed_keys(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.ongeol__check_customer_privacy(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function public.ongeol_apply(uuid, uuid, jsonb) from public, anon;
revoke all on function public.ongeol_pull(uuid, bigint) from public, anon;
revoke all on function public.ongeol_migrate_to_rows(uuid) from public, anon;
grant execute on function public.ongeol_apply(uuid, uuid, jsonb) to authenticated;
grant execute on function public.ongeol_pull(uuid, bigint) to authenticated;
grant execute on function public.ongeol_migrate_to_rows(uuid) to authenticated;
