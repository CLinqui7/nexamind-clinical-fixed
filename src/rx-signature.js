import React, {useEffect, useMemo, useRef, useState} from 'react';
import htm from 'htm';
import './rx-signature.css';
import {loadMyRxSignature, setMyRxSignature, loadRxPrint, signRx} from './services/appState.js';
import {sortPrescriptionItemsBySchedule} from './practice.js';

const html = htm.bind(React.createElement);
const initialCrop = {left:0, right:0, top:0, bottom:0};
const fields = [['left','Izquierda','right'],['right','Derecha','left'],['top','Arriba','bottom'],['bottom','Abajo','top']];

export function orientSignature(photo, turns) {
  const scale = Math.min(1, 1800 / Math.max(photo.naturalWidth, photo.naturalHeight));
  const w = Math.max(1, Math.round(photo.naturalWidth * scale));
  const h = Math.max(1, Math.round(photo.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = turns % 2 ? h : w;
  canvas.height = turns % 2 ? w : h;
  const ctx = canvas.getContext('2d');
  ctx.translate(canvas.width/2, canvas.height/2);
  ctx.rotate(turns * Math.PI/2);
  ctx.drawImage(photo,-w/2,-h/2,w,h);
  return canvas;
}

export function cropSignature(source, crop) {
  const canvas = document.createElement('canvas');
  canvas.width=720; canvas.height=240;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#fff'; ctx.fillRect(0,0,720,240);
  const w=source.width*(100-crop.left-crop.right)/100, h=source.height*(100-crop.top-crop.bottom)/100;
  const scale=Math.min(720/w,240/h);
  ctx.drawImage(source,source.width*crop.left/100,source.height*crop.top/100,w,h,(720-w*scale)/2,(240-h*scale)/2,w*scale,h*scale);
  return canvas.toDataURL('image/png');
}

export function RxSignatureDialog({org, patientId, rxId, Modal, Button, onClose, notify}) {
  const [profile,setProfile]=useState(null), [doc,setDoc]=useState(null);
  const [ready,setReady]=useState(false), [editing,setEditing]=useState(!rxId);
  const [photo,setPhoto]=useState(null), [turns,setTurns]=useState(0), [crop,setCrop]=useState(initialCrop);
  const [busy,setBusy]=useState(false), [error,setError]=useState('');
  const live=useRef(true), fileGeneration=useRef(0), pending=useRef(false);
  const oriented=useMemo(()=>photo ? orientSignature(photo,turns) : null,[photo,turns]);
  const preview=useMemo(()=>oriented ? cropSignature(oriented,crop) : null,[oriented,crop]);
  useEffect(()=>{
    live.current=true;
    Promise.all([loadMyRxSignature(org),rxId ? loadRxPrint(org,patientId,rxId) : null])
      .then(([mine,document])=>{if(live.current){setProfile(mine);setDoc(document);setReady(true);setEditing(!rxId || (!mine && !document?.signature));}})
      .catch(e=>{if(live.current)setError(e.message);});
    return ()=>{live.current=false;fileGeneration.current++;};
  },[org,patientId,rxId]);

  async function selectFile(event) {
    const file=event.target.files?.[0]; event.target.value='';
    if(!file)return;
    const generation=++fileGeneration.current;
    setError('');setPhoto(null);
    if(!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size>12*1024*1024){
      setError('Seleccione una imagen PNG, JPG o WebP de hasta 12 MB.');return;
    }
    const url=URL.createObjectURL(file);
    try{
      const img=new Image();img.src=url;await img.decode();
      if(!live.current || generation!==fileGeneration.current)return;
      if(img.naturalWidth*img.naturalHeight>36000000)throw new Error('Reduzca el tamaño de la foto antes de cargarla.');
      setTurns(0);setCrop(initialCrop);setPhoto(img);
    }catch(e){if(live.current && generation===fileGeneration.current)setError(e.message || 'No se pudo abrir la imagen.');}
    finally{URL.revokeObjectURL(url);}
  }

  async function save(action){
    if(pending.current)return;
    pending.current=true;setBusy(true);setError('');
    try{
      if(action==='sign'){
        await signRx(org,patientId,rxId,doc.reviewToken,profile.id);
        if(live.current){notify('Receta firmada. Ya puede imprimirla o guardar el PDF.');onClose();}
      }else{
        const image=action==='remove'?null:preview;
        if(image && image.length>349550)throw new Error('Seleccione un recorte más sencillo para guardar la firma.');
        const id=await setMyRxSignature(org,profile?.id || null,image);
        if(!live.current)return;
        setProfile(id?{id,image}:null);setPhoto(null);
        if(rxId && id){setEditing(false);notify('Imagen guardada. Revise la receta antes de firmar.');}
        else{notify(id?'Firma guardada en su cuenta.':'Firma retirada de su cuenta.');onClose();}
      }
    }catch(e){if(live.current)setError(e.message);}
    finally{pending.current=false;if(live.current)setBusy(false);}
  }

  const rx=doc?.prescription;
  const image=editing ? preview || profile?.image : doc?.signature?.image || profile?.image;
  return html`<${Modal} title=${editing?'Mi firma para recetas':'Revisar y firmar receta'} onClose=${busy?()=>{}:onClose}>
    <div className="rx-signature-form">
      ${!ready && !error ? html`<p role="status">Cargando firma…</p>` : null}
      ${error ? html`<div className="form-error" role="alert">${error}</div>` : null}
      ${ready && editing ? html`<p>Suba una foto de su firma y sello. Podrá usarla al revisar cada receta.</p>
        <label className="form-field"><span>Foto de firma y sello</span><input type="file" accept="image/png,image/jpeg,image/webp" disabled=${busy} onChange=${selectFile}/></label>
        ${photo ? html`<div className="rx-signature-editor">
          <${Button} tone="secondary" onClick=${()=>{setTurns((turns+1)%4);setCrop(initialCrop);}}>Girar 90°</${Button}>
          <fieldset><legend>Recortar bordes</legend>${fields.map(([side,label,opposite])=>html`<label key=${side}>${label}<input type="range" aria-label=${'Recortar '+label.toLowerCase()} min="0" max=${99-crop[opposite]} value=${crop[side]} onInput=${e=>setCrop({...crop,[side]:Number(e.target.value)})}/><output>${crop[side]} %</output></label>`)}</fieldset>
        </div>`:null}`:null}
      ${ready && !editing && rx ? html`<div className="rx-signature-review">
        <strong>${rx.number} · ${doc.patient.name}</strong><span>${new Date(rx.date).toLocaleDateString('es-SV')} · ${rx.doctorName}</span>
        <ol>${sortPrescriptionItemsBySchedule(rx.items || []).map(item=>html`<li key=${item.id}><b>${item.medication} ${item.strength}</b><span>${[item.directions,item.duration,item.notes,item.quantity && 'Cantidad: '+item.quantity].filter(Boolean).join(' · ')}</span></li>`)}</ol>
        ${rx.generalInstructions?html`<p>${rx.generalInstructions}</p>`:null}
        ${doc.signature?html`<p>Firmada por ${doc.signature.name} el ${new Date(doc.signature.signedAt).toLocaleString('es-SV')}.</p>`:null}
      </div>`:null}
      ${image ? html`<figure className="rx-signature-preview"><img src=${image} alt="Vista previa de la firma y el sello"/><figcaption>Firma y sello</figcaption></figure>`:null}
      <div className="modal-actions"><${Button} tone="secondary" disabled=${busy} onClick=${onClose}>Cerrar</${Button}>
      ${ready && editing && profile && !rxId ? html`<${Button} tone="secondary" disabled=${busy} onClick=${()=>save('remove')}>Retirar mi firma</${Button}>`:null}
      ${ready && editing ? html`<${Button} disabled=${busy || !preview} onClick=${()=>save('image')}>Guardar mi firma</${Button}>`:null}
      ${ready && !editing && !doc?.signature && profile ? html`<${Button} tone="secondary" disabled=${busy} onClick=${()=>setEditing(true)}>Cambiar imagen</${Button}><${Button} disabled=${busy} onClick=${()=>save('sign')}>Firmar esta receta</${Button}>`:null}
      </div>
    </div></${Modal}>`;
}
