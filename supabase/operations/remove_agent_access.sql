-- Run only when permanently removing the agent integration. Existing users,
-- properties and items are unaffected. Linked agents must reconnect after reinstall.
begin;
drop function if exists public.read_tree_city_agent(text,text,text,text,uuid,integer);
drop function if exists public.disconnect_tree_city_agents();
drop table if exists public.agent_connections;
commit;
