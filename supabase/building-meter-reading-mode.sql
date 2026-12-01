alter table public.buildings
  add column meter_reading_mode text not null default 'contractor',
  add constraint buildings_meter_reading_mode_check
    check (meter_reading_mode in ('contractor', 'domus', 'libor'));

notify pgrst, 'reload schema';
