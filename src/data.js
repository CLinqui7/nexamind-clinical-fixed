import { normalizePatientV2 } from './v2features.js';
import { normalizePracticePhones } from './practice.js';
import { CALENDAR_DEFINITIONS } from './domain/permissions.js';
const defaultClinicLogo = '/assets/linkare-symbol-v2.png';
const legacyDefaultClinicLogos = new Set(['/assets/linkare-logo.jpg','/assets/linkare-wordmark.png']);
const runtimeEnv = import.meta.env ?? {};
const DAY = 24 * 60 * 60 * 1000;

export const SCALE_CATALOG = [
  { code: 'PHQ-9', label: 'Síntomas depresivos', min: 0, max: 27, direction: 'lower' },
  { code: 'GAD-7', label: 'Ansiedad', min: 0, max: 21, direction: 'lower' },
  { code: 'YMRS', label: 'Síntomas maníacos', min: 0, max: 60, direction: 'lower' },
  { code: 'ASRS', label: 'Síntomas de TDAH', min: 0, max: 24, direction: 'lower' },
  { code: 'PANSS', label: 'Síntomas psicóticos', min: 30, max: 210, direction: 'lower' },
  { code: 'Y-BOCS', label: 'Síntomas obsesivo-compulsivos', min: 0, max: 40, direction: 'lower' },
  { code: 'ISI', label: 'Insomnio', min: 0, max: 28, direction: 'lower' },
  { code: 'SDS', label: 'Dificultad funcional', min: 0, max: 30, direction: 'lower' },
  { code: 'CGI-S', label: 'Gravedad clínica global', min: 1, max: 7, direction: 'lower' },
];

export const MEDICATION_CLASSES = [
  'ISRS', 'IRSN', 'Antidepresivo atípico', 'Antipsicótico', 'Estabilizador del ánimo',
  'Estimulante', 'No estimulante para TDAH', 'Benzodiazepina', 'Hipnótico', 'Otro',
];

export const FREQUENCIES = [
  'cada mañana', 'al mediodía', 'cada tarde', 'cada noche', 'cada 12 horas', 'cada 8 horas', 'una vez al día',
  'dos veces al día', 'según necesidad (PRN)', 'otra',
];

export const COMMON_ADVERSE_EFFECTS = [
  'Náusea', 'Somnolencia', 'Insomnio', 'Aumento de peso', 'Pérdida de peso',
  'Disminución de apetito', 'Aumento de apetito', 'Disfunción sexual', 'Temblor',
  'Inquietud o acatisia', 'Rigidez o parkinsonismo', 'Mareo', 'Cefalea',
  'Estreñimiento', 'Boca seca', 'Palpitaciones', 'Dificultad cognitiva', 'Otro',
];


export function isoDate(offset = 0, hour = 9, minute = 0) {
  const date = new Date();
  date.setHours(hour, minute, 0, 0);
  date.setTime(date.getTime() + offset * DAY);
  return date.toISOString();
}

export function dateOnly(offset = 0) {
  return isoDate(offset).slice(0, 10);
}

const assessment = (code, label, values, offsets, direction = 'lower') => ({
  code,
  label,
  direction,
  points: values.map((value, index) => ({ date: isoDate(offsets[index], 8), value })),
});

export function createEmptyData() { return normalizeData({ users: [], patients: [], appointments: [], alerts: [], payments: [] }); }


function getInitials(name = '') {
  return String(name).trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]?.toUpperCase()).join('') || 'NM';
}

export function formatMedicationDose(value, unit) {
  if (value == null || value === '') return 'Dosis no registrada';
  return unit ? `${value} ${unit}` : String(value);
}

function parseDose(dose = '') {
  const match = String(dose).match(/([0-9]+(?:[.,][0-9]+)?)\s*([a-zA-Zµ]+)?/);
  return {
    value: match ? Number(match[1].replace(',', '.')) : null,
    unit: match?.[2] || '',
  };
}

function firstDoseFromTimeline(patient) {
  const entries = [...(patient.timeline || [])]
    .filter(item => item.type === 'medication')
    .sort((a, b) => new Date(a.date) - new Date(b.date));
  for (const item of entries) {
    const parsed = parseDose(item.title);
    if (parsed.value !== null) return { ...parsed, date: item.date, reason: item.title };
  }
  return null;
}

