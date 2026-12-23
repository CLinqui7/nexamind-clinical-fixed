import React, {useEffect, useRef, useState} from 'react';
import htm from 'htm';
import './rx-signature.css';
import {loadRxPrint, prepareCertificateRx} from './services/appState.js';
import {normalizeData} from './data.js';
import {sortPrescriptionItemsBySchedule} from './practice.js';
import {downloadPrescriptionPdf} from './prescription-pdf.js';

const html = htm.bind(React.createElement);

export function RxSignatureDialog({org, patientId, rxId, Modal, Button, onClose, onAttach}) {
  const [review, setReview] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [filename, setFilename] = useState('');
  const [attempt, setAttempt] = useState(0);
  const live = useRef(false);
  const downloading = useRef(false);

  useEffect(() => {
    live.current = true;
    let current = true;
    setReview(null);
    setError('');
    setFilename('');
    if (rxId) {
      loadRxPrint(org,patientId,rxId)
        .then(result => { if (current) setReview(result); })
        .catch(e => { if (current) setError(e.message); });
    }
    return () => { current = false; live.current = false; };
  }, [org, patientId, rxId, attempt]);

  async function download() {
    if (!review || downloading.current) return;
    downloading.current = true;
    setBusy(true);
    setError('');
    setFilename('');
    try {
      const doc = await prepareCertificateRx(org,patientId,rxId,review.reviewToken);
      if (!live.current) return;
      const data = {organization:normalizeData({organization:doc.organization}).organization};
      const name = await downloadPrescriptionPdf(data,doc.patient,doc.prescription,null,{forCertificate:true});
      if (live.current) setFilename(name);
    } catch (e) {
      if (live.current) { setReview(null); setError(e.message); }
    } finally {
      downloading.current = false;
      if (live.current) setBusy(false);
    }
  }

  const rx = review?.prescription;
  return html`<${Modal} title="Firma digital con certificado" onClose=${busy ? ()=>{} : onClose}>
    <div className="rx-signature-form">
      ${rxId && !review && !error ? html`<p role="status">Cargando la receta…</p>` : null}
      ${error ? html`<div className="form-error" role="alert">${error}</div>
        <${Button} tone="secondary" onClick=${()=>setAttempt(n=>n+1)}>Volver a cargar la receta</${Button}>` : null}
      ${rx ? html`<section className="rx-signature-review">
        <strong>${rx.number} · ${review.patient.name}</strong>
        <span>Revisión ${rx.revision || 1} · ${rx.doctorName}</span>
        <ol>${sortPrescriptionItemsBySchedule(rx.items || []).map(item=>html`<li key=${item.id}>
          <b>${item.medication} ${item.strength}</b>
          <span>${[item.directions,item.duration,item.notes,item.quantity && 'Cantidad '+item.quantity].filter(Boolean).join(' · ')}</span>
        </li>`)}</ol>
        ${rx.generalInstructions ? html`<p>${rx.generalInstructions}</p>` : null}
      </section>` : null}
      <div><strong>Cómo firmar en Adobe Acrobat Reader</strong>
        <ol className="rx-signature-steps">
          <li>Descargue el PDF para firmar y ábralo en Acrobat Reader en su computadora.</li>
          <li>Pulse el campo que está sobre el nombre del médico al final de la receta. Elija su ID digital. Puede mostrar su nombre y la fecha con la apariencia de texto.</li>
          <li>Autorice la firma y guarde una copia. Abra el panel <b>Firmas</b> para validarla. Comparta esa copia con el paciente.</li>
        </ol>
      </div>
      <details><summary>Cómo encontrar u obtener mi certificado</summary>
        <p>En Acrobat, abra <b>Preferencias → Firmas → Identidades y certificados de confianza → Más → ID digitales</b>. Busque un certificado vigente a su nombre.</p>
        <p>Si necesita uno, consulte los <a href="https://firmaelectronica.economia.gob.sv/proveedores-servicios-certificados/" target="_blank" rel="noopener noreferrer">proveedores acreditados en El Salvador</a>.</p>
      </details>
      ${filename ? html`<p role="status">PDF listo para abrir en Acrobat: <b>${filename}</b></p>` : null}
      <div className="modal-actions">
        <${Button} tone="secondary" disabled=${busy} onClick=${onClose}>Cerrar</${Button}>
        ${rx && onAttach ? html`<${Button} tone="secondary" disabled=${busy} onClick=${()=>onAttach(rx)}>Adjuntar copia de Acrobat</${Button}>` : null}
        ${rx ? html`<${Button} icon="download" disabled=${busy} onClick=${download}>${busy?'Preparando PDF…':'Descargar PDF para firmar'}</${Button}>` : null}
      </div>
    </div></${Modal}>`;
}
