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

async function openMedications() {
  await page.getByRole('button', { name: 'Pacientes', exact: true }).click();
  await page.getByRole('button', { name: 'Todos', exact: true }).click();
  await page.locator('[data-tour="patients-search"]').fill(patientName);
  await page.getByText(patientName, { exact: true }).first().click();
  await page.getByRole('tab', { name: 'Medicamentos', exact: true }).click();
}

try {
  await page.goto(origin);
  await page.locator('input[type=email]').fill('owner@example.invalid');
  await page.locator('input[type=password]').fill('qa-password-123');
  await page.getByRole('button', { name: 'Ingresar a Linkare', exact: true }).click();
  await page.getByRole('button', { name: 'Pacientes', exact: true }).click();
  await page.getByRole('button', { name: 'Nuevo paciente', exact: true }).first().click();
  await page.getByLabel('Nombre completo').fill(patientName);
  await page.getByRole('spinbutton', { name: 'Edad', exact: true }).fill('32');
  await page.getByLabel('Diagnóstico principal').fill('Prueba ficticia de dosis opcional');
  await submit('Crear paciente');
  await page.getByRole('tab', { name: 'Medicamentos', exact: true }).click();
  for (let index = 1; index <= 5; index++) {
    await page.getByRole('button', { name: 'Agregar medicamento', exact: true }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('textbox', { name: 'Medicamento', exact: true }).fill(`QA Sin dosis (${index})`);
    const dose = dialog.getByRole('textbox', { name: 'Dosis', exact: true });
    assert.equal(await dose.inputValue(), '');
    assert.equal(await dose.evaluate(input => input.required), false);
    await submit('Agregar medicamento');
    const card = page.locator('.medication-card').filter({ hasText: `QA Sin dosis (${index})` });
    await card.locator('.medication-main-dose strong').getByText('Dosis no registrada', { exact: true }).waitFor();
  }
  await page.reload();
  await openMedications();
  assert.equal(await page.locator('.medication-card').count(), 5);
  assert.equal(await page.locator('.medication-main-dose strong').filter({ hasText: 'Dosis no registrada' }).count(), 5);

  let card = page.locator('.medication-card').filter({ hasText: 'QA Sin dosis (1)' });
  await card.getByRole('button', { name: 'Editar medicamento', exact: true }).click();
  await page.getByRole('dialog').getByRole('textbox', { name: 'Dosis', exact: true }).fill('5');
  await submit('Guardar corrección');
  await card.locator('.medication-main-dose strong').getByText('5 mg', { exact: true }).waitFor();
  await card.getByRole('button', { name: 'Editar medicamento', exact: true }).click();
  await page.getByRole('dialog').getByRole('textbox', { name: 'Dosis', exact: true }).fill('');
  await submit('Guardar corrección');
  await page.reload();
  await openMedications();
  card = page.locator('.medication-card').filter({ hasText: 'QA Sin dosis (1)' });
  await card.locator('.medication-main-dose strong').getByText('Dosis no registrada', { exact: true }).waitFor();
  await card.locator('.dose-history-mini').getByText('5 mg', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS: five medications without a dose survive reload; a recorded dose can be added and cleared with history.');
} finally {
  await browser.close();
}