function normalizeMedication(medication, patient, index = 0) {
  const verifiedLegacy = medication?.source === 'foxpro_verified';
  const parsed = parseDose(medication?.dose);
  const doseValue = medication?.doseValue ?? parsed.value;
  const doseUnit = medication?.doseUnit ?? parsed.unit;
  const initial = firstDoseFromTimeline(patient);
  const currentDose = medication?.dose || formatMedicationDose(doseValue, doseUnit);
  const doseHistory = Array.isArray(medication?.doseHistory) && (medication.doseHistory.length || medication.source === 'secretary_report')
    ? medication.doseHistory
    : [
        ...(initial ? [{ id: `dh_${patient.id}_${index}_0`, date: initial.date, doseValue: initial.value, doseUnit: initial.unit, dose: formatMedicationDose(initial.value, initial.unit), reason: initial.reason }] : []),
        { id: `dh_${patient.id}_${index}_1`, date: verifiedLegacy ? (medication?.reviewedAt || null) : (medication?.startDate || patient.lastVisit || new Date().toISOString()), doseValue, doseUnit, dose: currentDose, reason: verifiedLegacy ? 'Dosis confirmada en revisión histórica' : 'Dosis actual registrada' },
      ].filter((item, position, array) => position === 0 || item.dose !== array[position - 1].dose);

  return {
    id: medication?.id || `med_${patient.id}_${index}`,
    name: medication?.name || 'Medicamento sin nombre',
    class: medication?.class || 'Otro',
    dose: currentDose,
    doseValue,
    doseUnit,
    frequency: medication?.frequency || '',
    frequencySlots: Array.isArray(medication?.frequencySlots) ? medication.frequencySlots : [],
    customFrequency: medication?.customFrequency || '',
    route: medication?.route || 'oral',
    indication: medication?.indication || patient.diagnosis || 'Sin indicación registrada',
    startDate: verifiedLegacy ? (medication?.startDate || null) : (medication?.startDate || patient.lastVisit || new Date().toISOString()),
    endDate: medication?.endDate || null,
    status: ({held:'suspended',stopped:'discontinued'})[medication?.status] || medication?.status || 'active',
    isPrimary: medication?.isPrimary ?? index === 0,
    isPrn: medication?.isPrn ?? /PRN|necesidad/i.test(currentDose + ' ' + (medication?.frequency || '')),
    notes: medication?.notes || medication?.clinicalNotes || medication?.reportedNotes || '',
    clinicalNotes: medication?.clinicalNotes || medication?.notes || '',
    internalNotes: medication?.internalNotes || '',
    reportedNotes: medication?.reportedNotes || '',
    source: medication?.source || 'clinical',
    sourceMentionId: medication?.sourceMentionId || null,
    sourceHistoryId: medication?.sourceHistoryId || null,
    sourceBatchId: medication?.sourceBatchId || null,
    createdBy: medication?.createdBy || null,
    createdAt: medication?.createdAt || null,
    reviewedBy: medication?.reviewedBy || null,
    reviewedAt: medication?.reviewedAt || null,
    correctedBy: medication?.correctedBy || null,
    correctedAt: medication?.correctedAt || null,
    corrections: Array.isArray(medication?.corrections) ? medication.corrections.map(item => ({ ...item })) : [],
    events: Array.isArray(medication?.events) ? medication.events : [],
    doseHistory,
    archivedAt: medication?.archivedAt || null,
    archivedBy: medication?.archivedBy || null,
    archiveReason: medication?.archiveReason || '',
  };
}

