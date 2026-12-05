begin;
alter table public.apex_part_submissions
  add column returned_at timestamptz,
  add column review_note text not null default '' check (length(review_note)<=1000),
  add column catalog_active boolean;

create index apex_part_submissions_staff_history on public.apex_part_submissions(submitted_by,submitted_at desc);

create function public.apex_part_submission_inbox() returns jsonb
language plpgsql security definer set search_path='' as $$
declare owner_access boolean := coalesce(public.apex_is_owner(),false);
begin
  if auth.uid() is null or not coalesce(public.apex_staff_can('add_parts'),false) then
    raise exception 'Add parts permission required' using errcode='42501';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(s)) from (
    select id,submitted_at,returned_at,published_at,catalog_active,review_note,
      part->>'name' as name,part->>'category' as category
    from public.apex_part_submissions
    where owner_access or submitted_by=auth.uid()
    order by (published_at is null and returned_at is null) desc, submitted_at desc, id limit 100
  ) s),'[]'::jsonb);
end;
$$;

create function public.apex_part_submission_decide(p_id uuid,p_note text default null,p_active boolean default null) returns void
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not coalesce(public.apex_is_owner(),false) then
    raise exception 'Verified owner access required' using errcode='42501';
  end if;
  if p_note is not null and length(btrim(p_note)) between 1 and 1000 and p_active is null then
    update public.apex_part_submissions set returned_at=now(),review_note=btrim(p_note)
    where id=p_id and returned_at is null and published_at is null;
  elsif p_note is null and p_active is not null then
    update public.apex_part_submissions set published_at=coalesce(published_at,now()),catalog_active=p_active
    where id=p_id and returned_at is null;
  else
    raise exception 'Enter a correction note or a publication status';
  end if;
  if not found then raise exception 'This submission is no longer awaiting review'; end if;
end;
$$;

create or replace function public.apex_read_part_submission(p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not coalesce(public.apex_staff_can('add_parts'),false) then
    raise exception 'Add parts permission required' using errcode='42501';
  end if;
  return (select part from public.apex_part_submissions
    where id=p_id and published_at is null and
    ((returned_at is null and public.apex_is_owner()) or (returned_at is not null and submitted_by=auth.uid())));
end;
$$;

create function public.apex_resubmit_part(p_id uuid,p_part jsonb) returns void
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not coalesce(public.apex_staff_can('add_parts'),false) then
    raise exception 'Add parts permission required' using errcode='42501';
  end if;
  if jsonb_typeof(p_part) is distinct from 'object' or octet_length(p_part::text)>500000
    or coalesce(btrim(p_part->>'name'),'')='' or length(p_part->>'name')>160
    or coalesce(p_part->>'category','') not in ('CPU','Motherboard','Memory','Graphics card','Storage','Power supply','Case','CPU cooler','Other')
  then raise exception 'Enter a valid part name and category'; end if;
  update public.apex_part_submissions
  set part=p_part - array['id','active','supplierVersion'],returned_at=null,submitted_at=now(),review_note=''
  where id=p_id and submitted_by=auth.uid() and returned_at is not null and published_at is null;
  if not found then raise exception 'This submission is no longer awaiting corrections'; end if;
end;
$$;

revoke all on function public.apex_part_submission_inbox(),public.apex_part_submission_decide(uuid,text,boolean),public.apex_resubmit_part(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.apex_part_submission_inbox(),public.apex_part_submission_decide(uuid,text,boolean),public.apex_resubmit_part(uuid,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
