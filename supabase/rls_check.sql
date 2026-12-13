-- Proves one signed-in person cannot see or change another's cars. Everything is rolled back.
begin;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a','a@check.invalid'), ('00000000-0000-0000-0000-00000000000b','b@check.invalid');
create temp table result (name text, ok boolean);
grant all on result to authenticated, anon;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}';
insert into vehicles (code, model, year, fuel, tune) values ('F30','320i',2017,'petrol','stock');
insert into result select 'owner sees own car', count(*) = 1 from vehicles;

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}';
insert into result select 'stranger sees nothing', count(*) = 0 from vehicles;
with d as (delete from vehicles returning 1) insert into result select 'stranger deletes nothing', count(*) = 0 from d;
do $$ begin
  insert into vehicles (user_id, code, model, year, fuel, tune) values ('00000000-0000-0000-0000-00000000000a','F30','x',2017,'petrol','stock');
  insert into result values ('cannot write as someone else', false);
exception when insufficient_privilege then insert into result values ('cannot write as someone else', true);
end $$;
do $$ begin
  update vehicles set model = 'x';
  insert into result values ('no updates at all', false);
exception when insufficient_privilege then insert into result values ('no updates at all', true);
end $$;

set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
do $$ begin
  perform 1 from vehicles;
  insert into result values ('signed out reads nothing', false);
exception when insufficient_privilege then insert into result values ('signed out reads nothing', true);
end $$;
do $$ begin
  perform public.delete_own_account();
  insert into result values ('signed out cannot delete accounts', false);
exception when insufficient_privilege then insert into result values ('signed out cannot delete accounts', true);
end $$;

reset role;
select name, ok from result;
rollback;
