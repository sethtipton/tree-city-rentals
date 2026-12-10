-- Only the Edge Function can call this query. Resolve current identity and
-- membership on every read, including subsequent pages of the same list.
create or replace function public.read_tree_city_agent(
  token_hash text, tool text, requested_status text, material text,
  property_filter uuid, page_offset integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  identity record;
  rows jsonb;
  homepage_properties uuid[];
begin
  select u.id, u.email into identity from public.agent_connections c
    join auth.users u on u.id = c.user_id
    where c.access_hash = token_hash and c.access_until > now() and c.expires_at > now()
      and u.email_confirmed_at is not null and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= now());
  if not found then return null; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub',identity.id,'email',identity.email)::text,true);
  if tool = 'authenticate' then return 'true'::jsonb; end if;
  -- Match WorkspaceApp: a missing preference means visible. Property access
  -- is still required, even when a saved preference says visible.
  select array(select p.id from public.properties p
    where public.can_access_property(p.id,p.workspace_id)
      and not exists (select 1 from public.user_property_preferences pref
        where pref.user_id=identity.id and pref.workspace_id=p.workspace_id
          and pref.property_id=p.id and not pref.is_visible_on_home)
  ) into homepage_properties;
  if tool = 'list_properties' then
    select coalesce(jsonb_agg(to_jsonb(r)), '[]') into rows from (
      select p.id, p.name, (select coalesce(jsonb_agg(jsonb_build_object('id',u.id,'name',u.name)
        order by u.sort_order,u.id),'[]') from public.units u where u.property_id=p.id and u.workspace_id=p.workspace_id) as units
      from public.properties p where p.id = any(homepage_properties)
      order by p.sort_order,p.name,p.id limit 51 offset page_offset
    ) r;
  elsif tool in ('list_tasks','list_materials') then
    select coalesce(jsonb_agg(to_jsonb(r)), '[]') into rows from (
      select i.id, p.id as property_id,p.name as property,u.name as unit,i.title,i.note,
        i.status,i.kind,i.material_type,i.milestone_date,i.updated_at
      from public.items i join public.properties p on p.id=i.property_id and p.workspace_id=i.workspace_id
      left join public.units u on u.id=i.unit_id and u.property_id=p.id and u.workspace_id=p.workspace_id
      where p.id = any(homepage_properties) and i.archived_at is null
        and (property_filter is null or p.id=property_filter) and i.status=requested_status
        and ((tool='list_tasks' and i.kind in ('task','milestone'))
          or (tool='list_materials' and i.kind='material' and (material is null or material=i.material_type)))
      order by p.sort_order,p.id,u.sort_order,u.id,i.sort_order,i.created_at,i.id limit 51 offset page_offset
    ) r;
  else raise exception 'Unknown tool'; end if;
  return jsonb_build_object('items',rows - 50,'next_offset',case when jsonb_array_length(rows)>50 then page_offset+50 end);
end;
$$;
