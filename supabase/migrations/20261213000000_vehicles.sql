-- Cars saved to an account. The browser key is public, so every rule that matters is here.
create table vehicles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  code text not null check (code ~ '^[A-Z0-9]{2,8}$'),
  model text not null check (length(model) between 1 and 20),
  year int not null check (year between 1980 and 2100),
  fuel text not null check (fuel in ('petrol','diesel','hybrid','electric')),
  tune text not null check (tune in ('stock','stage1','stage2','unsure')),
  vin text check (vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  created_at timestamptz not null default now()
);
create index on vehicles (user_id);
create unique index on vehicles (user_id, vin) where vin is not null;

-- One account cannot fill the database. The lock makes parallel inserts wait their turn.
create function public.vehicles_cap() returns trigger
language plpgsql security definer set search_path = public as
$$ begin
  perform pg_advisory_xact_lock(hashtext(new.user_id::text));
  if (select count(*) from vehicles where user_id = new.user_id) >= 20 then
    raise exception 'car limit reached';
  end if;
  return new;
end $$;
revoke execute on function public.vehicles_cap() from public, anon, authenticated;
create trigger vehicles_cap before insert on vehicles for each row execute function public.vehicles_cap();

alter table vehicles enable row level security;
revoke all on vehicles from anon, authenticated;
grant select, delete on vehicles to authenticated;
grant insert (id, code, model, year, fuel, tune, vin) on vehicles to authenticated; -- never user_id
create policy vehicles_select_own on vehicles for select to authenticated using (user_id = (select auth.uid()));
create policy vehicles_insert_own on vehicles for insert to authenticated with check (user_id = (select auth.uid()));
create policy vehicles_delete_own on vehicles for delete to authenticated using (user_id = (select auth.uid()));

-- Deleting your own account takes your saved cars with it.
create function public.delete_own_account() returns void
language plpgsql security definer set search_path = '' as
$$ begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  delete from auth.users where id = auth.uid();
end $$;
revoke execute on function public.delete_own_account() from public, anon;
grant execute on function public.delete_own_account() to authenticated;
