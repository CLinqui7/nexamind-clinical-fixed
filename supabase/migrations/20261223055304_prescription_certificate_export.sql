begin;

-- Retired clients must not upload a facsimile or attest a new prescription with one.
-- The original tables and read-only print path retain existing historical records.
revoke execute on function public.linkare_my_rx_signature_v1(uuid),
  public.linkare_set_rx_signature_v1(uuid,uuid,text),
  public.linkare_sign_rx_v1(uuid,text,text,text,uuid) from public,anon,authenticated,service_role;

create function public.linkare_rx_for_certificate_v1(org uuid,p_patient_id text,p_rx_id text,p_review_token text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare printable jsonb; rx jsonb;
begin
  if not linkare_private.rx_can_sign_v1(org) then
    raise exception 'ACCESS_DENIED' using errcode='42501';
  end if;
  printable:=public.linkare_rx_print_v1(org,p_patient_id,p_rx_id);
  rx:=printable->'prescription';
  if rx->>'createdBy' is distinct from auth.uid()::text then
    raise exception 'RX_OTHER_AUTHOR' using errcode='42501';
  end if;
  if rx->>'status'='voided' or nullif(rx->>'archivedAt','') is not null then
    raise exception 'PRESCRIPTION_VOIDED';
  end if;
  if p_review_token is distinct from printable->>'reviewToken' then
    raise exception 'RX_REVIEW_CHANGED';
  end if;
  return printable - 'signature' - 'reviewToken';
end $$;

revoke all on function public.linkare_rx_for_certificate_v1(uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.linkare_rx_for_certificate_v1(uuid,text,text,text) to authenticated;

notify pgrst,'reload schema';
commit;
