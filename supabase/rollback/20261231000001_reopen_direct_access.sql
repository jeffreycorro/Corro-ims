-- Undo 20261231000001_close_direct_access.sql: every grant and policy as it
-- stood on 31 Dec 2026. This opens HR and Motorpool records to every portal
-- account again. Run it only if a site stops working and nothing else helps.

begin;

grant all on table public.docs, public.locks, public.hr_allowed_collections, public.motorpool_docs, public.motorpool_locks, public.motorpool_allowed_collections, public.motorpool_records to authenticated;
grant all on table public.profiles to anon, authenticated;

create policy "authenticated select docs" on public.docs for select to authenticated using (true);
create policy "authenticated insert docs" on public.docs for insert to authenticated with check (true);
create policy "authenticated update docs" on public.docs for update to authenticated using (true) with check (true);
create policy "authenticated delete docs" on public.docs for delete to authenticated using (true);
create policy "authenticated select locks" on public.locks for select to authenticated using (true);
create policy "authenticated insert locks" on public.locks for insert to authenticated with check (true);
create policy "authenticated update locks" on public.locks for update to authenticated using (true) with check (true);
create policy "authenticated delete locks" on public.locks for delete to authenticated using (true);
create policy "authenticated select mp docs" on public.motorpool_docs for select to authenticated using (true);
create policy "authenticated insert mp docs" on public.motorpool_docs for insert to authenticated with check (true);
create policy "authenticated update mp docs" on public.motorpool_docs for update to authenticated using (true) with check (true);
create policy "authenticated delete mp docs" on public.motorpool_docs for delete to authenticated using (true);
create policy "authenticated select mp locks" on public.motorpool_locks for select to authenticated using (true);
create policy "authenticated insert mp locks" on public.motorpool_locks for insert to authenticated with check (true);
create policy "authenticated update mp locks" on public.motorpool_locks for update to authenticated using (true) with check (true);
create policy "authenticated delete mp locks" on public.motorpool_locks for delete to authenticated using (true);
create policy "authenticated read collections" on public.hr_allowed_collections for select to authenticated using (true);
create policy "authenticated read mp collections" on public.motorpool_allowed_collections for select to authenticated using (true);

grant execute on function public.acquire_doc_lock(text, text, text, integer), public.acquire_motorpool_doc_lock(text, text, text, integer) to authenticated;
grant execute on function public.motorpool_issue_record(jsonb, text), public.motorpool_seed_vrf_records(), public.motorpool_live_vrf_numbers(), public.motorpool_next_free(integer[]), public.is_admin() to anon, authenticated;

alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;

commit;
