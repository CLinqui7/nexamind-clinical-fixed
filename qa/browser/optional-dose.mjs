import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ channel: process.env.LINKARE_BROWSER || 'msedge', headless: true });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
const patientName = `QA Dosis opcional ${Date.now()}`;
const origin = process.env.LINKARE_QA_ORIGIN || 'http://127.0.0.1:4183';
assert.equal(new URL(origin).hostname, '127.0.0.1');

async function submit(name) {
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name, exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
}

async function openChart(tab = page) {
  await tab.getByRole('button', { name: 'Pacientes', exact: true }).click();
  await tab.getByRole('button', { name: 'Todos', exact: true }).click();
  await tab.locator('[data-tour="patients-search"]').fill(patientName);
  await tab.getByText(patientName, { exact: true }).first().click();
}

async function openMedications() {
  await openChart();
  await page.getByRole('tab', { name: 'Medicamentos', exact: true }).click();
}

async function checkSelectors(dialog, unit = '', frequency = '') {
  for (const [name, value] of [['Unidad', unit], ['Frecuencia', frequency]]) {
    const select = dialog.getByRole('combobox', { name, exact: true });
    assert.equal(await select.inputValue(), value);
    assert.equal(await select.locator('option:checked').innerText(), value || 'Seleccionar');
  }
}

async function login(tab, email) {
  await tab.goto(origin);
  await tab.locator('input[type=email]').fill(email);
  await tab.locator('input[type=password]').fill('qa-password-123');
  await tab.getByRole('button', { name: 'Ingresar a Linkare', exact: true }).click();
}

