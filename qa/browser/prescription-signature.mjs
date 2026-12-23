import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const origin=process.env.LINKARE_QA_ORIGIN || 'http://127.0.0.1:4173';
assert.equal(new URL(origin).hostname,'127.0.0.1');
const browser=await chromium.launch({channel:process.env.LINKARE_BROWSER || 'msedge',headless:true});
const context=await browser.newContext();
await context.addInitScript(()=>{
  const open=window.open.bind(window);
  window.open=(...args)=>{
    const child=open(...args);
    if(child)child.print=()=>{
      const mark=child.document.querySelector('.signature-block img');
      child.document.documentElement.dataset.qaPrint=mark ? (mark.complete && mark.naturalWidth>0?'firmada':'incompleta') : 'sin-firma';
    };
    return child;
  };
});
const page=await context.newPage();page.setDefaultTimeout(12000);
const name='Paciente firma QA '+Date.now();
const button=(n,where=page)=>where.getByRole('button',{name:n,exact:true});
async function login(role){
  await page.goto(origin);await page.locator('input[type=email]').fill(role+'@example.invalid');
  await page.locator('input[type=password]').fill('qa-password-123');
  await button('Ingresar a Linkare').click();await button('Pacientes').waitFor();
}
async function openPatient(role){
  await button('Pacientes').click();await button('Todos').click();
  await page.locator('[data-tour="patients-search"]').fill(name);await page.getByText(name,{exact:true}).first().click();
  if(role!=='secretary')await page.getByRole('tab',{name:'Recetas',exact:true}).click();
  await button('Imprimir').waitFor();
}
async function popup(click){
  const [print]=await Promise.all([context.waitForEvent('page'),click()]);
  await print.getByText(name,{exact:true}).waitFor();
  await print.locator('html[data-qa-print]').waitFor({state:'attached'});
  assert.notEqual(await print.locator('html').getAttribute('data-qa-print'),'incompleta');return print;
}
async function downloadPdf(label,where=page){
  const [download]=await Promise.all([page.waitForEvent('download'),button(label,where).click()]);
  const bytes=await fs.readFile(await download.path());
  assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
  return {filename:download.suggestedFilename(),text:bytes.toString('latin1')};
}
async function certificateCopy(revision){
  await button('Firmar PDF con certificado').click();
  const dialog=page.getByRole('dialog',{name:'Firma digital con certificado'});
  await dialog.getByText('Cómo firmar en Adobe Acrobat Reader').waitFor();
  assert.equal(await dialog.locator('input[type=file]').count(),0);
  const copy=await downloadPdf('Descargar PDF para firmar',dialog);
  assert.ok(copy.filename.endsWith('_r'+revision+'_para_firmar.pdf'));
  assert.match(copy.text,/\/FT\s+\/Sig\b/);
  assert.match(copy.text,/\/SigFlags\s+1\b/);
  assert.doesNotMatch(copy.text,/\/ByteRange\s*\[/);
  await dialog.getByRole('status').filter({hasText:'PDF listo para abrir en Acrobat'}).waitFor();
  return dialog;
}
try{
  await login('owner');await button('Nuevo paciente').first().click();
  await page.getByLabel('Nombre completo').fill(name);await page.getByRole('spinbutton',{name:'Edad',exact:true}).fill('31');
  await button('Crear paciente').click();await page.getByText('Paciente registrado correctamente.',{exact:true}).waitFor();
  await button('Agregar medicamento').first().click();
  let dialog=page.getByRole('dialog');await dialog.getByRole('textbox',{name:/^Medicamento/}).fill('Muestra QA');
  await button('Agregar medicamento',dialog).click();await dialog.waitFor({state:'detached'});
  await button('Nueva receta').first().click();await page.getByLabel('Medicamento del tratamiento activo').selectOption({index:1});
  await page.getByLabel('Cómo tomarlo').fill('Indicación ficticia');
  const first=await popup(()=>button('Guardar y abrir receta').click());assert.equal(await first.locator('.signature-block img').count(),0);await first.close();
  const simple=await downloadPdf('Guardar PDF');assert.doesNotMatch(simple.text,/\/FT\s+\/Sig\b/);
  dialog=await certificateCopy(1);
  await button('Adjuntar copia de Acrobat',dialog).click();
  const files=page.getByRole('dialog',{name:'Adjuntar PDF de la receta'});
  assert.equal(await files.locator('input[type=file]').getAttribute('accept'),'.pdf,application/pdf');
  assert.match(await files.getByLabel('Descripción').inputValue(),/Revisión 1/);
  await button('Cancelar',files).click();
  await page.locator('.profile-chip-button').click();await button('Cerrar sesión').click();await login('secretary');await openPatient('secretary');
  assert.equal(await button('Firmar PDF con certificado').count(),0);
  await button('Editar receta').click();await page.getByLabel('Cómo tomarlo').first().fill('Corrección ficticia');
  const edited=await popup(()=>button('Guardar corrección y abrir receta').click());assert.equal(await edited.locator('.signature-block img').count(),0);await edited.close();
  await page.locator('.profile-chip-button').click();await button('Cerrar sesión').click();await login('owner');
  await page.reload();await openPatient('owner');dialog=await certificateCopy(2);
  await dialog.getByText('Corrección ficticia',{exact:true}).waitFor();
  console.log('OK exportación para Acrobat, revisión, campo de certificado, permiso médico, corrección y acceso a Documentos.');
}finally{await browser.close();}