export function normalizePatient(patient = {}) {
  const historical=(patient.dataQuality==='historical'||patient.sourceSummary?.system==='FoxPro')&&patient.historicalProfile?.mergedRecordAge===undefined;
  const sourceMedications = Array.isArray(patient.medications) && patient.medications.length
    ? patient.medications
    : patient.medication && patient.medication.name && patient.medication.name !== 'Sin medicamento'
      ? [patient.medication]
      : [];
  const medications = sourceMedications.map((medication, index) => normalizeMedication(medication, patient, index));
  const primary = medications.find(item => !item.archivedAt && item.isPrimary && item.status === 'active') || medications.find(item => !item.archivedAt && item.status === 'active') || null;
  medications.forEach(item => { item.isPrimary = Boolean(primary && item.id === primary.id); });

  const vitals = patient.vitals || {};
  const vitalsHistory = Array.isArray(patient.vitalsHistory) && patient.vitalsHistory.length
    ? patient.vitalsHistory
    : Object.keys(vitals).length
      ? [{ id: `vital_${patient.id || Date.now()}_0`, date: patient.lastVisit || new Date().toISOString(), ...vitals }]
      : [];

  return {
    id: patient.id || `p_${Date.now()}`,
    initials: patient.initials || getInitials(patient.name),
    name: patient.name || 'Paciente sin nombre',
    age: historical ? (Number.isFinite(Number(patient.age))&&Number(patient.age)>0?Number(patient.age):null) : Number(patient.age) || 0,
    sex: patient.sex || 'No registrado',
    phone: patient.phone || '',
    email: patient.email || '',
    photo: patient.photo || '',
    consultationFeeCents: patient.consultationFeeCents !== null && patient.consultationFeeCents !== undefined && patient.consultationFeeCents !== '' && Number.isSafeInteger(Number(patient.consultationFeeCents)) && Number(patient.consultationFeeCents) >= 0 ? Number(patient.consultationFeeCents) : null,
    insurance: {
      hasInsurance: Boolean(patient.insurance?.hasInsurance),
      provider: patient.insurance?.provider || '',
      plan: patient.insurance?.plan || '',
      memberId: patient.insurance?.memberId || '',
      policyNumber: patient.insurance?.policyNumber || '',
      authorizationRequired: Boolean(patient.insurance?.authorizationRequired),
      copay: patient.insurance?.copay || '',
      notes: patient.insurance?.notes || '',
    },
    diagnosis: patient.diagnosis || (historical ? 'No registrado en la fuente histórica' : ''),
    diagnosisCode: patient.diagnosisCode || (historical ? 'No registrado' : 'Sin código'),
    risk: patient.risk || (historical ? 'unrecorded' : 'low'),
    status: patient.status || (historical ? 'unrecorded' : 'stable'),
    clinician: patient.clinician || '',
    lastVisit: patient.lastVisit || (historical ? null : new Date().toISOString()),
    nextVisit: patient.nextVisit || null,
    medications,
    medication: primary || (historical ? null : {
      id: `none_${patient.id || Date.now()}`,
      name: 'Sin medicamento', class: 'No asignado', dose: '—', doseValue: null, doseUnit: '',
      frequency: '—', startDate: patient.lastVisit || new Date().toISOString(), indication: '—', status: 'inactive', doseHistory: [],
    }),
    assessments: Array.isArray(patient.assessments) ? patient.assessments : [],
    adherence: patient.adherence!==null&&patient.adherence!==undefined&&Number.isFinite(Number(patient.adherence)) ? Number(patient.adherence) : historical ? null : 0,
    functioningChange: patient.functioningChange!==null&&patient.functioningChange!==undefined&&Number.isFinite(Number(patient.functioningChange)) ? Number(patient.functioningChange) : historical ? null : 0,
    sleepBaseline: Number.isFinite(Number(patient.sleepBaseline)) ? Number(patient.sleepBaseline) : null,
    sleepCurrent: Number.isFinite(Number(patient.sleepCurrent)) ? Number(patient.sleepCurrent) : null,
    appetite: patient.appetite || 'No registrado',
    vitals,
    vitalsHistory,
    adverseEvents: Array.isArray(patient.adverseEvents) ? patient.adverseEvents.map((item, index) => ({ id: item.id || `ae_${patient.id}_${index}`, medicationId: item.medicationId || primary?.id || null, ...item })) : [],
    labs: Array.isArray(patient.labs) ? patient.labs.map((item, index) => ({ id: item.id || `lab_${patient.id}_${index}`, ...item })) : [],
    timeline: Array.isArray(patient.timeline) ? patient.timeline : [],
    medicationEvents: Array.isArray(patient.medicationEvents) ? patient.medicationEvents : [],
    followUps: Array.isArray(patient.followUps) ? patient.followUps : [],
    archived: Boolean(patient.archived),
    archivedAt: patient.archivedAt || null,
    archivedBy: patient.archivedBy || null,
    archiveReason: patient.archiveReason || '',
    notes: Array.isArray(patient.notes) ? patient.notes : [],
    prescriptions: Array.isArray(patient.prescriptions) ? patient.prescriptions.map((item, index) => ({ ...item, id: item.id || `rx_${patient.id}_${index}`, items: Array.isArray(item.items) ? item.items : [] })) : [],
    dataQuality:patient.dataQuality||null,
    sourceSummary:patient.sourceSummary?{...patient.sourceSummary}:null,
    historicalProfile:patient.historicalProfile?structuredClone(patient.historicalProfile):null,
    ...normalizePatientV2(patient),
    createdAt: patient.createdAt || patient.lastVisit || (historical ? null : new Date().toISOString()),
    updatedAt: patient.updatedAt || (historical ? null : new Date().toISOString()),
  };
}