try {
  await login(page, 'owner@example.invalid');
  await page.getByRole('button', { name: 'Pacientes', exact: true }).click();
  await page.getByRole('button', { name: 'Nuevo paciente', exact: true }).first().click();
  await page.getByLabel('Nombre completo').fill(patientName);
  await page.getByRole('spinbutton', { name: 'Edad', exact: true }).fill('32');
  const diagnosis = page.getByLabel('Diagnóstico principal');
  assert.equal(await diagnosis.inputValue(), '');
  assert.equal(await diagnosis.evaluate(input => input.required), false);
  await submit('Crear paciente');
  await page.reload();
  await openChart();
  await page.getByRole('button', { name: 'Datos y seguro' }).click();
  assert.equal(await diagnosis.inputValue(), '');
  await diagnosis.fill('Diagnóstico posterior de prueba');
  await submit('Guardar cambios');
  await page.reload();
  await openChart();
  await page.getByRole('button', { name: 'Datos y seguro' }).click();
  assert.equal(await diagnosis.inputValue(), 'Diagnóstico posterior de prueba');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click();
  await page.getByRole('tab', { name: 'Medicamentos', exact: true }).click();
  const cases = [
    { unit: '', frequency: '' },
    { unit: 'mg', frequency: '' },
    { unit: '', frequency: 'cada mañana' },
    { unit: 'mL', frequency: 'cada noche' },
    { unit: '', frequency: 'otra', custom: 'En días alternos' },
  ];
  for (const [index, example] of cases.entries()) {
    await page.getByRole('button', { name: 'Agregar medicamento', exact: true }).first().click();
    const dialog = page.getByRole('dialog');
    await checkSelectors(dialog);
    const name = `QA Sin dosis (${index + 1})`;
    await dialog.getByRole('textbox', { name: 'Medicamento', exact: true }).fill(name);
    const dose = dialog.getByRole('textbox', { name: 'Dosis', exact: true });
    assert.equal(await dose.inputValue(), '');
    assert.equal(await dose.evaluate(input => input.required), false);
    if (example.unit) await dialog.getByRole('combobox', { name: 'Unidad', exact: true }).selectOption(example.unit);
    if (example.frequency) await dialog.getByRole('combobox', { name: 'Frecuencia', exact: true }).selectOption(example.frequency);
    if (example.custom) await dialog.getByLabel('Frecuencia personalizada').fill(example.custom);
    await submit('Agregar medicamento');
    const card = page.locator('.medication-card').filter({ hasText: name });
    await card.locator('.medication-main-dose strong').getByText('Dosis no registrada', { exact: true }).waitFor();
  }
  await page.reload();
  await openMedications();
  assert.equal(await page.locator('.medication-card').count(), 5);
  assert.equal(await page.locator('.medication-main-dose strong').filter({ hasText: 'Dosis no registrada' }).count(), 5);
  for (const [index, example] of cases.entries()) {
    const item = page.locator('.medication-card').filter({ hasText: `QA Sin dosis (${index + 1})` });
    await item.getByRole('button', { name: 'Editar medicamento' }).click();
    await checkSelectors(page.getByRole('dialog'), example.unit, example.frequency);
    if (example.custom) assert.equal(await page.getByLabel('Frecuencia personalizada').inputValue(), example.custom);
    await page.getByRole('dialog').getByRole('button', { name: 'Cancelar' }).click();
  }

  let card = page.locator('.medication-card').filter({ hasText: 'QA Sin dosis (1)' });
  await card.getByRole('button', { name: 'Editar medicamento', exact: true }).click();
  await page.getByRole('dialog').getByRole('textbox', { name: 'Dosis', exact: true }).fill('5');
  await page.getByRole('combobox', { name: 'Unidad', exact: true }).selectOption('mg');
  await page.getByRole('combobox', { name: 'Frecuencia', exact: true }).selectOption('cada noche');
  await submit('Guardar corrección');
  await card.locator('.medication-main-dose strong').getByText('5 mg', { exact: true }).waitFor();
  await card.getByRole('button', { name: 'Editar medicamento', exact: true }).click();
  await checkSelectors(page.getByRole('dialog'), 'mg', 'cada noche');
  await page.getByRole('dialog').getByRole('textbox', { name: 'Dosis', exact: true }).fill('');
  await page.getByRole('combobox', { name: 'Unidad', exact: true }).selectOption('');
  await page.getByRole('combobox', { name: 'Frecuencia', exact: true }).selectOption('');
  await submit('Guardar corrección');
  await page.reload();
  await openMedications();
  card = page.locator('.medication-card').filter({ hasText: 'QA Sin dosis (1)' });
  await card.locator('.medication-main-dose strong').getByText('Dosis no registrada', { exact: true }).waitFor();
  await card.locator('.dose-history-mini').getByText('5 mg', { exact: true }).waitFor();
  await card.getByRole('button', { name: 'Cambiar dosis' }).click();
  await checkSelectors(page.getByRole('dialog'));
  const medications = page.getByRole('dialog').getByRole('combobox', { name: 'Medicamento', exact: true });
  await medications.selectOption({ label: 'QA Sin dosis (4) · Dosis no registrada' });
  await checkSelectors(page.getByRole('dialog'), 'mL', 'cada noche');
  await medications.selectOption({ label: 'QA Sin dosis (1) · Dosis no registrada' });
  await checkSelectors(page.getByRole('dialog'));
  await page.getByRole('textbox', { name: 'Nueva dosis', exact: true }).fill('1-0-1');
  await submit('Guardar cambio de dosis');
  await page.reload();
  await openMedications();
  await card.locator('.medication-main-dose strong').getByText('1-0-1', { exact: true }).waitFor();

  const secretary = await browser.newPage();
  secretary.on('pageerror', error => errors.push(error.message));
  const setup = await page.request.post(origin + '/__qa', { data: {
    user: '10000000-0000-4000-8000-000000000001', team: true,
    teamInput: { action: 'update', userId: '10000000-0000-4000-8000-000000000005', role: 'secretary', name: 'Secretaría QA', permissions: { patientsView: true, medicationsCapture: true } },
  } });
  assert.equal((await setup.json()).error, null);
  await login(secretary, 'secretary@example.invalid');
  await openChart(secretary);
  await secretary.getByRole('button', { name: 'Registrar medicamento informado' }).click();
  const capture = secretary.getByRole('dialog');
  await checkSelectors(capture);
  await capture.getByRole('textbox', { name: 'Medicamento', exact: true }).fill('QA informado sin pauta');
  await capture.getByRole('button', { name: 'Enviar a revisión' }).click();
  await capture.waitFor({ state: 'detached' });
  await secretary.reload();
  await openChart(secretary);
  await secretary.getByText('QA informado sin pauta', { exact: true }).waitFor();
  assert.equal(await secretary.getByText('Diagnóstico posterior de prueba').count(), 0);
  assert.deepEqual(errors, []);
  console.log('PASS: patient created without diagnosis and completed later; five optional regimens survive reload, editing, dose adjustments and secretary capture.');
} finally {
  await browser.close();
}
