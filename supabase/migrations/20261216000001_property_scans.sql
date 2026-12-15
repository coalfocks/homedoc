-- Add private GLB property scans and model-space annotations.

create table public.property_scans (
    id uuid primary key default gen_random_uuid(),
    property_id uuid not null references public.properties(id) on delete cascade,
    area_id uuid references public.areas(id) on delete set null,
    name text not null,
    format text not null,
    storage_path text not null unique,
    size_bytes bigint not null,
    created_by uuid default auth.uid() references auth.users(id) on delete set null,
    created_at timestamptz not null default timezone('utc'::text, now()),
    updated_at timestamptz not null default timezone('utc'::text, now()),
    constraint property_scans_name_length_check
        check (char_length(name) between 1 and 120),
    constraint property_scans_format_check check (format = 'glb'),
    constraint property_scans_size_bytes_check
        check (size_bytes > 0 and size_bytes <= 157286400),
    constraint property_scans_storage_path_check
        check (
            storage_path = property_id::text || '/' || id::text || '.glb'
        )
);

create index property_scans_property_id_idx
    on public.property_scans(property_id);
create index property_scans_area_id_idx
    on public.property_scans(area_id);
create index property_scans_created_by_idx
    on public.property_scans(created_by);

create table public.scan_annotations (
    id uuid primary key default gen_random_uuid(),
    scan_id uuid not null references public.property_scans(id) on delete cascade,
    position_x double precision not null,
    position_y double precision not null,
    position_z double precision not null,
    normal_x double precision,
    normal_y double precision,
    normal_z double precision,
    category text not null default 'note',
    title text not null,
    body text,
    note_id uuid references public.notes(id) on delete set null,
    created_by uuid default auth.uid() references auth.users(id) on delete set null,
    created_at timestamptz not null default timezone('utc'::text, now()),
    updated_at timestamptz not null default timezone('utc'::text, now()),
    constraint scan_annotations_position_finite_check check (
        position_x > '-Infinity'::double precision
        and position_x < 'Infinity'::double precision
        and position_y > '-Infinity'::double precision
        and position_y < 'Infinity'::double precision
        and position_z > '-Infinity'::double precision
        and position_z < 'Infinity'::double precision
    ),
    constraint scan_annotations_normals_all_or_none_check check (
        (normal_x is null and normal_y is null and normal_z is null)
        or (normal_x is not null and normal_y is not null and normal_z is not null)
    ),
    constraint scan_annotations_normals_finite_check check (
        normal_x is null
        or (
            normal_x > '-Infinity'::double precision
            and normal_x < 'Infinity'::double precision
            and normal_y > '-Infinity'::double precision
            and normal_y < 'Infinity'::double precision
            and normal_z > '-Infinity'::double precision
            and normal_z < 'Infinity'::double precision
        )
    ),
    constraint scan_annotations_category_check check (
        category in ('note', 'plumbing', 'electrical', 'structural', 'hvac', 'other')
    ),
    constraint scan_annotations_title_length_check
        check (char_length(title) between 1 and 120),
    constraint scan_annotations_body_length_check
        check (body is null or char_length(body) <= 2000)
);

create index scan_annotations_scan_id_idx
    on public.scan_annotations(scan_id);
create index scan_annotations_note_id_idx
    on public.scan_annotations(note_id);

create or replace function public.scan_feature_limits()
returns table(free_scans integer, pro_scans integer, annotations_per_scan integer)
language sql
immutable
set search_path = ''
as $function$
    values (1, 20, 500);
$function$;

revoke all on function public.scan_feature_limits()
    from public, anon, authenticated, service_role;

create or replace function public.validate_property_scan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
    if tg_op = 'UPDATE' and (
        new.id is distinct from old.id
        or new.property_id is distinct from old.property_id
        or new.storage_path is distinct from old.storage_path
    ) then
        raise exception using
            errcode = '23514',
            message = 'A 3D scan cannot be moved after it is created';
    end if;

    if new.area_id is not null and not exists (
        select 1
        from public.areas as a
        where a.id = new.area_id
          and a.property_id = new.property_id
    ) then
        raise exception using
            errcode = '23514',
            message = 'The selected area must belong to the same property as the 3D scan';
    end if;

    if tg_op = 'INSERT' and auth.uid() is not null then
        new.created_by := auth.uid();
    elsif tg_op = 'UPDATE'
      and new.created_by is not null
      and new.created_by is distinct from old.created_by then
        new.created_by := old.created_by;
    end if;

    return new;
