-- Capture an incomplete patient-reported regimen without assigning a unit or schedule.
create or replace function public.linkare_capture_medication_v1(org uuid, patient_id text, input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  rec public.linkare_records;
  med jsonb;
  meds jsonb;
  next_revision bigint;
  med_id text := 'medication_' || gen_random_uuid()::text;
  at_time timestamptz := clock_timestamp();
  dose_value text := nullif(btrim(input->>'doseValue'), '');
  dose_unit text := btrim(coalesce(input->>'doseUnit', ''));
  med_frequency text := btrim(coalesce(input->>'frequency', ''));
  custom_frequency text := btrim(coalesce(input->>'customFrequency', ''));
begin
  if not public.linkare_permission_v3(org, 'medicationsCapture') then
    raise exception 'ACCESS_DENIED' using errcode = '42501';
  end if;
  if not public.linkare_entitled_v3(org) then raise exception 'SUBSCRIPTION_REQUIRED'; end if;
  if jsonb_typeof(coalesce(input, '{}')) <> 'object' or octet_length(input::text) > 16000 then
    raise exception 'INVALID_MEDICATION';
  end if;
  -- Older clients send the literal option for a custom schedule.
  if med_frequency = 'otra' then
    if custom_frequency = '' then raise exception 'INVALID_MEDICATION'; end if;
    med_frequency := custom_frequency;
  end if;
  if length(trim(coalesce(input->>'name', ''))) not between 1 and 160
      or length(coalesce(dose_value, '')) > 40 or length(dose_unit) > 30
      or length(med_frequency) > 120
      or length(trim(coalesce(input->>'route', ''))) not between 1 and 80 then
    raise exception 'INVALID_MEDICATION';
  end if;
  if not exists (select 1 from public.linkare_records where organization_id = org
                 and kind = 'patient_admin' and id = patient_id and not deleted) then
    raise exception 'PATIENT_NOT_FOUND';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(org::text || ':patient_clinical:' || patient_id, 303));
  select * into rec from public.linkare_records
    where organization_id = org and kind = 'patient_clinical' and id = patient_id for update;
  meds := coalesce(rec.payload->'medications', '[]'::jsonb);
  med := jsonb_build_object(
    'id', med_id, 'name', trim(input->>'name'), 'doseValue', dose_value, 'doseUnit', dose_unit,
    'dose', case when dose_value is null then 'Dosis no registrada' else concat_ws(' ', dose_value, nullif(dose_unit, '')) end,
    'frequency', med_frequency,
    'frequencySlots', case when med_frequency = '' then '[]'::jsonb else coalesce(input->'frequencySlots', '[]'::jsonb) end,
    'customFrequency', case when custom_frequency = med_frequency then custom_frequency else '' end,
    'route', trim(input->>'route'), 'startDate', coalesce(nullif(input->>'startDate', ''), at_time::date::text),
    'status', 'pending_review', 'source', 'secretary_report',
    'reportedNotes', left(coalesce(input->>'notes', input->>'reportedNotes', ''), 2000),
    'createdBy', auth.uid(), 'createdAt', at_time, 'reviewedBy', null, 'reviewedAt', null,
    'doseHistory', '[]'::jsonb, 'events', jsonb_build_array(jsonb_build_object('type', 'captured', 'at', at_time, 'by', auth.uid()))
  );
  perform set_config('linkare.medication_capture', 'on', true);
  next_revision := coalesce(rec.revision, 0) + 1;
  insert into public.linkare_records(organization_id, kind, id, payload, revision, deleted, updated_by)
    values (org, 'patient_clinical', patient_id, coalesce(rec.payload, '{}'::jsonb) || jsonb_build_object('medications', meds || jsonb_build_array(med)), next_revision, false, auth.uid())
    on conflict (organization_id, kind, id) do update set payload = excluded.payload, revision = excluded.revision,
      deleted = false, updated_at = now(), updated_by = auth.uid();
  insert into public.linkare_audit_v3(organization_id, actor_id, action, kind, record_id, revision, fingerprint)
    values (org, auth.uid(), 'medication.captured', 'patient_clinical', patient_id, next_revision, encode(sha256(convert_to(med::text, 'UTF8')), 'hex'));
  return jsonb_build_object('id', med_id, 'revision', next_revision);
end $$;

revoke all on function public.linkare_capture_medication_v1(uuid,text,jsonb) from public, anon;
grant execute on function public.linkare_capture_medication_v1(uuid,text,jsonb) to authenticated;
