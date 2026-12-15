-- CorConDev HR — the "Edit on phone" links for Daily Manpower (build 2026-12-09f).
-- Already run live on 10 Dec 2026 on Jeffrey's word; kept here so a new
-- database gets it too. Safe to run again.
--
-- public.docs accepts only the collections named in hr_allowed_collections,
-- and the phone links are stored under "dmlinks".

insert into public.hr_allowed_collections (name) values ('dmlinks')
on conflict (name) do nothing;