end;
$function$;

revoke all on function public.validate_property_scan()
    from public, anon, authenticated, service_role;

create trigger validate_property_scan_before_write
    before insert or update on public.property_scans
    for each row
    execute function public.validate_property_scan();

create or replace function public.preserve_scan_annotation_creator()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
    if tg_op = 'INSERT' and auth.uid() is not null then
        new.created_by := auth.uid();
    elsif tg_op = 'UPDATE'
      and new.created_by is not null
      and new.created_by is distinct from old.created_by then
        new.created_by := old.created_by;
    end if;
    return new;
end;
$function$;

revoke all on function public.preserve_scan_annotation_creator()
    from public, anon, authenticated, service_role;

create trigger preserve_scan_annotation_creator_before_write
    before insert or update on public.scan_annotations
    for each row
    execute function public.preserve_scan_annotation_creator();

create or replace function public.enforce_property_scan_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_owner_id uuid;
    v_plan text;
    v_limit integer;
    v_count bigint;
begin
    select p.user_id
    into v_owner_id
    from public.properties as p
    where p.id = new.property_id;

    if v_owner_id is null then
        return new;
    end if;

    perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('property-scans:' || v_owner_id::text, 0)
    );

    if tg_op = 'INSERT' and exists (
        select 1
        from public.property_scans as existing
        where existing.id = new.id
          and existing.property_id = new.property_id
    ) then
        return new;
    end if;

    v_plan := public.billing_access_for_user(v_owner_id) ->> 'plan';
    select case when v_plan = 'pro' then limits.pro_scans else limits.free_scans end
    into v_limit
    from public.scan_feature_limits() as limits;

    if tg_op = 'INSERT' then
        select count(*)
        into v_count
        from public.property_scans as s
        join public.properties as p on p.id = s.property_id
        where p.user_id = v_owner_id;
    else
        select count(*)
        into v_count
        from public.property_scans as s
        join public.properties as p on p.id = s.property_id
        where p.user_id = v_owner_id
          and s.id <> old.id;
    end if;

    if v_count >= v_limit then
        if v_plan = 'pro' then
            raise exception using
                errcode = 'P0001',
                message = 'The Pro plan allows 20 3D scans';
        end if;
        raise exception using
            errcode = 'P0001',
            message = 'The free plan allows 1 3D scan';
    end if;

    return new;
end;
$function$;

revoke all on function public.enforce_property_scan_limit()
    from public, anon, authenticated, service_role;

create trigger enforce_property_scan_limit_before_insert
    before insert on public.property_scans
    for each row
    execute function public.enforce_property_scan_limit();

create or replace function public.enforce_scan_annotation_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
    v_limit integer;
    v_count bigint;
begin
    perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended('scan-annotations:' || new.scan_id::text, 0)
    );

    if tg_op = 'INSERT' and exists (
        select 1
        from public.scan_annotations as existing
        where existing.id = new.id
          and existing.scan_id = new.scan_id
    ) then
        return new;
    end if;

    select limits.annotations_per_scan
    into v_limit
    from public.scan_feature_limits() as limits;

    if tg_op = 'INSERT' then
        select count(*)
        into v_count
        from public.scan_annotations as annotation
        where annotation.scan_id = new.scan_id;
    else
        select count(*)
        into v_count
        from public.scan_annotations as annotation
        where annotation.scan_id = new.scan_id
          and annotation.id <> old.id;
    end if;

    if v_count >= v_limit then
        raise exception using
            errcode = 'P0001',
            message = 'A 3D scan can have up to 500 annotations';
    end if;

    return new;
end;
$function$;

revoke all on function public.enforce_scan_annotation_limit()
    from public, anon, authenticated, service_role;

create trigger enforce_scan_annotation_limit_before_insert
    before insert on public.scan_annotations
    for each row
    execute function public.enforce_scan_annotation_limit();

create trigger enforce_scan_annotation_limit_before_scan_change
    before update of scan_id on public.scan_annotations
    for each row
    when (old.scan_id is distinct from new.scan_id)
    execute function public.enforce_scan_annotation_limit();

create trigger property_scans_updated_at
    before update on public.property_scans
    for each row
    execute function public.handle_updated_at();

create trigger scan_annotations_updated_at
    before update on public.scan_annotations
    for each row
    execute function public.handle_updated_at();