export function normalizeData(input = {}) {
  const users = Array.isArray(input.users) ? input.users.map(user => ({
    id: user.id, name: user.name || 'Profesional', email: user.email || '',
    phone: user.phone || '', title: user.title || '', role: user.role || 'read_only',
    active: user.active !== false, avatar: user.avatar || '', permissions: user.permissions || {},
    createdAt: user.createdAt || null, updatedAt: user.updatedAt || null,
  })) : [];
  const doctor = users.find(user => user.role === 'owner') || {};
  return {
    version: 3,
    organization: {
      name: input.organization?.name || 'Linkare',
      clinician: input.organization?.clinician || doctor.name || '',
      specialty: input.organization?.specialty || doctor.title || 'Psiquiatría',
      professionalLicense: input.organization?.professionalLicense || '',
      address: input.organization?.address || '',
      phone: input.organization?.phone || '',
      phones: normalizePracticePhones(input.organization || {}),
      email: input.organization?.email || '',
      website: input.organization?.website || '',
      clinicLogo: !input.organization?.clinicLogo || legacyDefaultClinicLogos.has(input.organization.clinicLogo) ? defaultClinicLogo : input.organization.clinicLogo,
      doctorPhoto: input.organization?.doctorPhoto || doctor.avatar || '',
      prescriptionFooter: input.organization?.prescriptionFooter || 'Documento emitido para revisión, firma y sello del profesional tratante.',
      updatedAt: input.organization?.updatedAt || null,
    },
    users,
    calendars: (Array.isArray(input.calendars) && input.calendars.length ? input.calendars : CALENDAR_DEFINITIONS.map(item=>({id:`calendar_${item.code}`,...item,isActive:true}))).map(calendar=>({
      id:String(calendar.id),code:calendar.code,name:calendar.name,visualKey:calendar.visualKey||CALENDAR_DEFINITIONS.find(item=>item.code===calendar.code)?.visualKey||'calendar',isActive:calendar.isActive!==false,
    })),
    patients: Array.isArray(input.patients) ? input.patients.map(normalizePatient) : [],
    appointments: Array.isArray(input.appointments) ? input.appointments.map(item => ({ ...item, calendarId:item.calendarId||null,eventType:item.eventType||'appointment',reminderLog: Array.isArray(item.reminderLog) ? item.reminderLog : [] })) : [],
    alerts: Array.isArray(input.alerts) ? input.alerts.map(item => ({ ...item })) : [],
    billing: {
      planName: input.billing?.planName || 'Plan Profesional Linkare',
      planDescription: input.billing?.planDescription || 'Licencia anual de la plataforma Linkare para gestión clínica.',
      subscriptionPrice: Number(input.billing?.subscriptionPrice ?? input.billing?.consultationFee) || 400,
      billingCycle: input.billing?.billingCycle || 'anual',
      currency: input.billing?.currency || 'USD',
      payerName: input.billing?.payerName || input.organization?.clinician || doctor.name || '',
      payerEmail: input.billing?.payerEmail || input.organization?.email || doctor.email || '',
      wompiEnabled: Boolean(input.billing?.wompiEnabled || (runtimeEnv.VITE_SUPABASE_URL && runtimeEnv.VITE_SUPABASE_ANON_KEY)),
      manualCheckoutUrl: input.billing?.manualCheckoutUrl || input.billing?.wompiCheckoutUrl || '',
      note: input.billing?.note || 'La licencia se renueva una vez al año mediante un enlace único de Wompi.',
      planTier: input.billing?.planTier || 'professional',
      subscriptionStatus: input.billing?.subscriptionStatus || 'inactive',
      currentPeriodStart: input.billing?.currentPeriodStart || null,
      currentPeriodEnd: input.billing?.currentPeriodEnd || null,
      nextRenewalAt: input.billing?.nextRenewalAt || input.billing?.currentPeriodEnd || null,
      graceUntil: input.billing?.graceUntil || null,
      autoRenew: Boolean(input.billing?.autoRenew),
    },
    payments: Array.isArray(input.payments) ? input.payments.map(item => ({ ...item })) : [],
    settings: {
      ...(input.settings || {}),
      theme: input.settings?.theme || 'light',
      googleConnected: Boolean(input.settings?.googleConnected),
      requireLogin: true,
      simpleMode: input.settings?.simpleMode ?? true,
      largeText: input.settings?.largeText ?? false,
      reducedMotion: input.settings?.reducedMotion ?? false,
      activeUserId: input.settings?.activeUserId || null,
      reminderHours: Array.isArray(input.settings?.reminderHours) && input.settings.reminderHours.length
        ? [...new Set(input.settings.reminderHours.map(Number).filter(value => Number.isFinite(value) && value > 0))]
        : [24, 8],
      reminderChannels: Array.isArray(input.settings?.reminderChannels) && input.settings.reminderChannels.length
        ? [...new Set(input.settings.reminderChannels.map(value => String(value).trim()).filter(Boolean))]
        : ['whatsapp'],
      palette: { milk: '#FCFDF6', ceil: '#8FACCB', midnight: '#05316E', ...(input.settings?.palette || {}) },
    },
  };
}
