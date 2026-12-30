-- Checks for 20261230000002_hr_emp_no_lock.sql on a local Postgres, never on the live database. Made-up people. 30 Dec 2026.
-- Load migrations 20260907000002, 20261128000001, the seed below, then the lock, then the rest.
do $$ begin create role anon; exception when others then null; end $$;
do $$ begin create role authenticated; exception when others then null; end $$;
do $$ begin create role service_role bypassrls; exception when others then null; end $$;
do $$ begin create role authenticator login password 'x' noinherit; grant service_role, anon to authenticator; exception when others then null; end $$;
create schema extensions; create extension pgcrypto schema extensions;
-- ---- seed (before the lock)
insert into hr_bot_secrets values ('disbursement-feed', encode(extensions.digest('s','sha256'),'hex'));
insert into docs(collection,id,data) values
('employees','e1241','{"id":"e1241","empNo":"1241","name":"Test, Ana B.","status":"Regular","mobile":"0917 123 4567","position":"Mason","dept":"Site"}'),
('employees','e1379a','{"empNo":"1379","name":"Two, One","status":"Separated","dateHired":"2026-10-10"}'),
('employees','e1379b','{"empNo":"1379","name":"Mer","status":"Separated","dateHired":""}'),
('employees','e1395','{"empNo":"1395","name":"Last, Guy","status":"Separated","separatedOn":"2026-11-30","sssNo":"34-1234567-8"}'),
('employees','cfx-corrojeff','{"empNo":"","name":"Corro, Jeffrey J.","status":""}'),
('employees','old1','{"empNo":"","name":"Old, Person","status":""}'),
('employees','old2','{"empNo":"","name":"Old, Gone","status":"Separated","separatedOn":"2024-01-01"}'),
('projects','p1','{"name":"UP She Shelter","status":"Active"}');
grant all on docs to service_role;
-- ---- checks (after the lock)
\set ON_ERROR_STOP 0
set session authorization authenticator; set role service_role;
\echo 1 typed change kept 1241
insert into docs(collection,id,data) values('employees','e1241','{"empNo":"9999","name":"Test, Ana B.","status":"Regular"}') on conflict(collection,id) do update set data=excluded.data returning data->>'empNo';
\echo 2 blank save keeps 1241
update docs set data=jsonb_set(data,'{empNo}','""') where id='e1241' returning data->>'empNo';
\echo 3 new record blank stays blank, then name+status gives 1396, typed 1241 ignored
insert into docs(collection,id,data) values('employees','n1','{"empNo":"","name":"","status":""}') returning data->>'empNo';
insert into docs(collection,id,data) values('employees','n1','{"empNo":"1241","name":"New, Man","status":"Probationary"}') on conflict(collection,id) do update set data=excluded.data returning data->>'empNo';
\echo 4 Jeffrey never
update docs set data=data||'{"status":"Regular","empNo":"1500"}' where id='cfx-corrojeff' returning data->>'empNo';
\echo 5 old unnumbered saved: stays blank; separated typed: blank
update docs set data=data||'{"notes":"x"}' where id='old1' returning data->>'empNo';
update docs set data=data||'{"empNo":"1346"}' where id='old2' returning data->>'empNo';
\echo 6 delete newest then add: 1397 not 1396; restore gets 1396
delete from docs where id='n1';
insert into docs(collection,id,data) values('employees','n2','{"name":"Next, Man","status":"Regular","empNo":"1396"}') returning data->>'empNo';
insert into docs(collection,id,data) values('employees','n1','{"empNo":"1396","name":"New, Man","status":"Probationary"}') returning data->>'empNo';
\echo 7 unlock refused for app
begin; set local hr.emp_no_unlock='on'; update docs set data=data||'{"empNo":"7"}' where id='e1241' returning data->>'empNo'; commit;
\echo 8 fold: number moves
insert into docs(collection,id,data) values('employees','k1','{"empNo":"","name":"Next, Man","status":""}') returning data->>'empNo';
update docs set data=data||'{"empNo":"1397"}' where id='k1' returning data->>'empNo';
select data->>'empNo' as now_blank from docs where id='n2';
set role anon;
\echo 9 bad secret, options, check, add, repeat, match
select hr_add_options('zz');
select hr_add_options('s');
select hr_employee_check('s','{"last":"test","first":"Ana Maria","mobile":"+63 917 123 4567"}');
select hr_employee_check('s','{"last":"Xx","first":"Yy","sssNo":"3412345678"}');
select hr_employee_check('s','{"last":"Nobody","first":"Yy"}');
select hr_employee_add('s','key-key-key-key-1','{"last":"Dela Cruz","first":"Juan","middle":"reyes","suffix":"Jr.","position":"Mason","dept":"Site","status":"Project-based","dateHired":"2027-01-04","project":"UP She Shelter"}','HR');
select hr_employee_add('s','key-key-key-key-1','{"last":"Dela Cruz","first":"Juan","position":"Mason","dept":"Site","status":"Project-based","dateHired":"2027-01-04"}','HR');
select hr_employee_add('s','key-key-key-key-2','{"last":"Dela Cruz","first":"Juan","position":"Mason","dept":"Site","status":"Project-based","dateHired":"2027-01-04"}','HR');
select hr_employee_add('s','key-key-key-key-2','{"notSame":"yes","last":"Dela Cruz","first":"Juan","position":"Mason","dept":"Site","status":"Project-based","dateHired":"2027-01-04"}','HR');
select hr_employee_add('s','key-key-key-key-3','{"last":"A","first":"B","dept":"Site"}','HR');
\echo 10 return
select hr_employee_return('s','e1395','{"position":"Mason","dept":"Site","status":"Project-Based (Rehired)","dateHired":"2026-11-01"}','HR');
select hr_employee_return('s','e1395','{"position":"Mason","dept":"Site","status":"Project-Based (Rehired)","dateHired":"2026-12-15"}','HR');
select hr_employee_return('s','old2','{"position":"Mason","dept":"Site","status":"Regular","dateHired":"2026-12-15"}','HR');
select x->>'name',x->>'status',x->>'separatedOn' from jsonb_array_elements(hr_staff_list('s')) x where x->>'hrId'='e1395';
select hr_next_emp_no('a','b','c'); select * from hr_emp_numbers;
reset role; reset session authorization;
\echo 11 owner correction
begin; set local hr.emp_no_unlock='on'; update docs set data=data||'{"empNo":"1241"}' where id='n1'; rollback;
begin; set local hr.emp_no_unlock='on'; update docs set data=data||'{"empNo":"1450"}' where id='n1' returning data->>'empNo'; commit;
select data->>'empNo' no,count(*) from docs where collection='employees' and data->>'empNo'<>'' group by 1 having count(*)>1;
select no,emp_id,how from hr_emp_numbers where no>1390 or how='on file' order by 1;
