alter table public.buildings
  drop constraint buildings_meter_reading_mode_check,
  add constraint buildings_meter_reading_mode_check
    check (meter_reading_mode in ('contractor', 'domus', 'libor', 'uploading'));

notify pgrst, 'reload schema';
