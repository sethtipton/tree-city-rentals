-- Production-safe when run by scripts/test-maintenance-db.mjs (always rolls back).
do $$
declare
  w uuid := gen_random_uuid(); a uuid := gen_random_uuid(); b uuid := gen_random_uuid();
  owner_id uuid := gen_random_uuid(); member_id uuid := gen_random_uuid();
  owner_email text := owner_id::text || '@example.invalid'; member_email text := member_id::text || '@example.invalid';
  t text := gen_random_uuid()::text; m text := gen_random_uuid()::text;
  result jsonb;
begin
  if has_table_privilege('authenticated','public.agent_connections','select')
    or has_table_privilege('anon','public.agent_connections','insert')
    or has_function_privilege('authenticated','public.read_tree_city_agent(text,text,text,text,uuid,integer)','execute')
    then raise exception 'Credential isolation failed'; end if;
  insert into auth.users(id,email,email_confirmed_at) values(owner_id,owner_email,now()),(member_id,member_email,now());
  insert into public.workspaces(id,name) values(w,w::text);
  insert into public.workspace_members(workspace_id,email,role) values(w,owner_email,'owner'),(w,member_email,'viewer');
  insert into public.properties(id,workspace_id,name) values(a,w,'A'),(b,w,'B');
  insert into public.property_members(workspace_id,property_id,email) values(w,a,member_email);
  insert into public.agent_connections(user_id,client_id,redirect_uri,challenge,access_hash,access_until)
    values(owner_id,'fixture','','',t,now()+interval '1 minute'),(member_id,'fixture','','',m,now()+interval '1 minute');
  insert into public.items(workspace_id,property_id,title,kind,material_type,status)
    values(w,a,'Buy','material','shopping','approved'),(w,a,'First','task',null,'approved'),
    (w,b,'Second','task',null,'approved'),(w,a,'Finished','task',null,'done');
  result := public.read_tree_city_agent(t,'list_tasks','approved',null,null,0);
  if jsonb_array_length(result->'items') <> 2 then raise exception 'Owner scope failed'; end if;
  insert into public.user_property_preferences(user_id,workspace_id,property_id,is_visible_on_home)
    values(owner_id,w,a,false),(member_id,w,b,true);
  result := public.read_tree_city_agent(t,'list_properties','approved',null,null,0);
  if jsonb_array_length(result->'items') is distinct from 1 or result#>>'{items,0,name}' is distinct from 'B'
    then raise exception 'Owner homepage properties failed'; end if;
  result := public.read_tree_city_agent(t,'list_tasks','approved',null,a,0);
  if result->'items' is distinct from '[]'::jsonb then raise exception 'Hidden task requested by property ID'; end if;
  result := public.read_tree_city_agent(t,'list_materials','approved',null,null,0);
  if result->'items' is distinct from '[]'::jsonb then raise exception 'Hidden material included'; end if;
  update public.user_property_preferences set is_visible_on_home=true where user_id=owner_id and property_id=a;
  result := public.read_tree_city_agent(t,'list_materials','approved',null,null,0);
  if result#>>'{items,0,title}' is distinct from 'Buy' then raise exception 'Re-enabled home missing'; end if;
  result := public.read_tree_city_agent(m,'list_tasks','approved',null,null,0);
  if jsonb_array_length(result->'items') <> 1 or result#>>'{items,0,title}' <> 'First' then raise exception 'Member scope failed'; end if;
  result := public.read_tree_city_agent(m,'list_materials','approved','shopping',null,0);
  if result#>>'{items,0,title}' <> 'Buy' then raise exception 'Shopping filter failed'; end if;
  result := public.read_tree_city_agent(m,'list_tasks','done',null,null,0);
  if result#>>'{items,0,title}' <> 'Finished' then raise exception 'Done filter failed'; end if;
  delete from public.property_members where property_id=a and email=member_email;
  result := public.read_tree_city_agent(m,'list_properties','approved',null,null,0);
  if jsonb_array_length(result->'items') <> 0 then raise exception 'Membership removal failed'; end if;
  perform public.disconnect_tree_city_agents();
  if public.read_tree_city_agent(m,'authenticate','approved',null,null,0) is not null then raise exception 'Disconnect failed'; end if;
  if public.read_tree_city_agent(t,'authenticate','approved',null,null,0) is null then raise exception 'Disconnected another user'; end if;
end;
$$;
