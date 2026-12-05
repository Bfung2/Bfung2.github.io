begin;

create or replace function public.apex_permission_keys() returns text[]
language sql immutable set search_path='' as $$
  select array['orders','requests','customer_details','claim_jobs','update_status','view_schedule','edit_schedule','view_reports','view_notes','edit_notes','manage_notes','prepare_sales','manage_promos','own_sales_receipts','view_product_notes','edit_product_notes','add_parts'];
$$;

create table public.apex_part_submissions (
  id uuid primary key,
  submitted_by uuid not null,
  part jsonb not null,
  submitted_at timestamptz not null default now(),
  published_at timestamptz
);
alter table public.apex_part_submissions enable row level security;
revoke all on public.apex_part_submissions from public, anon, authenticated;

create function public.apex_submit_part(p_id uuid, p_part jsonb) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not coalesce(public.apex_staff_can('add_parts'),false) then
    raise exception 'Add parts permission required' using errcode='42501';
  end if;
  if p_id is null or jsonb_typeof(p_part) is distinct from 'object'
    or octet_length(p_part::text)>500000
    or coalesce(btrim(p_part->>'name'),'')='' or length(p_part->>'name')>160
    or coalesce(p_part->>'category','') not in ('CPU','Motherboard','Memory','Graphics card','Storage','Power supply','Case','CPU cooler','Other')
  then raise exception 'Enter a valid part name and category'; end if;

  insert into public.apex_part_submissions(id,submitted_by,part)
  values(p_id,auth.uid(),p_part - array['id','active','supplierVersion'])
  on conflict (id) do nothing;
  if not exists(select 1 from public.apex_part_submissions where id=p_id and submitted_by=auth.uid()) then
    raise exception 'Part submission ID already in use';
  end if;
end;
$$;

create function public.apex_review_part_submissions(p_published uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if not coalesce(public.apex_is_owner(),false) then
    raise exception 'Verified owner access required' using errcode='42501';
  end if;
  if p_published is not null then
    update public.apex_part_submissions set published_at=now() where id=p_published and published_at is null;
    return '[]'::jsonb;
  end if;
  return coalesce((select jsonb_agg(to_jsonb(s) order by s.submitted_at desc) from (
    select id,submitted_at,part - array['image','longDesc','desc'] as part
    from public.apex_part_submissions where published_at is null order by submitted_at desc limit 100
  ) s),'[]'::jsonb);
end;
$$;

create function public.apex_read_part_submission(p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if not coalesce(public.apex_is_owner(),false) then
    raise exception 'Verified owner access required' using errcode='42501';
  end if;
  return (select part from public.apex_part_submissions where id=p_id and published_at is null);
end;
$$;

revoke all on function public.apex_submit_part(uuid,jsonb),public.apex_review_part_submissions(uuid),public.apex_read_part_submission(uuid) from public,anon,authenticated;
grant execute on function public.apex_submit_part(uuid,jsonb),public.apex_review_part_submissions(uuid),public.apex_read_part_submission(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
