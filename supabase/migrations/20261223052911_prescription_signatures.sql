begin;

create table linkare_private.rx_signature_images_v1 (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  doctor_id uuid not null references auth.users(id),
  png bytea not null check (octet_length(png) between 68 and 262144
    and substring(png from 1 for 24) = decode('89504e470d0a1a0a0000000d49484452000002d0000000f0','hex')
    and substring(png from octet_length(png)-11 for 12) = decode('0000000049454e44ae426082','hex')),
  created_at timestamptz not null default now(),
  active boolean not null default true
);
create unique index rx_signature_one_active_v1 on linkare_private.rx_signature_images_v1(organization_id,doctor_id) where active;

create table linkare_private.rx_signatures_v1 (
  organization_id uuid not null references public.organizations(id),
  patient_id text not null,
  rx_id text not null,
  revision bigint not null,
  image_id uuid not null references linkare_private.rx_signature_images_v1(id),
  signer_id uuid not null references auth.users(id),
  signer_name text not null,
  signed_at timestamptz not null default now(),
  document jsonb not null,
  primary key(organization_id,patient_id,rx_id,revision)
);
create index rx_signed_image_v1 on linkare_private.rx_signatures_v1(image_id);
alter table linkare_private.rx_signature_images_v1 enable row level security;
alter table linkare_private.rx_signatures_v1 enable row level security;
revoke all on linkare_private.rx_signature_images_v1,linkare_private.rx_signatures_v1 from public,anon,authenticated;

create function linkare_private.rx_can_sign_v1(org uuid) returns boolean
language sql stable set search_path='' as $$
  select auth.uid() is not null and coalesce(public.linkare_role_v3(org) in ('owner','psychiatrist','doctor'),false)
    and public.linkare_permission_v3(org,'prescriptionsCreate')
$$;
create function linkare_private.rx_png_url_v1(png bytea) returns text
language sql immutable strict set search_path='' as $$
  select 'data:image/png;base64,'||replace(encode(png,'base64'),chr(10),'')
$$;

create function public.linkare_my_rx_signature_v1(org uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not linkare_private.rx_can_sign_v1(org) then raise exception 'ACCESS_DENIED' using errcode='42501'; end if;
  return (select jsonb_build_object('id',id,'image',linkare_private.rx_png_url_v1(png))
    from linkare_private.rx_signature_images_v1 where organization_id=org and doctor_id=auth.uid() and active);
end $$;

create function public.linkare_set_rx_signature_v1(org uuid,p_expected_id uuid,p_image text) returns uuid
language plpgsql security definer set search_path='' as $$
declare current_id uuid; new_id uuid;
begin
  perform 1 from public.organization_members where organization_id=org and user_id=auth.uid() and active for update;
  if not found or not linkare_private.rx_can_sign_v1(org) then raise exception 'ACCESS_DENIED' using errcode='42501'; end if;
  select id into current_id from linkare_private.rx_signature_images_v1 where organization_id=org and doctor_id=auth.uid() and active;
  if current_id is distinct from p_expected_id then raise exception 'RX_SIGNATURE_CHANGED'; end if;
  if p_image is not null and (length(p_image)>349550 or p_image !~ '^data:image/png;base64,[A-Za-z0-9+/]+={0,2}$') then
    raise exception 'RX_SIGNATURE_IMAGE_INVALID';
  end if;
  update linkare_private.rx_signature_images_v1 set active=false where id=current_id;
  if p_image is not null then
    insert into linkare_private.rx_signature_images_v1(organization_id,doctor_id,png)
    values(org,auth.uid(),decode(substr(p_image,23),'base64')) returning id into new_id;
  end if;
  return new_id;
exception when check_violation or invalid_parameter_value then raise exception 'RX_SIGNATURE_IMAGE_INVALID';
end $$;

-- Limit the snapshot to fields used by the printed document. The chart and private observations stay out.
create function linkare_private.rx_document_v1(org uuid,patient text,rxid text) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object(
    'patient',jsonb_build_object('name',a.payload->>'name'),
    'organization',jsonb_build_object('name',o.name,'clinician',rx->>'doctorName') || (select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) from jsonb_each(coalesce(profile.payload,'{}'))
      where key=any(array['name','clinician','specialty','professionalLicense','address','phone','phones','clinicLogo','email','prescriptionFooter'])),
    'prescription',(select jsonb_object_agg(key,value) from jsonb_each(rx) where key=any(array[
      'id','number','createdBy','revision','date','doctorName','items','generalInstructions','status','archivedAt','voidReason','archiveReason'])))
  from public.linkare_records a
  join public.organizations o on o.id=a.organization_id
  join public.linkare_records c on (c.organization_id,c.id)=(a.organization_id,a.id) and c.kind='patient_clinical' and not c.deleted
  left join public.linkare_records profile on profile.organization_id=org and profile.kind='profile' and profile.id='clinic' and not profile.deleted
  cross join lateral jsonb_array_elements(coalesce(c.payload->'prescriptions','[]')) rx
  where a.organization_id=org and a.id=patient and a.kind='patient_admin' and not a.deleted and rx->>'id'=rxid