create or replace function public.prevent_property_scan_metadata_orphan()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
    if exists (
        select 1
        from storage.objects as object
        where object.bucket_id = 'scans'
          and object.name = old.storage_path
    ) then
        raise exception using
            errcode = 'P0001',
            message = 'Delete the 3D scan file before deleting its record';
    end if;
    return old;
end;
$function$;

revoke all on function public.prevent_property_scan_metadata_orphan()
    from public, anon, authenticated, service_role;

create trigger prevent_property_scan_metadata_orphan_before_delete
    before delete on public.property_scans
    for each row
    execute function public.prevent_property_scan_metadata_orphan();

alter table public.property_scans enable row level security;
alter table public.scan_annotations enable row level security;

revoke all on table public.property_scans, public.scan_annotations
    from public, anon, authenticated;
grant select, insert, update, delete
    on table public.property_scans, public.scan_annotations
    to authenticated;
grant select, insert, update, delete
    on table public.property_scans, public.scan_annotations
    to service_role;

create policy "Property record managers can view scans"
    on public.property_scans for select
    to authenticated
    using (public.current_user_can_manage_property_records(property_id));

create policy "Property record managers can create scans"
    on public.property_scans for insert
    to authenticated
    with check (
        public.current_user_can_manage_property_records(property_id)
        and created_by = (select auth.uid())
    );

create policy "Property record managers can update scans"
    on public.property_scans for update
    to authenticated
    using (public.current_user_can_manage_property_records(property_id))
    with check (public.current_user_can_manage_property_records(property_id));

create policy "Property record managers can delete scans"
    on public.property_scans for delete
    to authenticated
    using (public.current_user_can_manage_property_records(property_id));

create or replace function public.current_user_can_manage_scan_records(p_scan_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
    select exists (
        select 1
        from public.property_scans as s
        where s.id = p_scan_id
          and public.current_user_can_manage_property_records(s.property_id)
    );
$function$;

revoke all on function public.current_user_can_manage_scan_records(uuid)
    from public, anon, authenticated;
grant execute on function public.current_user_can_manage_scan_records(uuid)
    to authenticated;

create policy "Property record managers can view scan annotations"
    on public.scan_annotations for select
    to authenticated
    using (public.current_user_can_manage_scan_records(scan_id));

create policy "Property record managers can create scan annotations"
    on public.scan_annotations for insert
    to authenticated
    with check (
        public.current_user_can_manage_scan_records(scan_id)
        and created_by = (select auth.uid())
    );

create policy "Property record managers can update scan annotations"
    on public.scan_annotations for update
    to authenticated
    using (public.current_user_can_manage_scan_records(scan_id))
    with check (public.current_user_can_manage_scan_records(scan_id));

create policy "Property record managers can delete scan annotations"
    on public.scan_annotations for delete
    to authenticated
    using (public.current_user_can_manage_scan_records(scan_id));

insert into storage.buckets (
    id,
    name,
    public,
    file_size_limit,
    allowed_mime_types
)
values (
    'scans',
    'scans',
    false,
    157286400,
    array['model/gltf-binary', 'application/octet-stream']
)
on conflict (id) do update
set name = excluded.name,
    public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.current_user_can_insert_scan_object(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
    select exists (
        select 1
        from public.property_scans as s
        where s.storage_path = object_name
          and s.created_by = auth.uid()
          and public.current_user_can_manage_property_records(s.property_id)
    );
$function$;

create or replace function public.current_user_can_access_scan_object(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
    select exists (
        select 1
        from public.property_scans as s
        where s.storage_path = object_name
          and public.current_user_can_manage_property_records(s.property_id)
    );
$function$;

revoke all on function public.current_user_can_insert_scan_object(text)
    from public, anon, authenticated;
revoke all on function public.current_user_can_access_scan_object(text)
    from public, anon, authenticated;
grant execute on function public.current_user_can_insert_scan_object(text)
    to authenticated;
grant execute on function public.current_user_can_access_scan_object(text)
    to authenticated;

create policy "Property scan creators can upload bound objects"
    on storage.objects for insert
    to authenticated
    with check (
        bucket_id = 'scans'
        and public.current_user_can_insert_scan_object(name)
    );

create policy "Property record managers can view bound scan objects"
    on storage.objects for select
    to authenticated
    using (
        bucket_id = 'scans'
        and public.current_user_can_access_scan_object(name)
    );

create policy "Property record managers can delete bound scan objects"
    on storage.objects for delete
    to authenticated
    using (
        bucket_id = 'scans'
        and public.current_user_can_access_scan_object(name)
    );

-- No UPDATE policy is created: GLB objects are immutable in v1.
