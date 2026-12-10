-- Opaque OAuth credentials are single-purpose. Store only their SHA-256 digests.
create table public.agent_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  client_id text not null,
  redirect_uri text not null,
  challenge text not null,
  code_hash text unique,
  access_hash text unique,
  refresh_hash text unique,
  access_until timestamptz,
  expires_at timestamptz not null default now() + interval '5 minutes'
);
alter table public.agent_connections enable row level security;
revoke all on public.agent_connections from public, anon, authenticated;
grant select, insert, update, delete on public.agent_connections to service_role;

create function public.disconnect_tree_city_agents() returns void
language sql security definer set search_path = '' as $$
  delete from public.agent_connections where user_id = auth.uid();
$$;
revoke all on function public.disconnect_tree_city_agents() from public, anon;
grant execute on function public.disconnect_tree_city_agents() to authenticated;

-- Only the Edge Function can call this query. Resolve current identity and
-- membership on every read, including subsequent pages of the same list.
create function public.read_tree_city_agent(
  token_hash text, tool text, requested_status text, material text,
  property_filter uuid, page_offset integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  identity record;
  rows jsonb;
begin
  select u.id, u.email into identity from public.agent_connections c
    join auth.users u on u.id = c.user_id
    where c.access_hash = token_hash and c.access_until > now() and c.expires_at > now()
      and u.email_confirmed_at is not null and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= now());
  if not found then return null; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub',identity.id,'email',identity.email)::text,true);
  if tool = 'authenticate' then return 'true'::jsonb; end if;
  if tool = 'list_properties' then
    select coalesce(jsonb_agg(to_jsonb(r)), '[]') into rows from (
      select p.id, p.name, (select coalesce(jsonb_agg(jsonb_build_object('id',u.id,'name',u.name)
        order by u.sort_order,u.id),'[]') from public.units u where u.property_id=p.id and u.workspace_id=p.workspace_id) as units
      from public.properties p where public.can_access_property(p.id,p.workspace_id)
      order by p.sort_order,p.name,p.id limit 51 offset page_offset
    ) r;
  elsif tool in ('list_tasks','list_materials') then
    select coalesce(jsonb_agg(to_jsonb(r)), '[]') into rows from (
      select i.id, p.id as property_id,p.name as property,u.name as unit,i.title,i.note,
        i.status,i.kind,i.material_type,i.milestone_date,i.updated_at
      from public.items i join public.properties p on p.id=i.property_id and p.workspace_id=i.workspace_id
      left join public.units u on u.id=i.unit_id and u.property_id=p.id and u.workspace_id=p.workspace_id
      where public.can_access_property(p.id,p.workspace_id) and i.archived_at is null
        and (property_filter is null or p.id=property_filter) and i.status=requested_status
        and ((tool='list_tasks' and i.kind in ('task','milestone'))
          or (tool='list_materials' and i.kind='material' and (material is null or material=i.material_type)))
      order by p.sort_order,p.id,u.sort_order,u.id,i.sort_order,i.created_at,i.id limit 51 offset page_offset
    ) r;
  else raise exception 'Unknown tool'; end if;
  return jsonb_build_object('items',rows - 50,'next_offset',case when jsonb_array_length(rows)>50 then page_offset+50 end);
end;
$$;
revoke all on function public.read_tree_city_agent(text,text,text,text,uuid,integer) from public, anon, authenticated;
grant execute on function public.read_tree_city_agent(text,text,text,text,uuid,integer) to service_role;
