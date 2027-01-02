-- Send to screen and the tablet signing window keep their rows in public.docs
-- under "hr_screens" and "hrpads"; the Mynimo reader under "hr_mynimo".
-- public.docs refuses a collection that is not named in hr_allowed_collections,
-- so without these rows the first save fails. Safe to run again.

insert into public.hr_allowed_collections (name) values ('hr_screens'), ('hrpads'), ('hr_mynimo')
on conflict (name) do nothing;
