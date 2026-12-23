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
async function pdfImages(){
  const wait=page.waitForEvent('download');await button('Guardar PDF').click();
  const bytes=await fs.readFile(await (await wait).path());assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
  return (bytes.toString('latin1').match(/\/Subtype\s*\/Image\b/g)||[]).length;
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
  const unsigned=await pdfImages();
  await button('Revisar y firmar').click();dialog=page.getByRole('dialog');
  const fixture=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=280;c.height=120;const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,280,120);ctx.fillStyle='navy';ctx.font='25px sans-serif';ctx.fillText('PRUEBA',30,70);return c.toDataURL().split(',')[1];});
  const upload=dialog.getByLabel('Foto de firma y sello');
  await upload.or(button('Cambiar imagen',dialog)).waitFor();
  if(await button('Cambiar imagen',dialog).isVisible())await button('Cambiar imagen',dialog).click();
  await upload.setInputFiles({name:'muestra.png',mimeType:'image/png',buffer:Buffer.from(fixture,'base64')});
  await button('Girar 90°',dialog).click();await button('Guardar mi firma',dialog).click();
  await button('Firmar esta receta',dialog).click();await dialog.waitFor({state:'detached'});
  await page.reload();await openPatient('owner');
  const signed=await popup(()=>button('Imprimir').click());
  await signed.getByRole('img',{name:'Firma y sello del médico'}).waitFor();await signed.close();assert.ok(await pdfImages()>unsigned);
  await page.locator('.profile-chip-button').click();await button('Cerrar sesión').click();await login('secretary');await openPatient('secretary');
  assert.equal(await button('Revisar y firmar').count(),0);
  const secretaryCopy=await popup(()=>button('Imprimir').click());await secretaryCopy.getByRole('img',{name:'Firma y sello del médico'}).waitFor();await secretaryCopy.close();
  await button('Editar receta').click();await page.getByLabel('Cómo tomarlo').first().fill('Corrección ficticia');
  const edited=await popup(()=>button('Guardar corrección y abrir receta').click());
  assert.equal(await edited.locator('.signature-block img').count(),0);await edited.close();
  assert.equal(await pdfImages(),unsigned);
  console.log('OK firma personal, alta y recarga, HTML y PDF con firma, impresión por Secretaría y corrección sin firma.');
}finally{await browser.close();}
