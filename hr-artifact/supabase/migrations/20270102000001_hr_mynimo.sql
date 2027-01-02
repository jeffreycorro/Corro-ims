-- public.docs accepts only the collections named in hr_allowed_collections.
-- Without this row every save of the Mynimo reader is refused (409) and the
-- timer answers 502. Applied to the HR project on 2 Jan 2027.
insert into public.hr_allowed_collections (name) values ('hr_mynimo')
on conflict (name) do nothing;
