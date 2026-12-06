-- 009: staff reference checks for row storage (follows 008)
--
-- Staff are referenced by name. Until 008, deleting, renaming or deactivating a staff member was
-- blocked while the shop's JSON document still mentioned the name, and "reassign" rewrote those
-- names in the document. Shops on row storage no longer keep anything in that document, so the same
-- checks must look at the rows instead:
--   * reservations that are still ahead (not completed, cancelled, no-show or archived);
--   * shop_records with a staff field (days off, waitlist, commission settings, ...).
-- Completed visits and treatments keep the name they were done under. They are history, not
-- assignments, and the money guard in 008 does not allow rewriting them anyway.
--
-- The functions below are the 004 versions with only those lookups changed. Shops still on the
-- document keep the old behaviour. Every check takes the shop row lock first, the same lock
-- ongeol_apply takes, so a booking cannot be added for a staff member while they are being removed.

-- Counts of open references per collection, e.g. {"reservations": 2, "staffShifts": 1}.
create or replace function public.ongeol__staff_refs(p_shop uuid,p_name text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_out jsonb:='{}'::jsonb; v_count integer; r record;
begin
 perform 1 from public.shops where id=p_shop for update;
 select count(*) into v_count from public.reservations
  where shop_id=p_shop and staff=p_name and deleted_at is null and not archived
    and status not in ('COMPLETED','CANCELLED','NO_SHOW');
 if v_count>0 then v_out:=v_out||jsonb_build_object('reservations',v_count); end if;
 for r in select kind,sum(public.aesthetic_staff_ref_count(data,p_name))::integer as n
          from public.shop_records where shop_id=p_shop and deleted_at is null group by kind loop
  if r.n>0 then v_out:=v_out||jsonb_build_object(r.kind,r.n); end if;
 end loop;
 return v_out;
end;$$;

create or replace function public.ongeol__staff_ref_total(p_shop uuid,p_data jsonb,p_name text)
returns integer language plpgsql security definer set search_path='' as $$
declare v_total integer:=0; v jsonb;
begin
 if exists(select 1 from public.shops where id=p_shop and storage_mode='rows') then
  for v in select value from jsonb_each(public.ongeol__staff_refs(p_shop,p_name)) loop v_total:=v_total+(v#>>'{}')::integer; end loop;
  return v_total;
 end if;
 return public.aesthetic_staff_ref_count(p_data,p_name);
end;$$;

-- Moves open bookings and record references from one staff name to another, as one change batch.
-- Overlap rules still apply: if the new staff member is already booked at that time, nothing moves.
create or replace function public.ongeol__reassign_staff_rows(p_shop uuid,p_old text,p_new text)
returns bigint language plpgsql security definer set search_path='' as $$
declare v_seq bigint; v_uid uuid:=auth.uid(); r record;
begin
 update public.shops set change_seq=change_seq+1 where id=p_shop returning change_seq into v_seq;
 for r in update public.reservations set staff=p_new,version=version+1,seq=v_seq,updated_at=now(),updated_by=v_uid
          where shop_id=p_shop and staff=p_old and deleted_at is null and not archived
            and status not in ('COMPLETED','CANCELLED','NO_SHOW')
          returning id loop
  insert into public.audit_events(shop_id,actor,table_name,row_id,action,changed,detail)
  values(p_shop,v_uid,'reservations',r.id,'UPDATE',array['staff'],jsonb_build_object('reassigned_from',p_old,'to',p_new));
 end loop;
 for r in update public.shop_records set data=public.aesthetic_staff_replace_refs(data,p_old,p_new),
            version=version+1,seq=v_seq,updated_at=now(),updated_by=v_uid
          where shop_id=p_shop and deleted_at is null and public.aesthetic_staff_ref_count(data,p_old)>0
          returning kind,id loop
  insert into public.audit_events(shop_id,actor,table_name,row_id,action,changed,detail)
  values(p_shop,v_uid,'shop_records',r.kind||'/'||r.id,'UPDATE',array['data'],jsonb_build_object('reassigned_from',p_old,'to',p_new));
 end loop;
 return v_seq;
end;$$;

create or replace function public.aesthetic_staff_dependencies(p_shop uuid,p_staff uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_name text; v_data jsonb; v_key text; v_count integer; v_out jsonb:='{}'::jsonb;
begin
 if not public.ongeol_is_owner(p_shop) then raise exception 'owner_only' using errcode='42501'; end if;
 select name into v_name from public.staff_profiles where shop_id=p_shop and id=p_staff;
 if v_name is null then raise exception 'staff_not_found'; end if;
 if exists(select 1 from public.shops where id=p_shop and storage_mode='rows') then
  return public.ongeol__staff_refs(p_shop,v_name);
 end if;
 select data into v_data from public.shop_states where shop_id=p_shop;
 for v_key in select key from jsonb_each(v_data) loop
  v_count:=public.aesthetic_staff_ref_count(v_data->v_key,v_name);
  if v_count>0 then v_out:=v_out||jsonb_build_object(v_key,v_count); end if;
 end loop;
 return v_out;
end;$$;

create or replace function public.aesthetic_reassign_staff(p_shop uuid,p_from uuid,p_to uuid)
returns bigint language plpgsql security definer set search_path='' as $$
declare v_old text; v_new text; v_data jsonb; v_rev bigint;
begin
 if not public.ongeol_is_owner(p_shop) then raise exception 'owner_only' using errcode='42501'; end if;
 if p_from=p_to then raise exception 'different_staff_required'; end if;
 select name into v_old from public.staff_profiles where shop_id=p_shop and id=p_from;
 select name into v_new from public.staff_profiles where shop_id=p_shop and id=p_to and active;
 if v_old is null or v_new is null then raise exception 'staff_not_found'; end if;
 if exists(select 1 from public.shops where id=p_shop and storage_mode='rows') then
  return public.ongeol__reassign_staff_rows(p_shop,v_old,v_new);
 end if;
 select data,revision into v_data,v_rev from public.shop_states where shop_id=p_shop for update;
 update public.shop_states set data=public.aesthetic_staff_replace_refs(v_data,v_old,v_new),
 revision=v_rev+1,updated_at=now(),updated_by=auth.uid() where shop_id=p_shop;
 return v_rev+1;
end;$$;

create or replace function public.aesthetic_delete_staff(p_shop uuid,p_staff uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_name text; v_user uuid; v_count integer; v_data jsonb; v_newnames jsonb;
begin
 if not public.ongeol_is_owner(p_shop) then raise exception 'owner_only' using errcode='42501'; end if;
 -- Lock the store-state row so simultaneous employee deletes/reassignment serialize.
 select data into v_data from public.shop_states where shop_id=p_shop for update;
 select name,auth_user_id into v_name,v_user from public.staff_profiles where shop_id=p_shop and id=p_staff for update;
 if v_name is null then raise exception 'staff_not_found'; end if;
 select count(*) into v_count from public.staff_profiles where shop_id=p_shop and active;
 if exists(select 1 from public.staff_profiles where shop_id=p_shop and id=p_staff and active) and v_count<=1 then raise exception 'at_least_one_staff_required'; end if;
 if v_user is not null then raise exception 'linked_account_disconnect_first'; end if;
 if public.ongeol__staff_ref_total(p_shop,v_data,v_name)>0 then raise exception 'staff_has_dependencies_reassign_first'; end if;
 delete from public.staff_profiles where shop_id=p_shop and id=p_staff;
 select coalesce(jsonb_agg(name order by created_at),'[]'::jsonb) into v_newnames
 from public.staff_profiles where shop_id=p_shop and active;
 update public.shop_states set data=jsonb_set(data,'{staffNames}',v_newnames,true),
 revision=revision+1,updated_at=now(),updated_by=auth.uid() where shop_id=p_shop;
 return true;
end;$$;

create or replace function public.aesthetic_update_staff_v2(
 p_shop uuid,p_staff uuid,p_name text,p_position_id uuid,p_access_role text,p_active boolean
) returns boolean language plpgsql security definer set search_path='' as $$
declare v_staff public.staff_profiles%rowtype; v_data jsonb; v_count integer;
begin
 if not public.ongeol_is_owner(p_shop) then raise exception 'admin_only' using errcode='42501'; end if;
 if char_length(btrim(coalesce(p_name,''))) not between 1 and 80 or p_access_role not in ('manager','therapist')
 then raise exception 'invalid_staff'; end if;
 if p_position_id is not null and not exists(select 1 from public.staff_positions where id=p_position_id and shop_id=p_shop)
 then raise exception 'invalid_shop_position'; end if;
 select data into v_data from public.shop_states where shop_id=p_shop for update;
 select * into v_staff from public.staff_profiles where id=p_staff and shop_id=p_shop for update;
 if not found then raise exception 'staff_not_found'; end if;
 if coalesce(p_active,false) and exists(
  select 1 from public.staff_profiles where shop_id=p_shop and id<>p_staff and lower(name)=lower(btrim(p_name)) and active
 ) then raise exception 'duplicate_staff_name'; end if;
 if not coalesce(p_active,false) and v_staff.active then
  select count(*) into v_count from public.staff_profiles where shop_id=p_shop and active;
  if v_count<=1 then raise exception 'at_least_one_staff_required'; end if;
  if public.ongeol__staff_ref_total(p_shop,v_data,v_staff.name)>0 then raise exception 'staff_has_dependencies_reassign_first'; end if;
 end if;
 if btrim(p_name)<>v_staff.name and public.ongeol__staff_ref_total(p_shop,v_data,v_staff.name)>0
 then raise exception 'staff_name_in_use_reassign_first'; end if;
 if not coalesce(p_active,false) and v_staff.auth_user_id is not null and
 not exists(select 1 from public.shop_members where shop_id=p_shop and user_id=v_staff.auth_user_id and role='owner') then
  delete from public.shop_members where shop_id=p_shop and user_id=v_staff.auth_user_id;
 end if;
 if v_staff.auth_user_id is not null and coalesce(p_active,false) and
 not exists(select 1 from public.shop_members where shop_id=p_shop and user_id=v_staff.auth_user_id) then
  insert into public.shop_members(shop_id,user_id,role) values(p_shop,v_staff.auth_user_id,p_access_role);
 end if;
 if v_staff.auth_user_id is not null and p_access_role<>v_staff.access_role and
 exists(select 1 from public.shop_members where shop_id=p_shop and user_id=v_staff.auth_user_id and role<>'owner') then
  update public.shop_members set role=p_access_role where shop_id=p_shop and user_id=v_staff.auth_user_id;
 end if;
 update public.staff_profiles set name=btrim(p_name),position_id=p_position_id,title=null,
 access_role=p_access_role,active=coalesce(p_active,false),updated_at=now()
 where shop_id=p_shop and id=p_staff;
 update public.shop_states set data=jsonb_set(data,'{staffNames}',
  (select coalesce(jsonb_agg(name order by created_at),'[]'::jsonb) from public.staff_profiles where shop_id=p_shop and active),true),
  revision=revision+1,updated_at=now(),updated_by=auth.uid() where shop_id=p_shop;
 return true;
end;$$;

revoke all on function public.ongeol__staff_refs(uuid,text) from public,anon,authenticated;
revoke all on function public.ongeol__staff_ref_total(uuid,jsonb,text) from public,anon,authenticated;
revoke all on function public.ongeol__reassign_staff_rows(uuid,text,text) from public,anon,authenticated;