$$;

create function public.linkare_rx_print_v1(org uuid,p_patient_id text,p_rx_id text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare doc jsonb; rx jsonb; mark jsonb; saved_doc jsonb;
begin
  if auth.uid() is null or not public.linkare_permission_v3(org,'patientsView') or not
    (public.linkare_permission_v3(org,'clinicalView') or public.linkare_permission_v3(org,'prescriptionsEdit')) then
    raise exception 'ACCESS_DENIED' using errcode='42501';
  end if;
  doc:=linkare_private.rx_document_v1(org,p_patient_id,p_rx_id); rx:=doc->'prescription';
  if doc is null then raise exception 'RX_NOT_FOUND'; end if;
  if coalesce(rx->>'status','active')<>'voided' and nullif(rx->>'archivedAt','') is null then
    select s.document,jsonb_build_object('image',linkare_private.rx_png_url_v1(i.png),'signedAt',s.signed_at,'name',s.signer_name)
      into saved_doc,mark from linkare_private.rx_signatures_v1 s
      join linkare_private.rx_signature_images_v1 i on i.id=s.image_id
      where s.organization_id=org and s.patient_id=p_patient_id and s.rx_id=p_rx_id
        and s.revision=coalesce((rx->>'revision')::bigint,1) and s.document->'prescription'=rx;
  end if;
  return coalesce(saved_doc,doc)||jsonb_build_object('signature',mark,'reviewToken',encode(sha256(convert_to(doc::text,'UTF8')),'hex'));
end $$;

create function public.linkare_sign_rx_v1(org uuid,p_patient_id text,p_rx_id text,p_review_token text,p_image_id uuid) returns timestamptz
language plpgsql security definer set search_path='' as $$
declare doc jsonb; rx jsonb; signer text; revision_no bigint; stamped timestamptz;
begin
  select coalesce(nullif(trim(m.display_name),''),'Profesional tratante') into signer from public.organization_members m
    where m.organization_id=org and m.user_id=auth.uid() and m.active for share;
  if not found or not linkare_private.rx_can_sign_v1(org) then raise exception 'ACCESS_DENIED' using errcode='42501'; end if;
  perform 1 from public.linkare_records where organization_id=org and id=p_patient_id and kind='patient_clinical' and not deleted for update;
  doc:=linkare_private.rx_document_v1(org,p_patient_id,p_rx_id); rx:=doc->'prescription';
  if doc is null then raise exception 'RX_NOT_FOUND'; end if;
  if (rx->>'createdBy') is distinct from auth.uid()::text then raise exception 'RX_OTHER_AUTHOR' using errcode='42501'; end if;
  if rx->>'status'='voided' or nullif(rx->>'archivedAt','') is not null then raise exception 'PRESCRIPTION_VOIDED'; end if;
  if p_review_token is distinct from encode(sha256(convert_to(doc::text,'UTF8')),'hex') then raise exception 'RX_REVIEW_CHANGED'; end if;
  revision_no:=coalesce((rx->>'revision')::bigint,1);
  select signed_at into stamped from linkare_private.rx_signatures_v1 where
    organization_id=org and patient_id=p_patient_id and rx_id=p_rx_id and revision=revision_no and document->'prescription'=rx;
  if found then return stamped; end if;
  perform 1 from linkare_private.rx_signature_images_v1 where id=p_image_id and organization_id=org and doctor_id=auth.uid() and active;
  if not found then raise exception 'RX_SIGNATURE_CHANGED'; end if;
  insert into linkare_private.rx_signatures_v1(organization_id,patient_id,rx_id,revision,image_id,signer_id,signer_name,document)
    values(org,p_patient_id,p_rx_id,revision_no,p_image_id,auth.uid(),signer,doc) returning signed_at into stamped;
  return stamped;
end $$;

revoke all on function linkare_private.rx_can_sign_v1(uuid),linkare_private.rx_png_url_v1(bytea),
  linkare_private.rx_document_v1(uuid,text,text) from public,anon,authenticated;
revoke all on function public.linkare_my_rx_signature_v1(uuid),public.linkare_set_rx_signature_v1(uuid,uuid,text),
  public.linkare_rx_print_v1(uuid,text,text),public.linkare_sign_rx_v1(uuid,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.linkare_my_rx_signature_v1(uuid),public.linkare_set_rx_signature_v1(uuid,uuid,text),
  public.linkare_rx_print_v1(uuid,text,text),public.linkare_sign_rx_v1(uuid,text,text,text,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
