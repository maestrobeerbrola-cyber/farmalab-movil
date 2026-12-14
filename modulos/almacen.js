'use strict';
/* FARMA·LAB móvil · Almacén: materias primas (PN/L/PG/005) y material de acondicionamiento (PN/L/PG/006). */

const STORE_TABS = [['#indicemp', 'Índice'], ['#materias', 'Materias primas'], ['#envases', 'Acondicionamiento']];   // orden pedido por la usuaria (v0.3.37)
const KIND_LABELS = { activo: 'Principio activo', excipiente: 'Excipiente', ambos: 'Principio activo o excipiente, según la fórmula' };
const KIND_TAGS = { activo: 'PA', ambos: 'PA / EXC' };
const kindTag = (k) => (KIND_TAGS[k] ? `<span class="doc-tag pa">${KIND_TAGS[k]}</span>` : '');
/** Materias primas cuyo envase sirve de acondicionamiento de la fórmula (vehículos que se elaboran en su propio frasco). */
const packIncluded = (m) => Boolean(m && m.pack_included && str(m.pack_desc));
const PACK_KINDS = { primario: 'Primario', secundario: 'Secundario' };
/** Inspección en la recepción del material de acondicionamiento (PN/L/PG/006, apartado 4.1). */
const PACK_CHECKS = {
  albaran: 'El albarán de entrega coincide con el material pedido',
  material: 'El material recibido se corresponde con el albarán',
  estado: 'El estado de envases, embalajes y etiquetado es correcto',
};
const inspectionDone = (insp) => Boolean(insp && Object.keys(PACK_CHECKS).every((k) => insp[k]));
// PN/L/PG/005/00 (Formulario Nacional): la inspección en la recepción de materias primas es la misma (apartado 4.1).
const MP_RECEPTION_CHECKS = PACK_CHECKS;
/** Origen de las especificaciones (anexo III), por orden de preferencia (apartado 4.2). */
const SPEC_SOURCES = { rfe: 'Cumple RFE', otra: 'Otra farmacopea', fabricante: 'Fabricante o proveedor' };
const specMethods = (m) => str(m.spec_methods ?? (m.qc && m.qc.methods));
/** Especificaciones que faltan según su origen (PN/L/PG/005/00, 4.2). */
function specMissing(m) {
  const miss = [];
  if (!SPEC_SOURCES[m.spec_source]) miss.push('origen de las especificaciones (RFE, otra farmacopea o fabricante)');
  if (m.spec_source === 'rfe' && !str(m.spec_monograph_no)) miss.push('nº de monografía de la RFE');
  if (m.spec_source === 'otra') {
    if (!str(m.spec_pharmacopoeia)) miss.push('farmacopea de referencia');
    if (!str(m.spec_identification)) miss.push('identificación');
    if (!str(m.spec_impurities)) miss.push('impurezas');
    if (!specMethods(m)) miss.push('descripción de los procedimientos analíticos');
  }
  if (!str(m.storage)) miss.push('condiciones de conservación');
  if (!str(m.handling)) miss.push('precauciones al manipular');
  if (!str(m.toxicity)) miss.push('toxicidad y peligrosidad');
  return miss;
}
const DISPOSALS = { devuelto: 'Devuelto al proveedor', eliminado: 'Eliminado' };
// PN/L/PG/006/00, 4.3: la eliminación del acondicionamiento primario o impreso caducado u obsoleto se registra.
const PACK_ELIMINATION = { caducado: 'caducidad', obsoleto: 'obsolescencia', deteriorado: 'deterioro' };
const RECORD_LABEL = { material: 'materia prima', packaging: 'material de acondicionamiento' };
const lastReview = (m) => (Array.isArray(m.reviews) && m.reviews.length ? m.reviews[m.reviews.length - 1] : null);
/** Propone el siguiente nº de registro interno siguiendo el modelo del último lote numerado (MP-0012 → MP-0013). */
function nextInternalNo(list, first = 'MP-0001') {
  const numbered = list.filter((m) => str(m.internal_no));
  if (!numbered.length) return first;
  const pattern = /^(.*?)(\d+)(\D*)$/;
  const latest = numbered.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))[0].internal_no;
  const p = pattern.exec(latest);
  if (!p) return '';
  let max = 0;
  numbered.forEach((m) => { const x = pattern.exec(m.internal_no); if (x && x[1] === p[1] && x[3] === p[3]) max = Math.max(max, Number(x[2])); });
  return `${p[1]}${String(max + 1).padStart(p[2].length, '0')}${p[3]}`;
}
const AEMPS_ALERTS_URL = 'https://www.aemps.gob.es/comunicacion/alertas/alertas-farmaceuticas-y-retiradas-de-lotes-de-medicamentos-de-uso-humano-por-defectos-de-calidad/';

ROUTES.materias = (arg, extra) => (arg === 'nueva' ? viewMaterialForm(null, extra) : arg === 'archivo' ? viewArchive('material') : arg && extra === 'editar' ? viewMaterialForm(arg) : arg ? viewMaterial(arg) : viewMaterials());
ROUTES.envases = (arg, extra) => (arg === 'nuevo' ? viewPackagingForm(null, extra) : arg === 'archivo' ? viewArchive('packaging') : arg && extra === 'editar' ? viewPackagingForm(arg) : arg ? viewPackaging(arg) : viewPackagings());

// ------------------------------------------------------------------ archivo: lotes terminados, caducados y rechazados
/*
 * Un lote (de materia prima o de acondicionamiento) sale de la lista y pasa al archivo cuando se marca como terminado,
 * cuando caduca o cuando, rechazado, se registra su destino (devolución o eliminación, PN/L/PG/005/00 4.2 y 006/00).
 * Conserva su ficha, sus documentos y su trazabilidad. Si caduca con existencias, queda pendiente de registrar
 * su eliminación (devolución al proveedor o eliminación según su peligrosidad), con aviso rojo hasta entonces.
 */
const ARCHIVE = {
  material: { route: 'materias', g: 'a', label: { terminada: 'Agotada', caducada: 'Caducada', rechazada: 'Rechazada' }, title: 'Agotadas, caducadas y rechazadas', list: 'materias primas', audit: 'materia_prima' },
  packaging: { route: 'envases', g: 'o', label: { terminada: 'Agotado', defectuosa: 'Defectuoso', caducada: 'Caducado', rechazada: 'Rechazado' }, title: 'Agotados, defectuosos, caducados y rechazados', list: 'material de acondicionamiento', audit: 'acondicionamiento' },
};
const archiveStore = (store) => ARCHIVE[store] || ARCHIVE.material;
const unitOf = (store, r) => (store === 'packaging' ? 'unidades' : (r.unit || ''));
const lotExpired = (r) => isDay(r.expiry) && daysUntil(r.expiry) < 0;
/** «Caducó el 3/11/2026», o su caducidad si se retiró por caducado antes de la fecha. */
const expiryWhen = (r, g = 'a') => (!isDay(r.expiry) ? `Caducad${g}` : lotExpired(r) ? `Caducó el ${fmtDay(r.expiry)}` : `Retirad${g} por caducidad (caduca el ${fmtDay(r.expiry)})`);
function archiveReason(r) {
  if (!r) return '';
  if (r.closure && ['terminada', 'caducada', 'defectuosa'].includes(r.closure.reason)) return r.closure.reason;
  if (r.status === 'rechazado') return r.disposal && DISPOSALS[r.disposal.method] ? 'rechazada' : '';   // rechazado: sigue en la lista hasta registrar su destino
  return lotExpired(r) ? 'caducada' : '';
}
const lotArchived = (r) => Boolean(archiveReason(r));
/** Caducado con existencias y sin registrar su eliminación: hay que retirarlo. */
const pendingElimination = (r) => archiveReason(r) === 'caducada' && !r.closure && (r.quantity ?? 0) > 0;
const archiveDate = (r) => String((r.closure && r.closure.date) || (archiveReason(r) === 'rechazada' && r.disposal.date) || r.expiry || '');
const archivePill = (r, store = 'material') => `<span class="pill ${pendingElimination(r) ? 'red' : ''}">${esc(archiveStore(store).label[archiveReason(r)] || '')}</span>`;
/** Cuándo y cómo salió de la lista, en una línea. */
function archiveWhen(r, store = 'material') {
  const { g } = archiveStore(store);
  const c = r.closure || {};
  const reason = archiveReason(r);
  if (reason === 'terminada') return `Agotad${g}: retirad${g} el ${fmtDay(c.date)}${c.by ? ` por ${c.by}` : ''}`;
  if (reason === 'defectuosa') return `Retirad${g} por defecto el ${fmtDay(c.date)}. ${DISPOSALS[c.method] || 'Retirado'}`;
  if (reason === 'rechazada') return `Rechazad${g}${isDay(r.decision_date) ? ` el ${fmtDay(r.decision_date)}` : ''}. ${DISPOSALS[r.disposal.method]} el ${fmtDay(r.disposal.date)}`;
  const when = expiryWhen(r, g);
  if (r.closure) return `${when}. ${DISPOSALS[c.method] || 'Retirado'} el ${fmtDay(c.date)}`;
  return `${when}. ${pendingElimination(r) ? `Quedan ${fmtNum(r.quantity)} ${unitOf(store, r)}: pendiente de eliminar` : 'Sin existencias'}`;
}
/** Línea para «Observaciones» del registro en PDF (el destino del rechazado ya tiene la suya). */
function closureNote(r) {
  const c = r.closure || {};
  const reason = archiveReason(r);
  if (reason === 'terminada') return `Lote agotado, retirado el ${fmtDay(c.date)}${c.by ? ` (${c.by})` : ''}`;
  if (reason === 'defectuosa') return `Lote retirado por defecto${c.defect ? ` (${c.defect})` : ''}: ${lc(DISPOSALS[c.method] || 'retirado')} el ${fmtDay(c.date)}${c.detail ? ` (${c.detail})` : ''}${c.by ? ` por ${c.by}` : ''}`;
  if (reason !== 'caducada') return '';
  if (r.closure) return `${lotExpired(r) || !isDay(r.expiry) ? 'Caducado' : `Retirado por caducidad (caduca el ${fmtDay(r.expiry)})`}: ${lc(DISPOSALS[c.method] || 'retirado')} el ${fmtDay(c.date)}${c.detail ? ` (${c.detail})` : ''}${c.by ? ` por ${c.by}` : ''}`;
  return r.quantity > 0 ? 'Caducado: eliminación pendiente de registrar' : 'Caducado, sin existencias';
}
/** Aviso de caducados por eliminar y botón del archivo, bajo la lista. */
function archiveLinks(all, store) {
  const A = archiveStore(store);
  const archived = all.filter(lotArchived).length;
  const pending = all.filter(pendingElimination).length;
  return {
    pendingMsg: pending ? `<p class="msg error">${pending === 1 ? 'Hay un lote caducado' : `Hay ${pending} lotes caducados`} con existencias: retíralo${pending === 1 ? '' : 's'} y registra su eliminación. <a href="#${A.route}--archivo">Ver en el archivo</a></p>` : '',
    archiveLink: archived ? `<p><a class="btn secondary block" href="#${A.route}--archivo">${ICON.archive}${esc(A.title)} (${archived})</a></p>` : '',
    archived,
  };
}

// ------------------------------------------------------------------ stock
const usable = (r) => ['aceptado', 'cuarentena'].includes(r.status) && !lotExpired(r) && !r.closure;
/**
 * Agrupa lotes de la misma sustancia (o del mismo envase) y compara su stock con el mínimo más alto indicado.
 * Solo cuentan los lotes aceptados o en cuarentena y sin caducar.
 */
function stockGroups(records, kind) {
  const groups = new Map();
  for (const r of records) {
    const key = fold(r.name);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  const out = [];
  for (const lots of groups.values()) {
    const withMin = lots.filter((r) => isNum(r.min_stock) && r.min_stock > 0);
    if (!withMin.length) continue;
    const ref = withMin.reduce((a, b) => ((convertQty(b.min_stock, b.unit || 'unidades', a.unit || 'unidades') ?? 0) > a.min_stock ? b : a));
    const unit = kind === 'packaging' ? 'unidades' : ref.unit;
    let total = 0;
    for (const r of lots.filter(usable)) {
      const q = kind === 'packaging' ? r.quantity : convertQty(r.quantity, r.unit, unit);
      if (isNum(q)) total += q;
    }
    out.push({ name: ref.name, total: round6(total), unit, min: ref.min_stock, low: total <= ref.min_stock, active: lots.some((r) => r.kind === 'activo' || r.kind === 'ambos'), sample: ref.uuid });
  }
  return out;
}
const stockClass = (r) => (isNum(r.min_stock) && r.min_stock > 0 && r.quantity <= r.min_stock ? 'bad' : '');

// ------------------------------------------------------------------ Materias primas
async function viewMaterials() {
  const all = (await getLive('material')).sort(byText('name'));
  const items = all.filter((m) => !lotArchived(m));
  const { pendingMsg, archiveLink, archived } = archiveLinks(all, 'material');
  const qty = (m) => (m.quantity > 0 ? `<span class="${stockClass(m)}">${fmtNum(m.quantity)} ${esc(m.unit)}</span>` : '<span class="warn">Sin existencias</span>');
  const list = items.length
    ? `<ul class="list" data-list>${items.map((m) => `<li data-text="${esc(lc([m.name, m.lot, m.internal_no, m.code, m.supplier, m.qc_no].join(' ')))}"><a class="row" href="#materias--${esc(m.uuid)}"><div class="row-main"><strong>${esc(m.name)}${m.internal_no ? ` <span class="code">${esc(m.internal_no)}</span>` : ''}</strong><span class="sub"><span>Lote ${esc(m.lot)}</span><span>Cad. ${fmtDay(m.expiry)}</span>${qty(m)}${kindTag(m.kind)}${packIncluded(m) ? '<span class="doc-tag">Envase incluido</span>' : ''}${m.edo ? '<span class="doc-tag edo">EDO</span>' : ''}</span></div>${pill('material', m.status)}</a></li>`).join('')}</ul><p class="none" data-none hidden>Ningún lote coincide con la búsqueda.${archived ? ' Si ya se ha terminado, ha caducado o se ha devuelto, búscalo en el archivo.' : ''}</p>`
    : all.length
      ? empty('No hay lotes en uso.', 'Los lotes agotados, caducados y rechazados están en el archivo.')
      : empty('Aún no hay materias primas registradas.', 'Registra la primera recepción con «Nuevo lote».');
  return `${segmented(STORE_TABS, '#materias')}${pendingMsg}${items.length ? searchBox('Buscar nombre, lote, nº interno o proveedor') : ''}${list}${archiveLink}${all.length ? '<p class="more"><a href="#registromp">Registro de materias primas en PDF (anexo II)</a> · <a href="#etiquetaestado">Etiquetas de estado</a></p>' : ''}${fab('#materias--nueva', 'Nuevo lote')}`;
}

/** Archivo: lotes agotados, caducados y rechazados con destino; primero los caducados que aún hay que eliminar. */
async function viewArchive(store) {
  const A = archiveStore(store);
  const items = (await getLive(store)).filter(lotArchived)
    .sort((a, b) => (pendingElimination(b) - pendingElimination(a)) || archiveDate(b).localeCompare(archiveDate(a)) || byText('name')(a, b));
  const pending = items.filter(pendingElimination).length;
  const list = items.length
    ? `<ul class="list" data-list>${items.map((r) => `<li data-text="${esc(lc([r.name, r.lot, r.internal_no, r.code, r.supplier, r.capacity, A.label[archiveReason(r)]].join(' ')))}"><a class="row" href="#${A.route}--${esc(r.uuid)}"><div class="row-main"><strong>${esc(r.name)}${r.capacity && store === 'packaging' ? ` ${esc(r.capacity)}` : ''}${r.internal_no ? ` <span class="code">${esc(r.internal_no)}</span>` : ''}</strong><span class="sub">${r.lot ? `<span>Lote ${esc(r.lot)}</span>` : ''}<span class="${pendingElimination(r) ? 'bad' : ''}">${esc(archiveWhen(r, store))}</span></span></div>${archivePill(r, store)}</a></li>`).join('')}</ul><p class="none" data-none hidden>Nada del archivo coincide con la búsqueda.</p>`
    : empty('El archivo está vacío.', `Aquí pasan los lotes que retires por agotados${store === 'packaging' ? ', por defecto' : ''} o por caducados, los que caduquen y los rechazados cuando registres su destino.`);
  return `<h2>${esc(A.title)}</h2><p class="hint intro">Lotes de ${esc(A.list)} que ya no están en uso: no salen en la lista ni se pueden usar en elaboraciones. Conservan su ficha, sus documentos y las elaboraciones en que se usaron, y siguen en el registro en PDF.</p>
    ${pending ? `<p class="msg error">${pending === 1 ? 'Un lote caducado tiene' : `${pending} lotes caducados tienen`} existencias: retíralo${pending === 1 ? '' : 's'} del laboratorio y registra su eliminación en su ficha.</p>` : ''}
    ${items.length ? searchBox('Buscar nombre, lote o nº interno') : ''}${list}`;
}

async function viewMaterial(id) {
  const m = await getOne('material', id);
  if (!m) return empty('Este lote no existe.', 'Puede que el enlace no sea correcto.');
  if (m.deleted_at) {
    // en la papelera: solo sus datos principales y el botón para restaurarla
    return `${deletedBanner('material', m)}
      <div class="panel"><h2 class="big">${esc(m.name)}</h2>
        ${facts([['Nº registro interno', esc(m.internal_no || '—')], ['Lote', esc(m.lot || '—')], ['Proveedor', esc(m.supplier || '—')], ['Recepción', m.received_date ? fmtDay(m.received_date) : '—']])}
      </div>`;
  }
  const all = await getLive('material');
  const group = stockGroups(all.filter((x) => fold(x.name) === fold(m.name)), 'material')[0];
  const sameLots = all.filter((x) => fold(x.name) === fold(m.name) && usable(x));
  let totalLine = '';
  if (sameLots.length > 1) {
    let total = 0;
    sameLots.forEach((x) => { const q = convertQty(x.quantity, x.unit, m.unit); if (isNum(q)) total += q; });
    totalLine = `<p class="hint">Stock de ${esc(m.name)} en ${sameLots.length} lotes utilizables: <strong>${fmtNum(round6(total))} ${esc(m.unit)}</strong>.</p>`;
  }
  const expired = lotExpired(m);
  const reason = archiveReason(m);
  if (reason) state.parent = '#materias--archivo';
  const used = await productionsUsing(m);
  const q = encodeURIComponent(m.name);
  const retFact = await retentionFact('material', m);
  const sub = substanceOf(m, await getAll('substance'));
  const subLink = sub ? ` <span class="hint">· <a href="#indicemp--${esc(sub.uuid)}">nº ${sub.number} del índice</a></span>` : '';
  return `<div class="panel">
    <div class="head-row"><h2 class="big">${esc(m.name)}</h2>${reason ? archivePill(m, 'material') : pill('material', m.status)}</div>
    ${archiveBanner(m, 'material')}
    ${facts([
      ['Nº registro interno', `${m.internal_no ? `<strong>${esc(m.internal_no)}</strong>` : '<span class="warn">Sin asignar</span>'}${subLink}`],
      ['Tipo', `${esc(KIND_LABELS[m.kind] || 'Sin indicar')}${m.edo ? ' · <span class="warn">Excipiente de declaración obligatoria</span>' : ''}`],
      ['Proveedor', val(m.supplier)],
      ['Lote', val(m.lot)],
      ['Nº control de calidad', val(m.qc_no)],
      packIncluded(m) ? ['Envase', `${esc(m.pack_desc)} <span class="hint">(sirve de acondicionamiento de la fórmula)</span>`] : null,
      ['Recepción', `${fmtDay(m.received_date)}${m.containers ? ` · ${esc(m.containers)} ${m.containers === 1 ? 'envase' : 'envases'}` : ''}`],
      ['Inspección en la recepción', inspectionDone(m.reception) ? `Conforme${m.reception.date ? ` el ${fmtDay(m.reception.date)}` : ''}${m.reception.by ? ` por ${esc(m.reception.by)}` : ''}` : '<span class="warn">Sin registrar</span> <span class="hint">(en «Editar ficha»)</span>'],
      ['Cantidad recibida', isNum(m.quantity_received) ? `${fmtNum(m.quantity_received)} ${esc(m.unit)}` : '—'],
      ['Stock actual', `<span class="${reason ? '' : stockClass(m)}">${fmtNum(m.quantity)} ${esc(m.unit)}</span>${isNum(m.min_stock) ? ` (mínimo ${fmtNum(m.min_stock)} ${esc(m.unit)})` : ''}`],
      ['Caducidad', `${fmtDay(m.expiry)}${expired ? ' <span class="bad">caducado</span>' : ''}`],
      ['Decisión', m.decision_date ? `${esc(STATUS.material[m.status])} el ${fmtDay(m.decision_date)} por ${esc(m.decision_by)}` : '<span class="warn">Pendiente</span>'],
      m.code ? ['Código de artículo', val(m.code)] : null,
      retFact,
    ])}
    ${totalLine}
    <div class="actions spaced"><a class="btn secondary small" href="#materias--${esc(m.uuid)}--editar">Editar ficha</a>${deleteButton('material', m)}</div>
  </div>
  <section><h2>Especificaciones (anexo III)</h2><div class="panel">${facts([
    ['Origen', SPEC_SOURCES[m.spec_source] ? `${esc(SPEC_SOURCES[m.spec_source])}${m.spec_source === 'rfe' && m.spec_monograph_no ? ` · monografía n.º ${esc(m.spec_monograph_no)}` : ''}${m.spec_source === 'otra' && m.spec_pharmacopoeia ? ` · ${esc(m.spec_pharmacopoeia)}` : ''}` : '<span class="warn">Sin indicar</span>'],
    ['Monografía', val(m.monograph)],
    ['Identificación', val(m.spec_identification)],
    ['Impurezas', val(m.spec_impurities)],
    ['Procedimientos analíticos', val(specMethods(m))],
    ['Conservación', val(m.storage)],
    ['Precauciones al manipular', val(m.handling)],
    ['Toxicidad y peligrosidad', val(m.toxicity)],
  ])}${specMissing(m).length ? `<p class="hint spaced">Falta: ${esc(specMissing(m).join(', '))}. Se completa en «Editar ficha».</p>` : ''}${m.observations ? `<p class="pre spaced">${esc(m.observations)}</p>` : ''}</div></section>
  ${await materialQcSection(m)}
  ${reason ? `<section><h2>Registro</h2>
    <p><a class="btn block secondary" href="#fichamp--${esc(m.uuid)}">${ICON.doc}Registro y especificaciones en PDF (${esc((await loadSettings()).fn.mp_code)})</a></p></section>`
    : `<section><h2>Decisión de aceptación o rechazo</h2>${statusButtons('material', m)}
    <p class="hint">Al aceptar o rechazar, la decisión queda fechada y firmada por el farmacéutico que elijas. El nº de registro interno se le da al registrar la recepción: anótalo en la etiqueta del envase.</p>
    ${m.status === 'rechazado' ? disposalForm(m, 'material') : ''}
    ${m.status === 'aceptado' ? reviewBlock(m, 'material') : ''}
    ${statusLabelButton('material', m)}
    <p><a class="btn block secondary" href="#fichamp--${esc(m.uuid)}">${ICON.doc}Registro y especificaciones en PDF (${esc((await loadSettings()).fn.mp_code)})</a></p></section>
  <section><h2>Stock</h2>${stockAdjustForm('material', m)}</section>
  ${group && group.low ? `<p class="msg error">Stock bajo de ${esc(m.name)}: quedan ${fmtNum(group.total)} ${esc(group.unit)} y el mínimo es ${fmtNum(group.min)} ${esc(group.unit)}.</p>` : ''}`}
  ${withdrawSection(m, 'material')}
  ${await docsSection('material', m.uuid, ['boletin', 'fds', 'especificaciones', 'otro'], 'Boletín de análisis, ficha de seguridad y otros documentos')}
  <section><h2>Alertas y retiradas</h2><div class="panel stack">
    <p>Consulta en la AEMPS si hay alertas o retiradas que afecten a esta materia prima o a sus medicamentos.</p>
    <div class="actions">
      <a class="btn secondary small" href="https://www.aemps.gob.es/?s=${q}" target="_blank" rel="noopener noreferrer">${ICON.ext}Buscar «${esc(m.name.slice(0, 30))}» en la AEMPS</a>
      <a class="btn secondary small" href="${AEMPS_ALERTS_URL}" target="_blank" rel="noopener noreferrer">${ICON.ext}Alertas de calidad AEMPS</a>
    </div>
    <p class="hint">Se abren en el navegador; necesitan conexión.</p>
  </div></section>
  ${used.length ? `<section><h2>Usado en</h2><ul class="list">${used.map((p) => `<li><a class="row" href="#elaboraciones--${esc(p.uuid)}"><div class="row-main"><strong>${esc(p.lot || p.record_code)}</strong><span class="sub"><span>${esc(p.formula_name)}</span></span></div>${pill('production', p.status)}</a></li>`).join('')}</ul></section>` : ''}`;
}
/**
 * Eliminar la ficha (v0.3.44 materias primas; v0.3.47 también acondicionamiento, y el botón pasa junto a «Editar ficha»):
 * para fichas repetidas o registradas por error. No se retira ni se archiva: va a la papelera y deja de salir en
 * listas, archivo, stock, avisos y registros en PDF; desde la papelera se restaura o se borra del todo. Si la ha
 * usado alguna elaboración no se puede (su registro debe conservarse) y el botón lo explica.
 */
const deleteButton = (store, r) => `<button class="btn danger-outline small" type="button" data-act="deleteRecord" data-store="${store}" data-id="${esc(r.uuid)}">Eliminar la ficha</button>`;
const DELETE_GONE = 'No quedará en las listas, el archivo, el stock, los avisos ni el registro en PDF. Desde la papelera se puede restaurar o borrar del todo.';

/** Elaboraciones (no eliminadas) que han usado un lote de materia prima. */
const productionsUsing = async (m) => (await getLive('production')).filter((p) => (p.weighings || []).some((w) => w.material_uuid === m.uuid || (w.material_lot && lc(w.material_lot) === lc(m.lot) && fold(w.ingredient) === fold(m.name)))
  || (p.packaging_used || []).some((u) => u.included && u.material_uuid === m.uuid));
DELETE_CHECKS.material = async (m) => {
  const used = await productionsUsing(m);
  if (used.length) return { block: `${m.name} (lote ${m.lot || '—'}) se ha usado en ${used.length === 1 ? 'la elaboración' : 'las elaboraciones'} ${used.slice(0, 3).map((p) => p.lot || p.record_code).join(', ')}${used.length > 3 ? '…' : ''}: su registro debe conservarse. Si ya no queda, retírala por agotada.` };
  const docs = await docsOf(m.uuid);
  return { message: `${DELETE_GONE}${docs.length ? ` Sus documentos (${docs.length}) se quedan con ella en la papelera.` : ''}${m.internal_no ? ` Su nº ${m.internal_no} queda libre.` : ''}` };
};
RESTORE_CHECKS.material = async (m) => {
  if (!m.internal_no) return null;
  const clash = (await getLive('material')).find((x) => x.uuid !== m.uuid && x.internal_no && lc(x.internal_no) === lc(m.internal_no));
  return clash ? `El nº ${m.internal_no} ya es de otra ficha: ${clash.name} (lote ${clash.lot || '—'}). Cambia el nº de esa ficha antes de restaurar esta.` : null;
};
Object.assign(ACTION_LABELS, {
  eliminar_material: 'Ficha de materia prima eliminada',
  restaurar_material: 'Ficha de materia prima restaurada',
  borrado_definitivo_materia_prima: 'Ficha de materia prima borrada del todo',
  eliminar_packaging: 'Ficha de acondicionamiento eliminada',
  restaurar_packaging: 'Ficha de acondicionamiento restaurada',
  borrado_definitivo_acondicionamiento: 'Ficha de acondicionamiento borrada del todo',
});

/** Ensayos del control de conformidad de un lote (PN/L/PG/005/00, apartado 4.2). */
function mpQcRow(t = {}) {
  return `<div class="mpqcrow" data-comp>
    <input type="text" name="mq_test" aria-label="Ensayo" placeholder="Ensayo" maxlength="120" value="${esc(t.test || '')}">
    <button type="button" class="icon-btn quiet" data-act="removeRow" aria-label="Quitar">${ICON.x}</button>
    <input type="text" name="mq_method" aria-label="Técnica o método" placeholder="Técnica o método" maxlength="160" value="${esc(t.method || '')}">
    <input type="text" name="mq_result" aria-label="Resultado" placeholder="Resultado" maxlength="160" value="${esc(t.result || '')}">
    <select name="mq_ok" aria-label="Conforme">${options(['', 'si', 'no'], t.ok === true ? 'si' : t.ok === false ? 'no' : '', { '': 'Conforme', si: 'Conforme: sí', no: 'Conforme: no' })}</select>
  </div>`;
}
ROW_BUILDERS.mpqc = mpQcRow;

async function materialQcSection(m) {
  const s = await loadSettings();
  const qc = m.qc || {};
  const tests = qc.tests && qc.tests.length ? qc.tests : (s.mp_qc_tests || []).map((t) => ({ test: t }));
  return `<section><h2>Control de conformidad</h2><form class="panel form" data-form="materialQc" data-id="${esc(m.uuid)}" novalidate>
    ${formMsg()}
    <p class="hint">El lote debe cumplir sus especificaciones (anexo III). Anota los ensayos o comprobaciones hechos, por ejemplo la del boletín de análisis del proveedor.</p>
    <div data-rows="mpqc">${(tests.length ? tests : [{}]).map((t) => mpQcRow(t)).join('')}</div>
    <button type="button" class="btn secondary small" data-act="addRow" data-kind="mpqc">${ICON.plus}Añadir ensayo</button>
    <div class="grid2">
      ${signerField('qc_by', 'Realizado por', qc.by, { other: true })}
      ${field('Fecha del control', dateInput('qc_date', qc.date))}
    </div>
    ${field('Fecha de repetición del control analítico', dateInput('retest_date', m.retest_date), 'Solo si procede (en lugar de la caducidad).')}
    <button class="btn secondary block" type="submit">Guardar control de conformidad</button>
  </form></section>`;
}
/** Lote rechazado: devolución al proveedor o eliminación, que debe registrarse (PN/L/PG/005/00, 4.2). */
function disposalForm(m, store = 'material') {
  const d = m.disposal || {};
  return `<form class="panel form spaced" data-form="recordDisposal" data-store="${store}" data-id="${esc(m.uuid)}" novalidate>
    ${formMsg()}
    <p class="sublabel">Destino del lote rechazado</p>
    <div class="grid2">
      ${field('Destino', `<select name="method">${options(['', ...Object.keys(DISPOSALS)], d.method || '', { '': 'Elegir', ...DISPOSALS })}</select>`)}
      ${field('Fecha', dateInput('date', d.date || todayIso()))}
    </div>
    ${field('Detalle', text('detail', `value="${esc(d.detail || '')}" maxlength="200"`), 'Nº de albarán de devolución o método de eliminación según su peligrosidad.')}
    ${signerField('by', 'Firma', d.by)}
    <button class="btn secondary block" type="submit">Registrar el destino</button>
    <p class="hint">Mientras tanto, mantenlo aparte y etiquetado como rechazado.</p>
  </form>`;
}
const canFinish = (r) => !lotArchived(r) && ['aceptado', 'bloqueado'].includes(r.status);
/** Aviso en la cabecera de la ficha: en el archivo (terminado, caducado o rechazado) o sin existencias y aún en la lista. */
function archiveBanner(r, store = 'material') {
  const { g } = archiveStore(store);
  const c = r.closure || {};
  const reason = archiveReason(r);
  const unit = esc(unitOf(store, r));
  const undo = (label) => `<button class="btn small secondary" type="button" data-act="reopenLot" data-store="${store}" data-id="${esc(r.uuid)}">${label}</button>`;
  const inArchive = 'Está en el archivo: no sale en la lista ni se puede usar en elaboraciones.';
  if (reason === 'terminada') {
    return `<div class="msg plain reminder"><p>Retirad${g} por agotad${g} el ${fmtDay(c.date)}${c.by ? ` por ${esc(c.by)}` : ''}${c.left > 0 ? ` (en la app quedaban ${fmtNum(c.left)} ${unit})` : ''}. ${inArchive}</p>${undo('Devolver a la lista')}</div>`;
  }
  if (reason === 'defectuosa') {
    return `<div class="msg plain reminder"><p>Retirad${g} por defecto${c.defect ? ` (${esc(c.defect)})` : ''}. ${esc(DISPOSALS[c.method] || 'Retirado')} el ${fmtDay(c.date)}${c.detail ? ` (${esc(c.detail)})` : ''}${c.by ? ` por ${esc(c.by)}` : ''}. ${inArchive}</p>${undo('Anular la retirada')}</div>`;
  }
  if (reason === 'rechazada') {
    const d = r.disposal;
    return `<div class="msg plain reminder"><p>Rechazad${g}${isDay(r.decision_date) ? ` el ${fmtDay(r.decision_date)}` : ''}. ${esc(DISPOSALS[d.method])} el ${fmtDay(d.date)}${d.detail ? ` (${esc(d.detail)})` : ''}${d.by ? ` por ${esc(d.by)}` : ''}. ${inArchive}</p>${undo('Anular el registro del destino')}</div>`;
  }
  if (reason === 'caducada') {
    const when = expiryWhen(r, g);
    if (r.closure) return `<div class="msg plain reminder"><p>${when}. ${esc(DISPOSALS[c.method] || 'Retirado')} el ${fmtDay(c.date)}${c.detail ? ` (${esc(c.detail)})` : ''}${c.by ? ` por ${esc(c.by)}` : ''}. Está en el archivo.</p>${undo('Anular la retirada')}</div>`;
    if (pendingElimination(r)) return `<p class="msg error">${when} y quedan ${fmtNum(r.quantity)} ${unit}. Ha salido de la lista y no se puede usar: retíralo del laboratorio y regístralo más abajo, en «Retirada del lote».</p>`;
    return `<p class="msg plain">${when}, sin existencias. Está en el archivo.</p>`;
  }
  if (canFinish(r) && !(r.quantity > 0)) {
    return `<div class="msg warn reminder"><p>No quedan existencias. Si se ha agotado, retíralo: saldrá de la lista y pasará al archivo.</p><button class="btn small" type="button" data-act="finishLot" data-store="${store}" data-id="${esc(r.uuid)}">Retirar por agotad${g}</button></div>`;
  }
  return '';
}
/** Se puede retirar por caducado: no rechazado (tiene su destino), sin retirar y, si ya caducó, con existencias. */
const canExpire = (r) => !r.deleted_at && !r.closure && r.status !== 'rechazado' && (!lotExpired(r) || (r.quantity ?? 0) > 0);
/**
 * Retirada del lote (v0.3.45): por agotado (sale al archivo; motivo guardado 'terminada') o por caducado (devolución
 * al proveedor o eliminación según su peligrosidad), con fecha y firma. Un caducado con existencias solo puede
 * retirarse por caducado. El acondicionamiento se puede retirar también por defecto (v0.3.46, motivo 'defectuosa'),
 * y al retirarlo se puede registrar en el momento la reposición con un lote nuevo.
 */
function withdrawSection(r, store = 'material') {
  const { g } = archiveStore(store);
  const agot = canFinish(r) && !lotExpired(r);
  const def = store === 'packaging' && agot;
  const cad = canExpire(r);
  if (!agot && !cad) return '';
  const unit = esc(unitOf(store, r));
  const left = isNum(r.quantity) && r.quantity > 0 ? `${fmtNum(r.quantity)} ${unit}` : '';
  const only = agot && cad ? '' : agot && !def ? 'agotado' : !agot ? 'caducado' : '';
  const opt = (value, title, note) => `<label class="check withdraw-opt"><input type="radio" name="why" value="${value}"${only === value ? ' checked' : ''}><span><strong>${title}</strong><span class="hint">${note}</span></span></label>`;
  return `<section><h2>Retirada del lote</h2>
    <form class="panel form" data-form="withdrawLot" data-store="${store}" data-id="${esc(r.uuid)}" novalidate>
      ${formMsg()}
      <fieldset class="group"><legend>¿Por qué se retira?</legend><div class="checks">
        ${agot ? opt('agotado', `Por agotad${g}`, `Se ha acabado el producto.${left ? ` En la app quedan ${left}: el stock pasa a 0.` : ''}`) : ''}
        ${def ? opt('defecto', 'Por defecto', `Tiene un defecto (roto, mal cerrado, mal impreso...): se devuelve al proveedor o se elimina.${left ? ` Se retiran las ${left} que quedan.` : ''}`) : ''}
        ${cad ? opt('caducado', `Por caducad${g}`, lotExpired(r) ? `Caducó el ${fmtDay(r.expiry)}${left ? ` y quedan ${left}` : ''}: devolución al proveedor o eliminación.` : `Se devuelve al proveedor o se elimina según su peligrosidad.${isDay(r.expiry) ? ` Caduca el ${fmtDay(r.expiry)}.` : ''}`) : ''}
      </div></fieldset>
      ${def ? `<div data-why-def hidden>${field('Defecto', text('defect', 'maxlength="200" placeholder="Tapas que no cierran, envases rotos..."'))}</div>` : ''}
      <div data-why-dest${only === 'caducado' ? '' : ' hidden'}>
        ${field('Destino', `<select name="method">${options(['', ...Object.keys(DISPOSALS)], '', { '': 'Elegir', ...DISPOSALS })}</select>`)}
        ${field('Detalle', text('detail', 'maxlength="200"'), store === 'packaging' ? 'Cómo se ha eliminado o nº de albarán de devolución.' : 'Método de eliminación según su peligrosidad o nº de albarán de devolución.')}
      </div>
      <div class="grid2">
        ${field('Fecha', dateInput('date', todayIso(), `max="${todayIso()}"`))}
        ${signerField('by', 'Firma')}
      </div>
      ${store === 'packaging' ? checkbox('restock', 'Registrar ahora la reposición con un lote nuevo', true) : ''}
      <button class="btn secondary block" type="submit">${ICON.archive}Retirar el lote</button>
      <p class="hint">Sale de la lista y pasa al archivo con su ficha, sus documentos y su trazabilidad. Si te equivocas, se puede deshacer desde su ficha.${store === 'packaging' ? ' La reposición se puede registrar también más tarde, desde la ficha del lote retirado.' : ''}</p>
    </form>
  </section>`;
}
CHANGE_HOOKS.push((t) => {
  if (t.name !== 'why' || !t.closest('form[data-form="withdrawLot"]')) return;
  const why = t.form.elements.why.value;
  const dest = $('[data-why-dest]', t.form);
  if (dest) dest.hidden = !['caducado', 'defecto'].includes(why);
  const def = $('[data-why-def]', t.form);
  if (def) def.hidden = why !== 'defecto';
});
/** Revisión anual del estado del producto por el farmacéutico (PN/L/PG/005/00, 4.3). */
function reviewBlock(m, store = 'material') {
  const r = lastReview(m);
  return `<div class="panel stack spaced">
    <p><strong>Revisión anual del estado:</strong> ${r ? `${fmtDay(r.date)} por ${esc(r.by)}` : 'sin registrar'}.</p>
    <button class="btn secondary small" type="button" data-act="recordReview" data-store="${store}" data-id="${esc(m.uuid)}">Registrar revisión de hoy</button>
  </div>`;
}
/** Eliminación de acondicionamiento caducado, obsoleto o deteriorado: se registra y descuenta del stock (PN/L/PG/006/00, 4.3). */
function eliminationForm(p) {
  const list = Array.isArray(p.eliminations) ? p.eliminations : [];
  return `<form class="panel form spaced" data-form="packElimination" data-id="${esc(p.uuid)}" novalidate>
    ${formMsg()}
    <p class="sublabel">Eliminación de material caducado u obsoleto</p>
    ${list.length ? `<ul class="plain">${list.map((e) => `<li>${fmtDay(e.date)}: ${fmtNum(e.qty)} uds. por ${esc(PACK_ELIMINATION[e.reason] || e.reason)}${e.by ? ` (${esc(e.by)})` : ''}</li>`).join('')}</ul>` : ''}
    <div class="grid2">
      ${field('Unidades eliminadas', `<input type="text" inputmode="numeric" name="qty" maxlength="7">`)}
      ${field('Motivo', `<select name="reason">${options(Object.keys(PACK_ELIMINATION), 'caducado', { caducado: 'Caducado', obsoleto: 'Obsoleto', deteriorado: 'Deteriorado' })}</select>`)}
    </div>
    <div class="grid2">
      ${field('Fecha', dateInput('date', todayIso()))}
      ${signerField('by', 'Firma')}
    </div>
    <button class="btn secondary block" type="submit">Registrar la eliminación</button>
    <p class="hint">Queda en las observaciones del registro y se descuenta del stock.</p>
  </form>`;
}

/* Lote nuevo: el nº de registro interno sale del índice de materias primas (109 → 109.4) y se asigna al registrarlo.
   Si la materia prima no está en el índice, se añade con el nº que se indique (se propone el siguiente libre). */
const SUB_HINT = 'Si está en el índice de materias primas, el envase toma su nº siguiente (por ejemplo, 109.4). Si no, se añade al índice al registrar el lote.';
function subBoxHtml(subs) {
  return `<datalist id="subList">${liveSubs(subs).sort(byText('name')).map((s) => `<option value="${esc(s.name)}">${s.number}</option>`).join('')}</datalist>
    <div class="subbox" data-sub-box>
      <p class="msg plain" data-sub-info>${esc(SUB_HINT)}</p>
      <div class="grid2" data-sub-new hidden>
        ${field('Nº de la materia prima', '<input type="text" inputmode="numeric" name="sub_number" maxlength="6" data-sub-num>', 'Se propone el siguiente libre. Si ya tiene nº en vuestro libro, pon ese.')}
        ${field('Envases ya numerados', '<input type="text" inputmode="numeric" name="sub_prior" value="0" maxlength="6" data-sub-num>', 'Fuera de la app. Si el último del libro fue el 109.3, pon 3.')}
      </div>
    </div>`;
}
/** Explica qué nº tomará el envase según el nombre escrito. commit: al salir de la casilla (muestra el alta en el índice). */
async function updateSubBox(form, commit) {
  const box = $('[data-sub-box]', form);
  if (!box) return;
  const tok = String(Number(box.dataset.tok || 0) + 1);
  box.dataset.tok = tok;
  const [subs, lots] = await Promise.all([getAll('substance'), getLive('material')]);
  if (box.dataset.tok !== tok) return;
  const info = $('[data-sub-info]', box);
  const fresh = $('[data-sub-new]', box);
  const name = str(form.elements.name.value);
  const sub = liveSubs(subs).find((s) => sameName(s.name, name));
  if (sub) {
    fresh.hidden = true;
    info.innerHTML = `${esc(sub.name)} tiene el nº <strong>${sub.number}</strong> en el índice. Este envase será el <strong>${esc(nextInternalFor(sub, lots))}</strong>.`;
    return;
  }
  if (!name || (!commit && fresh.hidden)) { fresh.hidden = true; info.textContent = SUB_HINT; return; }
  fresh.hidden = false;
  const num = form.elements.sub_number;
  if (!num.dataset.touched || !str(num.value)) num.value = String(proposedNumber(name, subs, lots));
  const n = /^\d+$/.test(str(num.value)) ? Number(str(num.value)) : NaN;
  const prior = /^\d+$/.test(str(form.elements.sub_prior.value)) ? Number(str(form.elements.sub_prior.value)) : 0;
  const owner = liveSubs(subs).find((s) => s.number === n);
  info.innerHTML = `${esc(name)} aún no está en el índice: se añadirá al registrar el lote.${owner ? ` <span class="bad">El nº ${n} ya es de ${esc(owner.name)}.</span>` : Number.isInteger(n) && n > 0 ? ` Este envase será el <strong>${n}.${lastSeq(n, lots, prior) + 1}</strong>.` : ''}`;
}
INPUT_HOOKS.push((t) => {
  if (t.matches('[data-sub-num]')) { if (t.name === 'sub_number') t.dataset.touched = '1'; updateSubBox(t.form, true); }
  else if (t.matches('[data-sub-name]')) updateSubBox(t.form, false);
});
CHANGE_HOOKS.push((t) => { if (t.matches('[data-sub-name]')) updateSubBox(t.form, true); });
// Recepción abierta desde la ficha del índice: el nombre ya viene puesto, así que se copian sus especificaciones.
AFTER_RENDER.push(() => {
  const el = $('form[data-form="material"]:not([data-id]) [data-prefilled]');
  if (!el) return;
  el.removeAttribute('data-prefilled');
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
});

function viewMaterialFormHtml(m, subs = [], preset = null) {
  const v = m || { status: 'cuarentena', received_date: todayIso(), unit: 'g', kind: 'excipiente', name: preset ? preset.name : '' };
  const detected = edoMatch(v.name);
  const kindField = field('Tipo', `<select name="kind">${options(Object.keys(KIND_LABELS), v.kind || 'excipiente', { ...KIND_LABELS, ambos: 'Activo o excipiente' })}</select>`, 'Uso habitual. Lo que cuenta es la función que se marca en cada fórmula.');
  return `<form class="form" data-form="material" ${m ? `data-id="${esc(m.uuid)}"` : ''}${m && isDay(m.retest_date) ? ' data-retest' : ''} novalidate>
    ${formMsg()}
    <fieldset class="group"><legend>Identificación</legend>
      ${field('Nombre (DOE o DCI)', text('name', `value="${esc(v.name || '')}" required maxlength="160" data-edo-source${m ? '' : ` data-sub-name list="subList" autocomplete="off"${preset ? ' data-prefilled' : ''}`}`))}
      <p class="hint edo-hint" data-edo-hint>${detected ? `Figura como excipiente de declaración obligatoria: ${esc(detected)}.` : ''}</p>
      ${m ? `<div class="grid2">
        ${kindField}
        ${field('Nº registro interno', text('internal_no', `value="${esc(v.internal_no || '')}" maxlength="40"`), 'Nº de la materia prima en el índice y nº de envase (109.4). Si lo dejas vacío, toma el siguiente.')}
      </div>` : `${subBoxHtml(subs)}${kindField}`}
      ${checkbox('edo', 'Excipiente de declaración obligatoria', m ? m.edo : Boolean(detected), 'data-edo-check')}
    </fieldset>
    <fieldset class="group"><legend>Recepción</legend>
      ${field('Proveedor', text('supplier', `value="${esc(v.supplier || '')}" maxlength="160"`))}
      <div class="grid2">
        ${field('Lote del proveedor', text('lot', `value="${esc(v.lot || '')}" required maxlength="100"`))}
        ${field('Nº control de calidad', text('qc_no', `value="${esc(v.qc_no || '')}" maxlength="80"`), 'Nº de boletín de análisis.')}
      </div>
      <div class="grid2">
        ${field('Fecha de recepción', dateInput('received_date', v.received_date))}
        ${field('Nº de envases', `<input type="text" inputmode="numeric" name="containers" value="${esc(v.containers ?? '')}" maxlength="5">`)}
      </div>
      ${checkbox('pack_included', 'Se elabora en su propio envase, que sirve de acondicionamiento de la fórmula', Boolean(v.pack_included), 'data-pack-incl')}
      <div data-pack-desc${v.pack_included ? '' : ' hidden'}>${field('Descripción del envase', text('pack_desc', `value="${esc(v.pack_desc || '')}" maxlength="160" placeholder="Frasco de plástico de 100 ml con aplicadores"`), 'Por ejemplo, vehículos como Finastopic: el frasco con sus aplicadores es el envase final. Aparece en la guía y en la ficha 2.')}</div>
      <div class="grid2">
        ${field(m ? 'Stock actual' : 'Cantidad recibida', decimal('quantity', `value="${esc(inputNum(v.quantity))}" required`))}
        ${field('Unidad', `<select name="unit">${options(MATERIAL_UNITS, v.unit || 'g')}</select>`)}
      </div>
      <div class="grid2">
        ${field('Stock mínimo', decimal('min_stock', `value="${esc(inputNum(v.min_stock))}"`), 'Aviso de reposición.')}
        ${field('Caducidad', dateInput('expiry', v.expiry), m && isDay(m.retest_date) ? `Próximo control analítico: ${fmtDay(m.retest_date)}.` : '')}
      </div>
      ${field('Código de artículo', text('code', `value="${esc(v.code || '')}" maxlength="80"`), 'Opcional: código del proveedor.')}
    </fieldset>
    <fieldset class="group"><legend>Inspección en la recepción</legend>
      ${Object.entries(MP_RECEPTION_CHECKS).map(([k, label]) => checkbox(`rc_${k}`, esc(label), Boolean(v.reception && v.reception[k]))).join('')}
      <div class="grid2">
        ${signerField('rc_by', 'Realizada por', v.reception ? v.reception.by : undefined, { other: true })}
        ${field('Fecha', dateInput('rc_date', (v.reception && v.reception.date) || v.received_date || todayIso()))}
      </div>
      <p class="hint">Si algo no es correcto, la materia prima no se registra: se devuelve al proveedor. Al registrarla queda en cuarentena, con la etiqueta original del proveedor.</p>
    </fieldset>
    <fieldset class="group"><legend>Especificaciones (anexo III)</legend>
      <p class="hint" data-spec-copied hidden></p>
      <button type="button" class="btn secondary small" data-act="fillSpecsFromFn">Proponer desde el Formulario Nacional</button>
      ${field('Origen de las especificaciones', `<select name="spec_source">${options(['', ...Object.keys(SPEC_SOURCES)], v.spec_source || '', { '': 'Elegir', ...SPEC_SOURCES })}</select>`, 'Por este orden: RFE; si no está, otra farmacopea de reconocido prestigio; y si no, las del fabricante o proveedor.')}
      <div class="grid2">
        ${field('Monografía n.º', text('spec_monograph_no', `value="${esc(v.spec_monograph_no || '')}" maxlength="40"`), 'Si cumple RFE.')}
        ${field('Farmacopea', text('spec_pharmacopoeia', `value="${esc(v.spec_pharmacopoeia || '')}" maxlength="80"`), 'Si es otra (Ph. Eur., USP...).')}
      </div>
      ${field('Monografía', text('monograph', `value="${esc(v.monograph || '')}" maxlength="160"`), 'Si cumple RFE, su título (sale junto al nº). Si es otra farmacopea, su monografía; si es del fabricante, su documento de especificaciones.')}
      ${field('Identificación', `<textarea name="spec_identification" maxlength="1500">${esc(v.spec_identification || '')}</textarea>`)}
      ${field('Impurezas', `<textarea name="spec_impurities" maxlength="1500">${esc(v.spec_impurities || '')}</textarea>`)}
      ${field('Descripción de los procedimientos analíticos', `<textarea name="spec_methods" maxlength="3000">${esc(specMethods(v))}</textarea>`)}
      ${field('Condiciones de conservación', text('storage', `value="${esc(v.storage || '')}" maxlength="200"`))}
      ${field('Precauciones al manipular', `<textarea name="handling" maxlength="1000">${esc(v.handling || '')}</textarea>`)}
      ${field('Toxicidad y peligrosidad', `<textarea name="toxicity" maxlength="1000">${esc(v.toxicity || '')}</textarea>`)}
    </fieldset>
    ${field('Observaciones', `<textarea name="observations" maxlength="2000">${esc(v.observations || '')}</textarea>`, 'Aparecen en el registro de materias primas.')}
    ${m ? '' : '<p class="hint">Se registra en cuarentena hasta la decisión del farmacéutico.</p>'}
    <button class="btn block" type="submit">${m ? 'Guardar cambios' : 'Registrar lote'}</button>
  </form>`;
}
async function viewMaterialForm(id, subId) {
  const m = id ? await getOne('material', id) : null;
  if (id && (!m || m.deleted_at)) return empty(m ? 'Esta ficha está en la papelera. Restáurala para cambiarla.' : 'Este lote no existe.', '');
  const subs = m ? [] : await getAll('substance');
  const preset = subId ? liveSubs(subs).find((s) => s.uuid === subId) || null : null;
  if (preset) state.parent = `#indicemp--${preset.uuid}`;
  return viewMaterialFormHtml(m, subs, preset);
}

// El campo de descripción del envase solo aparece si el envase sirve de acondicionamiento.
CHANGE_HOOKS.push((t) => {
  if (!t.matches('[data-pack-incl]')) return;
  const box = $('[data-pack-desc]', t.form);
  if (box) box.hidden = !t.checked;
});

// Aviso automático de excipiente de declaración obligatoria al escribir el nombre.
INPUT_HOOKS.push((t) => {
  if (!t.matches('[data-edo-source]')) return;
  const form = t.closest('form');
  const hit = edoMatch(t.value);
  const hint = $('[data-edo-hint]', form);
  if (hint) hint.textContent = hit ? `Figura como excipiente de declaración obligatoria: ${hit}.` : '';
  const check = $('[data-edo-check]', form);
  if (check && hit && !check.dataset.touched) check.checked = true;
});
CHANGE_HOOKS.push((t) => { if (t.matches('[data-edo-check]')) t.dataset.touched = '1'; });

function stockAdjustForm(store, r) {
  return `<form class="panel form" data-form="stockAdjust" data-store="${store}" data-id="${esc(r.uuid)}" novalidate>
    ${formMsg()}
    <div class="grid2">
      ${field(`Stock real (${esc(store === 'packaging' ? 'unidades' : r.unit)})`, decimal('quantity', `value="${esc(inputNum(r.quantity))}"`))}
      ${field('Motivo', text('reason', 'maxlength="160" placeholder="Recuento, merma, rotura..."'))}
    </div>
    <button class="btn secondary" type="submit">Guardar stock</button>
  </form>`;
}

async function uniqueInternal(store, value, selfId) {
  if (!value) return;
  const clash = (await getLive(store)).find((x) => x.uuid !== selfId && x.internal_no && lc(x.internal_no) === lc(value));
  if (clash) throw new InputError(`El nº de registro interno ${value} ya está asignado a ${clash.name}${clash.lot ? ` (lote ${clash.lot})` : ''}.`);
}

Object.assign(FORMS, {
  async material(form) {
    const d = formData(form);
    const prev = form.dataset.id ? await getOne('material', form.dataset.id) : null;
    if (prev && prev.deleted_at) throw new InputError('Esta ficha está en la papelera. Restáurala para cambiarla.');
    const name = str(d.name); const lot = str(d.lot); const code = str(d.code);
    if (!name || !lot) throw new InputError('El nombre y el lote son obligatorios.');
    const quantity = parseNum(d.quantity, prev ? 'Stock actual' : 'Cantidad recibida');
    if (quantity === null || quantity < 0) throw new InputError('Indica la cantidad.');
    const minStock = parseNum(d.min_stock, 'Stock mínimo');
    const containers = intOrNull(d.containers, 'Nº de envases');
    const reception = {
      ...Object.fromEntries(Object.keys(MP_RECEPTION_CHECKS).map((k) => [k, d[`rc_${k}`] === 'on'])),
      by: readSigner(form, 'rc_by', prev && prev.reception && prev.reception.by, { other: true, required: false }), date: isDay(d.rc_date) ? d.rc_date : null,
    };
    if (!prev && !inspectionDone(reception)) throw new InputError('Marca las tres comprobaciones de la recepción. Si alguna no se cumple, la materia prima no se registra: se devuelve al proveedor.');
    if (d.pack_included === 'on' && !str(d.pack_desc)) throw new InputError('Describe el envase que sirve de acondicionamiento (por ejemplo: frasco de plástico de 100 ml con aplicadores).');
    // Nº de registro interno: el siguiente de su materia prima en el índice (109.4); si no está, se añade al índice.
    const [subsAll, lotsAll] = await Promise.all([getAll('substance'), getLive('material')]);
    const live = liveSubs(subsAll);
    const others = lotsAll.filter((x) => !prev || x.uuid !== prev.uuid);
    let sub = null; let newSub = null; let internal = '';
    if (!prev) {
      sub = live.find((s) => sameName(s.name, name)) || null;
      if (!sub) {
        newSub = {
          uuid: newId(), name: name.slice(0, 160),
          number: intOrNull(d.sub_number, 'Nº de la materia prima') ?? proposedNumber(name, subsAll, lotsAll),
          prior_count: intOrNull(d.sub_prior, 'Envases ya numerados') ?? 0, notes: '',
        };
        checkSubstance(newSub, null, subsAll, lotsAll);
        sub = newSub;
      }
      internal = nextInternalFor(sub, lotsAll);
    } else {
      // Si se cambia el nombre, el lote pasa a la materia prima del índice con ese nombre (si la hay).
      sub = (sameName(prev.name, name) && live.find((s) => s.uuid === prev.substance_uuid)) || live.find((s) => sameName(s.name, name)) || null;
      internal = str(d.internal_no);
      if (!internal && sub) internal = nextInternalFor(sub, others);
      const p = parseInternal(internal);
      if (p && sub && p.n !== sub.number) throw new InputError(`El nº ${internal} no es de ${sub.name}, que tiene el nº ${sub.number} en el índice. Corrígelo o deja la casilla vacía para darle el siguiente (${nextInternalFor(sub, others)}).`);
      const owner = p && !sub && live.find((s) => s.number === p.n);
      if (owner) throw new InputError(`El nº ${internal} es de la numeración de ${owner.name} (nº ${owner.number} en el índice).`);
    }
    await uniqueInternal('material', internal, prev && prev.uuid);
    if (code && lotsAll.some((m) => m.uuid !== (prev && prev.uuid) && m.code && lc(m.code) === lc(code) && lc(m.lot) === lc(lot))) {
      throw new InputError('Ya existe ese código de artículo con el mismo lote.');
    }
    const rec = {
      ...(prev || { uuid: newId(), status: 'cuarentena', quantity_received: quantity }),
      name: name.slice(0, 160), kind: KIND_LABELS[d.kind] ? d.kind : 'excipiente', edo: d.edo === 'on', internal_no: internal.slice(0, 40), substance_uuid: sub ? sub.uuid : '',
      pack_included: d.pack_included === 'on', pack_desc: d.pack_included === 'on' ? str(d.pack_desc).slice(0, 160) : '',
      supplier: str(d.supplier).slice(0, 160), lot: lot.slice(0, 100), qc_no: str(d.qc_no).slice(0, 80),
      received_date: isDay(d.received_date) ? d.received_date : null, containers,
      quantity, unit: MATERIAL_UNITS.includes(d.unit) ? d.unit : 'g', min_stock: minStock,
      expiry: isDay(d.expiry) ? d.expiry : null, code: code.slice(0, 80),
      reception,
      spec_source: SPEC_SOURCES[d.spec_source] ? d.spec_source : '', spec_monograph_no: str(d.spec_monograph_no).slice(0, 40), spec_pharmacopoeia: str(d.spec_pharmacopoeia).slice(0, 80),
      spec_identification: str(d.spec_identification).slice(0, 1500), spec_impurities: str(d.spec_impurities).slice(0, 1500), spec_methods: str(d.spec_methods).slice(0, 3000),
      monograph: str(d.monograph).slice(0, 160), storage: str(d.storage).slice(0, 200),
      handling: str(d.handling).slice(0, 1000), toxicity: str(d.toxicity).slice(0, 1000), observations: str(d.observations).slice(0, 2000),
    };
    // Al añadir la materia prima al índice se enlazan también sus lotes anteriores (conservan su nº).
    const linked = newSub ? lotsToLink(newSub, others) : [];
    await saveMany([...(newSub ? [['substance', newSub]] : []), ['material', rec], ...linked], prev ? 'edicion_materia_prima' : 'alta_lote_materia_prima', `${rec.name} / ${rec.lot}${rec.internal_no ? ` (${rec.internal_no})` : ''}`,
      newSub ? [['alta_indice_mp', `${newSub.number} ${newSub.name}`]] : []);
    toast(prev ? 'Ficha guardada.' : `Lote registrado con el nº ${rec.internal_no}${newSub ? ` (${rec.name}, nº ${newSub.number}, añadida al índice)` : ''}. Queda en cuarentena hasta su aceptación.`);
    location.hash = `#materias--${rec.uuid}`;
  },

  async materialQc(form) {
    const m = await getOne('material', form.dataset.id);
    if (!m) throw new InputError('Esta ficha ya no existe.');
    const all = new FormData(form);
    const tests = all.getAll('mq_test'); const methods = all.getAll('mq_method'); const results = all.getAll('mq_result'); const oks = all.getAll('mq_ok');
    m.qc = {
      tests: tests.map((t, i) => ({ test: str(t).slice(0, 120), method: str(methods[i]).slice(0, 160), result: str(results[i]).slice(0, 160), ok: oks[i] === 'si' ? true : oks[i] === 'no' ? false : null }))
        .filter((t) => t.test || t.result || t.method),
      by: readSigner(form, 'qc_by', m.qc && m.qc.by, { other: true, required: false }),
      date: isDay(all.get('qc_date')) ? all.get('qc_date') : null,
      methods: (m.qc && m.qc.methods) || '',   // desde la v0.3.14 los procedimientos analíticos van en las especificaciones
    };
    m.retest_date = isDay(all.get('retest_date')) ? all.get('retest_date') : null;
    if (m.qc.tests.some((t) => t.result && t.ok === null)) throw new InputError('Indica si cada ensayo con resultado es conforme o no.');
    await save('material', m, 'control_calidad_materia_prima', `${m.name} / ${m.lot}: ${m.qc.tests.filter((t) => t.result).length} ensayos`);
    toast('Control de conformidad guardado.');
    await route();
  },

  async stockAdjust(form) {
    const { store, id } = form.dataset;
    if (!['material', 'packaging'].includes(store)) return;
    const r = await getOne(store, id);
    if (!r) throw new InputError('Esta ficha ya no existe.');
    const q = parseNum(form.elements.quantity.value, 'Stock real');
    if (q === null || q < 0) throw new InputError('Indica el stock real.');
    const reason = str(form.elements.reason.value).slice(0, 160);
    if (!reason) throw new InputError('Indica el motivo de la regularización.');
    const before = r.quantity;
    r.quantity = q;
    const unit = store === 'packaging' ? 'unidades' : r.unit;
    await save(store, r, store === 'material' ? 'edicion_materia_prima' : 'edicion_acondicionamiento', `${r.name} / ${r.lot || '—'}: stock ${fmtNum(before)} → ${fmtNum(q)} ${unit} (${reason})`);
    toast('Stock regularizado.');
    await route();
  },
});

STATUS_CHECKS.material = async (m, status) => {
  if (!['aceptado', 'rechazado'].includes(status)) return null;
  if (status === 'rechazado') {
    return { title: 'Rechazar materia prima', message: `Se registrará el rechazo de ${m.name} (lote ${m.lot}) con fecha de hoy. Debe devolverse al proveedor o eliminarse lo antes posible, y mantenerse aparte y etiquetada mientras tanto. Después registra su destino.`, confirmLabel: 'Rechazar', danger: true };
  }
  // El nº de registro interno se da al registrar la recepción; los lotes anteriores que no lo tengan lo toman al aceptarlos.
  const sub = m.internal_no ? null : substanceOf(m, await getAll('substance'));
  const proposed = sub ? nextInternalFor(sub, await getLive('material')) : '';
  const missing = [];
  if (!m.internal_no && !proposed) missing.push(`el nº de registro interno (añade ${m.name} al índice de materias primas)`);
  if (!inspectionDone(m.reception)) missing.push('la inspección en la recepción');
  const hasBulletin = (await docsOf(m.uuid)).some((f) => f.kind === 'boletin');
  if (!m.qc_no && !hasBulletin) missing.push('el nº de control de calidad o el boletín de análisis');
  if (specMissing(m).length) missing.push(`las especificaciones (${specMissing(m).join(', ')})`);
  if (!((m.qc && m.qc.tests) || []).some((t) => t.result)) missing.push('el resultado del control de conformidad');
  if (((m.qc && m.qc.tests) || []).some((t) => t.ok === false)) missing.push('que todos los ensayos sean conformes (hay alguno no conforme)');
  if (isDay(m.expiry) && daysUntil(m.expiry) < 0) missing.push('una caducidad vigente (el lote está caducado)');
  const numberLine = proposed ? `\n\nSe le asigna el nº de registro interno ${proposed}: anótalo en la etiqueta del envase. Se puede cambiar en «Editar ficha».` : '';
  return {
    title: 'Aceptar materia prima',
    message: missing.length
      ? `Falta ${missing.join('; ')}. Mientras no se compruebe que cumple sus especificaciones, debería seguir en cuarentena.${numberLine}\n\n¿Aceptarla igualmente?`
      : `Se registrará la aceptación de ${m.name} (lote ${m.lot}) con fecha de hoy.${numberLine}`,
    confirmLabel: missing.length ? 'Aceptar igualmente' : 'Aceptar',
    apply: proposed ? (rec) => { rec.internal_no = proposed; rec.substance_uuid = sub.uuid; } : null,
  };
};

// Lotes aceptados con existencias cuyo estado no se ha revisado en el último año (PN/L/PG/005/00, 4.3).
ALERT_SOURCES.push(async () => {
  const year = 365 * 864e5;
  const tagged = [
    ...(await getLive('material')).map((r) => ({ r, route: 'materias' })),
    ...(await getLive('packaging')).map((r) => ({ r, route: 'envases' })),
  ];
  const due = tagged.filter(({ r }) => {
    if (r.status !== 'aceptado' || !(r.quantity > 0) || lotArchived(r)) return false;
    const last = lastReview(r);
    const since = Date.parse((last && last.date) || r.decision_date || r.received_date || r.created_at);
    return Number.isFinite(since) && Date.now() - since > year;
  });
  if (!due.length) return [];
  const routes = [...new Set(due.map((d) => d.route))];
  return [{
    tone: 'amber', kind: 'Revisión anual', title: `${due.length} ${due.length === 1 ? 'lote' : 'lotes'} sin revisar en el último año`,
    text: `El farmacéutico debe evaluar el estado de materias primas y acondicionamiento al menos una vez al año: ${due.slice(0, 4).map(({ r }) => `${r.name}${r.lot ? ` (${r.lot})` : ''}`).join(', ')}${due.length > 4 ? '…' : ''}.`,
    href: due.length === 1 ? `#${due[0].route}--${due[0].r.uuid}` : `#${routes[0]}`,
  }];
});

// Lote nuevo de un producto ya registrado: se copian sus especificaciones (anexo III), que son del producto.
const SPEC_FIELDS = ['spec_source', 'spec_monograph_no', 'spec_pharmacopoeia', 'monograph', 'spec_identification', 'spec_impurities', 'spec_methods', 'storage', 'handling', 'toxicity'];
CHANGE_HOOKS.push(async (t) => {
  const form = t.form;
  if (!form || !form.matches('form[data-form="material"]:not([data-id])') || t.name !== 'name') return;
  if (SPEC_FIELDS.some((k) => str(form.elements[k].value))) return;
  const prev = (await getLive('material')).filter((m) => fold(m.name) === fold(t.value) && SPEC_FIELDS.some((k) => str(k === 'spec_methods' ? specMethods(m) : m[k])))
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))[0];
  if (!prev) { await fillFromFn(form, { quiet: true }); return; }
  SPEC_FIELDS.forEach((k) => { form.elements[k].value = k === 'spec_methods' ? specMethods(prev) : (prev[k] || ''); });
  if (KIND_LABELS[prev.kind]) form.elements.kind.value = prev.kind;
  if (MATERIAL_UNITS.includes(prev.unit)) form.elements.unit.value = prev.unit;
  const note = $('[data-spec-copied]', form);
  if (note) { note.textContent = `Especificaciones copiadas del lote ${prev.lot}. Revísalas por si han cambiado.`; note.hidden = false; }
  refreshNeeded(form);
});

// ------------------------------------------------------------------ especificaciones del Formulario Nacional
/*
 * Materias primas con monografía en el Formulario Nacional (3.ª ed.) o que aparecen en sus tablas de materias primas,
 * con su monografía de la RFE. Se usan para proponer el anexo III: «Cumple RFE», nº y título de la monografía,
 * características y conservación cuando el FN las da. Solo se rellenan casillas vacías.
 */
let fnMaterialsPromise = null;
const FN_STOP = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'y', 'en', 'al', 'por', 'ciento', 'a', 'con']);
const FN_SYN = { clorhidrato: 'hidrocloruro', sodico: 'sodio', sodica: 'sodio', potasico: 'potasio', potasica: 'potasio', calcico: 'calcio', magnesico: 'magnesio', yodo: 'iodo', yoduro: 'ioduro', yodada: 'iodada', cinc: 'zinc', glicerina: 'glicerol' };
const fnKey = (s) => fold(s).replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w && !FN_STOP.has(w)).map((w) => FN_SYN[w] || w).sort().join(' ');
function loadFnMaterials() {
  if (!fnMaterialsPromise) {
    fnMaterialsPromise = fetch('./datos/fn-materias-primas.json').then((r) => { if (!r.ok) throw new Error(`no se pudo cargar la tabla del Formulario Nacional (${r.status})`); return r.json(); })
      .then((d) => {
        const index = new Map();
        d.materias.forEach((m) => [m.name, ...(m.aliases || [])].forEach((n) => { const k = fnKey(n); if (k && !index.has(k)) index.set(k, m); }));
        return { index, source: d.fuente };
      }).catch((err) => { fnMaterialsPromise = null; throw err; });
  }
  return fnMaterialsPromise;
}
async function fnMaterialFor(name) {
  const k = fnKey(name);
  if (!k) return null;
  return (await loadFnMaterials()).index.get(k) || null;
}
/** Rellena las especificaciones vacías con lo que da el Formulario Nacional para esa materia prima. */
async function fillFromFn(form, { quiet = false } = {}) {
  const name = str(form.elements.name.value);
  let m = null;
  try { m = name ? await fnMaterialFor(name) : null; } catch (err) { if (!quiet) throw new InputError(`No se pudo abrir la tabla del Formulario Nacional: ${err.message}`); return false; }
  const note = $('[data-spec-copied]', form);
  if (!m) {
    if (!quiet) toast(name ? `${name} no está en las tablas del Formulario Nacional. Rellena las especificaciones con el boletín o la ficha técnica.` : 'Escribe primero el nombre de la materia prima.');
    return false;
  }
  const set = (k, v) => { const el = form.elements[k]; if (el && v && !str(el.value)) { el.value = v; return true; } return false; };
  const ref = m.rfe ? `la monografía n.º ${m.rfe} de la RFE` : '';
  let n = 0;
  if (m.rfe) {
    n += set('spec_source', 'rfe');
    n += set('spec_monograph_no', m.rfe);
    n += set('monograph', m.name);
    n += set('spec_identification', `Según ${ref}.${m.car ? ` Características: ${m.car}` : ''}`);
    n += set('spec_impurities', `Según ${ref}.`);
    n += set('spec_methods', `Ensayos y valoración según ${ref}.`);
  } else if (m.car) {
    n += set('spec_identification', `Características: ${m.car}`);
  }
  n += set('storage', m.storage);
  if (note) {
    note.textContent = `${m.rfe ? `Propuesto del Formulario Nacional: ${m.name}${m.fn ? ` (${m.fn})` : ''}, cumple RFE, monografía n.º ${m.rfe}.` : `${m.name}${m.fn ? ` (${m.fn})` : ''} no tiene monografía en la RFE: usa otra farmacopea o las especificaciones del fabricante.`}${/filante/i.test(name) && m.rfe === '1799' ? ' Equivalencia propuesta: compruébala con el boletín del proveedor.' : ''} Revísalo y completa precauciones y toxicidad con la ficha de datos de seguridad.`;
    note.hidden = false;
  }
  refreshNeeded(form);
  if (!quiet) toast(n ? `${n} ${n === 1 ? 'casilla rellenada' : 'casillas rellenadas'} con el Formulario Nacional.` : 'Las casillas ya tenían datos: no se ha cambiado nada.');
  return n > 0;
}
Object.assign(ACTIONS, {
  fillSpecsFromFn: async (el) => { await fillFromFn(el.closest('form')); },
});

// Casillas necesarias para generar los registros en PDF (en rojo en los formularios).
const fieldValue = (form, name) => str(form.elements[name] && form.elements[name].value);
NEEDED.material = {
  goal: 'generar el registro de la materia prima (anexos II y III)',
  after: (f) => (f.dataset.id ? '' : 'Después faltarán el control de conformidad y la decisión del farmacéutico.'),
  fields: (f) => {
    const src = fieldValue(f, 'spec_source');
    return [
      'name', 'supplier', 'lot', 'qc_no', 'received_date', 'containers', 'quantity',
      ...(f.dataset.retest !== undefined ? [] : ['expiry']),
      ...Object.keys(MP_RECEPTION_CHECKS).map((k) => `rc_${k}`),
      'spec_source',
      ...(src === 'rfe' ? ['spec_monograph_no'] : []),
      ...(src === 'otra' ? ['spec_pharmacopoeia', 'spec_identification', 'spec_impurities', 'spec_methods'] : []),
      'storage', 'handling', 'toxicity',
      ...(f.elements.pack_included && f.elements.pack_included.checked ? ['pack_desc'] : []),
    ];
  },
};
NEEDED.materialQc = {
  goal: 'aceptar el lote',
  fields: (f) => {
    const rows = $$('[data-comp]', f);
    const done = rows.filter((r) => str($('[name="mq_result"]', r).value));
    if (!done.length) return rows.length ? ['mq_test', 'mq_result', 'mq_ok'].map((n) => $(`[name="${n}"]`, rows[0])) : [];
    return done.map((r) => $('[name="mq_ok"]', r));
  },
};
NEEDED.recordDisposal = { goal: 'completar el registro del lote rechazado', fields: () => ['method', 'date'] };
NEEDED.packaging = {
  goal: 'generar el registro de acondicionamiento (anexo II)',
  fields: (f) => [
    'name', 'supplier', ...(fieldValue(f, 'kind') === 'secundario' ? [] : ['lot']), 'received_date', 'quantity', 'containers',
    ...Object.keys(PACK_CHECKS).map((k) => `insp_${k}`),
  ],
};

Object.assign(ACTIONS, {
  recordReview: async (el) => {
    const store = el.dataset.store === 'packaging' ? 'packaging' : 'material';
    const m = await getOne(store, el.dataset.id);
    if (!m) return;
    const ok = await ask({
      title: 'Revisión anual',
      message: store === 'material'
        ? `Confirma que has revisado el estado de ${m.name} (lote ${m.lot}): aspecto, envase cerrado y sin daños, etiquetado legible, condiciones de conservación y caducidad.`
        : `Confirma que has revisado el estado de ${m.name}${m.lot ? ` (lote ${m.lot})` : ''}: limpio y sin daños, bien almacenado, etiquetado legible y dentro de caducidad. Si hay material caducado u obsoleto, registra su eliminación.`,
      confirmLabel: 'Registrar revisión', signer: true,
    });
    if (!ok) return;
    m.reviews = [...(Array.isArray(m.reviews) ? m.reviews : []), { date: todayIso(), by: ok }].slice(-20);
    await save(store, m, store === 'material' ? 'revision_anual_materia_prima' : 'revision_anual_acondicionamiento', `${m.name}${m.lot ? ` / ${m.lot}` : ''}`);
    toast('Revisión registrada.');
    await route();
  },
  finishLot: async (el) => {
    const store = el.dataset.store === 'packaging' ? 'packaging' : 'material';
    const A = archiveStore(store);
    const r = await getOne(store, el.dataset.id);
    if (!r || !canFinish(r)) return;
    const left = isNum(r.quantity) && r.quantity > 0 ? r.quantity : 0;
    const what = `${r.name}${r.lot ? ` (lote ${r.lot})` : ''}`;
    const ok = await ask({
      title: `Retirar por agotad${A.g}`,
      message: `${what} sale de la lista de ${A.list} y pasa al archivo, con su ficha, sus documentos y las elaboraciones en que se usó. Ya no se podrá usar en elaboraciones.${left ? `\n\nEn la app quedan ${fmtNum(left)} ${unitOf(store, r)}: el stock pasa a 0.` : ''}\n\nSi te equivocas, puedes devolverlo a la lista desde el archivo.`,
      confirmLabel: 'Retirar', signer: true,
    });
    if (!ok) return;
    r.closure = { reason: 'terminada', date: todayIso(), by: ok, left };
    r.quantity = 0;
    await save(store, r, `lote_terminado_${A.audit}`, `${r.name}${r.lot ? ` / ${r.lot}` : ''}${r.internal_no ? ` (${r.internal_no})` : ''}${left ? `: quedaban ${fmtNum(left)} ${unitOf(store, r)}` : ''}`);
    toast(`${what} está ahora en el archivo.`);
    if (store !== 'packaging') location.hash = `#${A.route}`;
    else if (location.hash === `#envases--${r.uuid}`) await route();   // se queda en su ficha, donde se registra la reposición
    else location.hash = `#envases--${r.uuid}`;
  },
  reopenLot: async (el) => {
    const store = el.dataset.store === 'packaging' ? 'packaging' : 'material';
    const A = archiveStore(store);
    const r = await getOne(store, el.dataset.id);
    const reason = archiveReason(r);
    if (!r || !(r.closure || reason === 'rechazada')) return;
    const what = `${r.name}${r.lot ? ` (lote ${r.lot})` : ''}`;
    if (reason === 'rechazada') {
      const ok = await ask({ title: 'Anular el registro del destino', message: `Se anula el registro de la devolución o eliminación de ${what}. Vuelve a la lista como rechazado, pendiente de registrar su destino.`, confirmLabel: 'Anular' });
      if (!ok) return;
      r.disposal = null;
      await save(store, r, `destino_anulado_${A.audit}`, `${r.name}${r.lot ? ` / ${r.lot}` : ''}`);
      toast('Registro del destino anulado. Vuelve a estar en la lista.');
      await route();
      return;
    }
    const c = r.closure;
    const finished = c.reason === 'terminada';
    const defective = c.reason === 'defectuosa';
    const stockLine = c.left > 0 ? ` El stock vuelve a ${fmtNum(c.left)} ${unitOf(store, r)}.` : '';
    const ok = await ask({
      title: finished ? 'Devolver a la lista' : defective ? 'Anular la retirada por defecto' : 'Anular la retirada por caducado',
      message: finished
        ? `${what} vuelve a la lista de ${A.list}.${stockLine || ' Su stock sigue en 0: regularízalo si queda algo.'}${lotExpired(r) ? '\n\nComo está caducado, seguirá en el archivo como caducado.' : ''}`
        : `Se anula la retirada de ${what}.${stockLine} ${lotExpired(r) ? 'Seguirá en el archivo como caducado pendiente de eliminar.' : 'Vuelve a la lista.'}`,
      confirmLabel: finished ? 'Devolver a la lista' : 'Anular',
    });
    if (!ok) return;
    if (!(r.quantity > 0) && c.left > 0) r.quantity = c.left;
    r.closure = null;
    await save(store, r, finished ? `lote_reabierto_${A.audit}` : defective ? `retirada_defecto_anulada_${A.audit}` : `eliminacion_anulada_${A.audit}`, `${r.name}${r.lot ? ` / ${r.lot}` : ''}`);
    toast(!lotExpired(r) ? 'Vuelve a estar en la lista.' : 'Retirada anulada.');
    await route();
  },
});
Object.assign(FORMS, {
  async recordDisposal(form) {
    const store = form.dataset.store === 'packaging' ? 'packaging' : 'material';
    const m = await getOne(store, form.dataset.id);
    if (!m || m.status !== 'rechazado') throw new InputError('Solo se registra el destino de un lote rechazado.');
    const d = formData(form);
    if (!DISPOSALS[d.method]) throw new InputError('Indica si se ha devuelto al proveedor o se ha eliminado.');
    if (!isDay(d.date)) throw new InputError('Indica la fecha.');
    m.disposal = { method: d.method, date: d.date, detail: str(d.detail).slice(0, 200), by: readSigner(form, 'by', m.disposal && m.disposal.by) };
    await save(store, m, store === 'material' ? 'destino_rechazo_materia_prima' : 'destino_rechazo_acondicionamiento', `${m.name}${m.lot ? ` / ${m.lot}` : ''}: ${lc(DISPOSALS[d.method])} el ${fmtDay(d.date)}`);
    toast(`Destino registrado: ${m.name}${m.lot ? ` (lote ${m.lot})` : ''} pasa al archivo.`);
    location.hash = `#${archiveStore(store).route}`;
  },
  async withdrawLot(form) {
    const store = form.dataset.store === 'packaging' ? 'packaging' : 'material';
    const A = archiveStore(store);
    const r = await getOne(store, form.dataset.id);
    if (!r || r.deleted_at) throw new InputError('Este lote ya no existe.');
    const d = formData(form);
    const reasons = store === 'packaging' ? ['agotado', 'defecto', 'caducado'] : ['agotado', 'caducado'];
    if (!reasons.includes(d.why)) throw new InputError(store === 'packaging' ? 'Indica por qué se retira: por agotado, por defecto o por caducado.' : 'Indica por qué se retira: por agotado o por caducado.');
    if (!isDay(d.date)) throw new InputError('Indica la fecha.');
    if (d.date > todayIso()) throw new InputError('La fecha no puede ser posterior a hoy.');
    const by = readSigner(form, 'by');
    const left = isNum(r.quantity) && r.quantity > 0 ? r.quantity : 0;
    const name = `${r.name}${r.lot ? ` / ${r.lot}` : ''}${r.internal_no ? ` (${r.internal_no})` : ''}`;
    if (d.why === 'agotado') {
      if (!canFinish(r) || lotExpired(r)) throw new InputError(lotExpired(r) ? 'Está caducado: retíralo por caducado.' : 'Solo se retira por agotado un lote aceptado o bloqueado.');
      if (left && !(await ask({ title: `Retirar por agotad${A.g}`, message: `En la app quedan ${fmtNum(left)} ${unitOf(store, r)}: el stock pasa a 0.`, confirmLabel: 'Retirar' }))) return;
      r.closure = { reason: 'terminada', date: d.date, by, left };
      r.quantity = 0;
      await save(store, r, `lote_terminado_${A.audit}`, `${name}${left ? `: quedaban ${fmtNum(left)} ${unitOf(store, r)}` : ''}${by !== state.profile.name ? ` (firma ${by})` : ''}`);
      toast(`Retirad${A.g} por agotad${A.g}: está en el archivo.`);
    } else if (d.why === 'defecto') {
      if (!canFinish(r) || lotExpired(r)) throw new InputError(lotExpired(r) ? 'Está caducado: retíralo por caducado.' : 'Solo se retira por defecto un lote aceptado. Si está en cuarentena, recházalo.');
      const defect = str(d.defect).slice(0, 200);
      if (!defect) throw new InputError('Indica qué defecto tiene.');
      if (!DISPOSALS[d.method]) throw new InputError('Indica si se ha devuelto al proveedor o se ha eliminado.');
      r.closure = { reason: 'defectuosa', defect, method: d.method, date: d.date, detail: str(d.detail).slice(0, 200), by, left };
      r.quantity = 0;
      await save(store, r, `retirada_defecto_${A.audit}`, `${name}: ${defect}. ${left ? `${fmtNum(left)} ${unitOf(store, r)}, ` : ''}${lc(DISPOSALS[d.method])} el ${fmtDay(d.date)}${by !== state.profile.name ? ` (firma ${by})` : ''}`);
      toast(`Retirad${A.g} por defecto: está en el archivo.`);
    } else {
      if (!canExpire(r)) throw new InputError('Este lote no se puede retirar por caducado.');
      if (!DISPOSALS[d.method]) throw new InputError('Indica si se ha devuelto al proveedor o se ha eliminado.');
      r.closure = { reason: 'caducada', method: d.method, date: d.date, detail: str(d.detail).slice(0, 200), by, left };
      r.quantity = 0;
      await save(store, r, `eliminacion_caducada_${A.audit}`, `${name}: ${left ? `${fmtNum(left)} ${unitOf(store, r)}, ` : ''}${lc(DISPOSALS[d.method])} el ${fmtDay(d.date)}${lotExpired(r) ? '' : ' (antes de caducar)'}${by !== state.profile.name ? ` (firma ${by})` : ''}`);
      toast(`Retirad${A.g} por caducad${A.g}: está en el archivo.`);
    }
    location.hash = store === 'packaging' && d.restock === 'on' ? `#envases--nuevo--${r.uuid}` : `#${A.route}`;
  },
  async packElimination(form) {
    const p = await getOne('packaging', form.dataset.id);
    if (!p) throw new InputError('Este material ya no existe.');
    const d = formData(form);
    const qty = intOrNull(d.qty, 'Unidades eliminadas');
    if (!qty || qty <= 0) throw new InputError('Indica cuántas unidades se eliminan.');
    if (qty > p.quantity) throw new InputError(`Solo quedan ${fmtNum(p.quantity)} unidades en stock.`);
    if (!PACK_ELIMINATION[d.reason]) throw new InputError('Indica el motivo.');
    if (!isDay(d.date)) throw new InputError('Indica la fecha.');
    p.eliminations = [...(Array.isArray(p.eliminations) ? p.eliminations : []), { date: d.date, qty, reason: d.reason, by: readSigner(form, 'by') }];
    p.quantity -= qty;
    await save('packaging', p, 'eliminacion_acondicionamiento', `${p.name}${p.lot ? ` / ${p.lot}` : ''}: ${qty} uds. por ${PACK_ELIMINATION[d.reason]} (quedan ${p.quantity})`);
    toast('Eliminación registrada.');
    await route();
  },
});
Object.assign(ACTION_LABELS, {
  revision_anual_materia_prima: 'Revisión anual de materia prima',
  destino_rechazo_materia_prima: 'Destino de materia prima rechazada',
  registro_mp_generado: 'Registro de materias primas generado',
  registro_ac_generado: 'Registro de material de acondicionamiento generado',
  revision_anual_acondicionamiento: 'Revisión anual de acondicionamiento',
  destino_rechazo_acondicionamiento: 'Destino de acondicionamiento rechazado',
  eliminacion_acondicionamiento: 'Eliminación de acondicionamiento caducado u obsoleto',
  lote_terminado_materia_prima: 'Lote de materia prima retirado por agotado',
  lote_reabierto_materia_prima: 'Lote de materia prima devuelto a la lista',
  eliminacion_caducada_materia_prima: 'Materia prima retirada por caducado',
  eliminacion_anulada_materia_prima: 'Retirada por caducado anulada (materia prima)',
  destino_anulado_materia_prima: 'Destino de materia prima rechazada anulado',
  lote_terminado_acondicionamiento: 'Material de acondicionamiento retirado por agotado',
  lote_reabierto_acondicionamiento: 'Material de acondicionamiento devuelto a la lista',
  eliminacion_caducada_acondicionamiento: 'Acondicionamiento retirado por caducado',
  eliminacion_anulada_acondicionamiento: 'Retirada por caducado anulada (acondicionamiento)',
  destino_anulado_acondicionamiento: 'Destino de acondicionamiento rechazado anulado',
  retirada_defecto_acondicionamiento: 'Acondicionamiento retirado por defecto',
  retirada_defecto_anulada_acondicionamiento: 'Retirada por defecto anulada (acondicionamiento)',
  reposicion_acondicionamiento: 'Reposición de acondicionamiento con un lote nuevo',
});

// ------------------------------------------------------------------ Material de acondicionamiento
async function viewPackagings() {
  const all = (await getLive('packaging')).sort(byText('name'));
  const items = all.filter((p) => !lotArchived(p));
  const { pendingMsg, archiveLink, archived } = archiveLinks(all, 'packaging');
  const qty = (p) => (p.quantity > 0 ? `<span class="${stockClass(p)}">${fmtNum(p.quantity)} uds.</span>` : '<span class="warn">Sin existencias</span>');
  const list = items.length
    ? `<ul class="list" data-list>${items.map((p) => `<li data-text="${esc(lc([p.name, p.lot, p.internal_no, p.supplier, p.capacity].join(' ')))}"><a class="row" href="#envases--${esc(p.uuid)}"><div class="row-main"><strong>${esc(p.name)}${p.internal_no ? ` <span class="code">${esc(p.internal_no)}</span>` : ''}</strong><span class="sub"><span>${esc(PACK_KINDS[p.kind] || 'Primario')}</span>${p.lot ? `<span>Lote ${esc(p.lot)}</span>` : ''}${qty(p)}${isDay(p.expiry) ? `<span>Cad. ${fmtDay(p.expiry)}</span>` : ''}</span></div>${pill('packaging', p.status)}</a></li>`).join('')}</ul><p class="none" data-none hidden>Nada coincide con la búsqueda.${archived ? ' Si ya se ha terminado, ha caducado o se ha devuelto, búscalo en el archivo.' : ''}</p>`
    : all.length
      ? empty('No hay material en uso.', 'El agotado, el caducado y el rechazado están en el archivo.')
      : empty('Aún no hay material de acondicionamiento.', 'Registra tarros, frascos, cápsulas, cajas o prospectos con «Nuevo envase».');
  const registerLink = all.length ? '<p class="more"><a href="#registroac">Registro de material de acondicionamiento en PDF (anexo II)</a> · <a href="#etiquetaestado">Etiquetas de estado</a></p>' : '';
  return `${segmented(STORE_TABS, '#envases')}${pendingMsg}${items.length ? searchBox('Buscar envase, lote o nº interno') : ''}${list}${archiveLink}${registerLink}${fab('#envases--nuevo', 'Nuevo envase')}`;
}

/** «Tarro topacio 50 g, lote L123 (AC-0004)». */
const packLotName = (p) => `${p.name}${p.capacity ? ` ${p.capacity}` : ''}${p.lot ? `, lote ${p.lot}` : ''}${p.internal_no ? ` (${p.internal_no})` : ''}`;
/** Por qué salió de la lista, en minúscula, para la reposición. */
const PACK_WITHDRAWN = { terminada: 'retirado por agotado', defectuosa: 'retirado por defecto', caducada: 'retirado por caducado', rechazada: 'rechazado' };
/**
 * Reposición (v0.3.46): al retirar un lote de acondicionamiento, lo que llega en su lugar se registra como un lote
 * nuevo (con su nº de registro interno, su inspección y sus unidades, que pueden ser distintas), enlazado al retirado.
 */
async function restockSection(p, packs) {
  if (!lotArchived(p)) return '';
  const next = packs.filter((x) => x.replaces === p.uuid).sort((a, b) => String(a.received_date || '').localeCompare(String(b.received_date || '')));
  const rows = next.map((x) => `<li><a class="row" href="#envases--${esc(x.uuid)}"><div class="row-main"><strong>Lote ${esc(x.lot || 'sin nº')}${x.internal_no ? ` <span class="code">${esc(x.internal_no)}</span>` : ''}</strong><span class="sub"><span>Recibido el ${fmtDay(x.received_date)}</span><span>${fmtNum(x.quantity_received ?? x.quantity)} uds.</span></span></div>${lotArchived(x) ? archivePill(x, 'packaging') : pill('packaging', x.status)}</a></li>`).join('');
  return `<section><h2>Reposición</h2>
    ${next.length ? `<ul class="list">${rows}</ul>` : '<p class="hint">Aún no se ha registrado el lote que lo sustituye.</p>'}
    ${next.length ? '' : `<p><a class="btn block" href="#envases--nuevo--${esc(p.uuid)}">${ICON.plus}Registrar la reposición</a></p>`}
  </section>`;
}

async function viewPackaging(id) {
  const p = await getOne('packaging', id);
  if (!p) return empty('Este material no existe.', '');
  if (p.deleted_at) {
    // en la papelera: solo sus datos principales y el botón para restaurarla
    return `${deletedBanner('packaging', p)}
      <div class="panel"><h2 class="big">${esc(p.name)}${p.capacity ? ` ${esc(p.capacity)}` : ''}</h2>
        ${facts([['Nº registro interno', esc(p.internal_no || '—')], ['Lote', esc(p.lot || '—')], ['Proveedor', esc(p.supplier || '—')], ['Recepción', p.received_date ? fmtDay(p.received_date) : '—']])}
      </div>`;
  }
  const packs = await getLive('packaging');
  const prior = p.replaces ? packs.find((x) => x.uuid === p.replaces) : null;
  const used = (await getLive('production')).filter((x) => (x.packaging_used || []).some((u) => u.packaging_uuid === p.uuid));
  const retFact = await retentionFact('packaging', p);
  const reason = archiveReason(p);
  if (reason) state.parent = '#envases--archivo';
  return `<div class="panel">
    <div class="head-row"><h2 class="big">${esc(p.name)}</h2>${reason ? archivePill(p, 'packaging') : pill('packaging', p.status)}</div>
    ${archiveBanner(p, 'packaging')}
    ${facts([
      ['Nº registro interno', p.internal_no ? `<strong>${esc(p.internal_no)}</strong>` : '<span class="warn">Sin asignar</span>'],
      ['Acondicionamiento', esc(PACK_KINDS[p.kind] || 'Primario')],
      ['Capacidad', val(p.capacity)],
      ['Proveedor', val(p.supplier)],
      ['Lote', val(p.lot)],
      ['Recepción', `${fmtDay(p.received_date)}${p.containers ? ` · ${esc(p.containers)} ${p.containers === 1 ? 'caja o paquete' : 'cajas o paquetes'}` : ''}${isNum(p.quantity_received) ? ` · ${fmtNum(p.quantity_received)} unidades` : ''}`],
      prior ? ['Reposición de', `<a href="#envases--${esc(prior.uuid)}">${prior.lot ? `Lote ${esc(prior.lot)}` : 'Lote sin nº'}${prior.internal_no ? ` (${esc(prior.internal_no)})` : ''}</a>${PACK_WITHDRAWN[archiveReason(prior)] ? `, ${PACK_WITHDRAWN[archiveReason(prior)]}` : ''}`] : null,
      ['Stock actual', `<span class="${reason ? '' : stockClass(p)}">${fmtNum(p.quantity)} unidades</span>${isNum(p.min_stock) ? ` (mínimo ${fmtNum(p.min_stock)})` : ''}`],
      ['Caducidad', `${fmtDay(p.expiry)}${lotExpired(p) ? ' <span class="bad">caducado</span>' : ''}`],
      ['Conservación', val(p.storage)],
      ['Inspección', inspectionDone(p.inspection) ? `Correcta${p.inspection.by ? `, por ${esc(p.inspection.by)}` : ''}${isDay(p.inspection.date) ? ` el ${fmtDay(p.inspection.date)}` : ''}` : '<span class="warn">Sin completar</span>'],
      ['Decisión', p.decision_date ? `${esc(STATUS.packaging[p.status])} el ${fmtDay(p.decision_date)} por ${esc(p.decision_by)}` : '<span class="warn">Pendiente</span>'],
      retFact,
    ])}
    ${p.observations ? `<p class="pre spaced">${esc(p.observations)}</p>` : ''}
    <div class="actions spaced"><a class="btn secondary small" href="#envases--${esc(p.uuid)}--editar">Editar ficha</a>${deleteButton('packaging', p)}</div>
  </div>
  ${reason ? `<section><h2>Registro</h2>
    <p><a class="btn block secondary" href="#fichaenv--${esc(p.uuid)}">${ICON.doc}Registro en PDF (${esc((await loadSettings()).fn.pack_code)})</a></p></section>`
    : `<section><h2>Decisión de aceptación o rechazo</h2>${statusButtons('packaging', p)}
    ${p.status === 'rechazado' ? disposalForm(p, 'packaging') : ''}
    ${p.status === 'aceptado' ? reviewBlock(p, 'packaging') + eliminationForm(p) : ''}
    ${statusLabelButton('packaging', p)}
    <p><a class="btn block secondary" href="#fichaenv--${esc(p.uuid)}">${ICON.doc}Registro en PDF (${esc((await loadSettings()).fn.pack_code)})</a></p></section>
  <section><h2>Stock</h2>${stockAdjustForm('packaging', p)}<p class="hint">El stock baja solo cuando una elaboración que usa este envase se marca como elaborada.</p></section>`}
  ${withdrawSection(p, 'packaging')}
  ${await restockSection(p, packs)}
  ${await docsSection('packaging', p.uuid, ['especificaciones', 'otro'])}
  ${used.length ? `<section><h2>Usado en</h2><ul class="list">${used.map((x) => `<li><a class="row" href="#elaboraciones--${esc(x.uuid)}"><div class="row-main"><strong>${esc(x.lot || x.record_code)}</strong><span class="sub"><span>${esc(x.formula_name)}</span></span></div>${pill('production', x.status)}</a></li>`).join('')}</ul></section>` : ''}`;
}

async function viewPackagingForm(id, fromId) {
  const p = id ? await getOne('packaging', id) : null;
  if (id && !p) return empty('Este material no existe.', '');
  if (p && p.deleted_at) return `${deletedBanner('packaging', p)}<p class="hint">Restáurala para poder editarla.</p>`;
  // Reposición: copia la identificación del lote retirado; lote, recepción, unidades e inspección son del nuevo.
  const from = !p && fromId ? await getOne('packaging', fromId) : null;
  if (from && !from.deleted_at) state.parent = `#envases--${from.uuid}`;
  const restock = from && !from.deleted_at ? from : null;
  const v = p || (restock
    ? { kind: restock.kind || 'primario', name: restock.name, capacity: restock.capacity, supplier: restock.supplier, storage: restock.storage, min_stock: restock.min_stock, quantity: restock.quantity_received ?? '', containers: restock.containers ?? '', received_date: todayIso(), status: 'aceptado' }
    : { kind: 'primario', received_date: todayIso(), status: 'aceptado' });
  const why = restock && PACK_WITHDRAWN[archiveReason(restock)];
  return `<form class="form" data-form="packaging" ${p ? `data-id="${esc(p.uuid)}"` : ''} novalidate>
    ${formMsg()}
    ${restock ? `<input type="hidden" name="replaces" value="${esc(restock.uuid)}">
    <div class="msg plain"><p><strong>Reposición</strong> de ${esc(packLotName(restock))}${why ? `, ${why}` : ''}. Se registra como un lote nuevo, con su propio nº de registro interno. Revisa las unidades: pueden ser distintas de las del lote anterior.</p></div>` : ''}
    ${field('Identificación (tipo de envase)', text('name', `value="${esc(v.name || '')}" required maxlength="160" placeholder="Tarro de vidrio topacio, frasco PET, cápsulas nº 1..."`))}
    <div class="grid2">
      ${field('Acondicionamiento', `<select name="kind">${options(Object.keys(PACK_KINDS), v.kind || 'primario', PACK_KINDS)}</select>`)}
      ${field('Capacidad', text('capacity', `value="${esc(v.capacity || '')}" maxlength="40" placeholder="50 g, 100 ml..."`))}
    </div>
    <div class="grid2">
      ${field('Nº registro interno', text('internal_no', `value="${esc(v.internal_no || '')}" maxlength="40"`), p ? '' : 'Si se deja vacío, se asigna el siguiente (AC-0001…).')}
      ${field('Proveedor', text('supplier', `value="${esc(v.supplier || '')}" maxlength="160"`))}
    </div>
    <div class="grid2">
      ${field(restock ? 'Lote nuevo' : 'Lote', text('lot', `value="${esc(v.lot || '')}" maxlength="100"`), restock && restock.lot ? `El retirado era el ${esc(restock.lot)}.` : 'Obligatorio en el primario.')}
      ${field('Fecha de recepción', dateInput('received_date', v.received_date))}
    </div>
    <div class="grid2">
      ${field(p ? 'Stock actual (unidades)' : 'Unidades recibidas', `<input type="text" inputmode="numeric" name="quantity" value="${esc(v.quantity ?? '')}" required maxlength="7">`, restock && isNum(restock.quantity_received) ? `Del lote anterior llegaron ${fmtNum(restock.quantity_received)}: cámbialo si ahora son otras.` : '')}
      ${field('Nº de cajas o paquetes', `<input type="text" inputmode="numeric" name="containers" value="${esc(v.containers ?? '')}" maxlength="5">`)}
    </div>
    <div class="grid2">
      ${field('Stock mínimo', `<input type="text" inputmode="numeric" name="min_stock" value="${esc(v.min_stock ?? '')}" maxlength="7">`, 'Aviso de reposición.')}
      ${field('Caducidad', dateInput('expiry', v.expiry), 'Si procede.')}
    </div>
    ${field('Condiciones de conservación', text('storage', `value="${esc(v.storage || '')}" maxlength="200"`), 'Si procede.')}
    <fieldset class="group"><legend>Inspección en la recepción</legend>
      ${Object.entries(PACK_CHECKS).map(([k, label]) => checkbox(`insp_${k}`, esc(label), Boolean(v.inspection && v.inspection[k]))).join('')}
      <div class="grid2">
        ${signerField('insp_by', 'Realizada por', v.inspection ? v.inspection.by : undefined, { other: true })}
        ${field('Fecha', dateInput('insp_date', (v.inspection && v.inspection.date) || v.received_date || todayIso()))}
      </div>
      <p class="hint">Si algo no es correcto, no lo aceptes: devuélvelo al proveedor.</p>
    </fieldset>
    ${field('Observaciones', `<textarea name="observations" maxlength="2000">${esc(v.observations || '')}</textarea>`, 'Revisión anual, eliminación de material caducado u obsoleto...')}
    ${p ? '' : field('Estado', `<select name="status">${options(Object.keys(STATUS.packaging), 'aceptado', STATUS.packaging)}</select>`)}
    <button class="btn block" type="submit">${p ? 'Guardar cambios' : restock ? 'Registrar la reposición' : 'Registrar envase'}</button>
  </form>`;
}

Object.assign(FORMS, {
  async packaging(form) {
    const d = formData(form);
    const prev = form.dataset.id ? await getOne('packaging', form.dataset.id) : null;
    if (prev && prev.deleted_at) throw new InputError('Esta ficha está en la papelera: restáurala para poder editarla.');
    const name = str(d.name);
    if (!name) throw new InputError('Indica la identificación del envase.');
    const quantity = intOrNull(d.quantity, prev ? 'Stock actual' : 'Unidades recibidas');
    if (quantity === null) throw new InputError('Indica las unidades.');
    const kind = PACK_KINDS[d.kind] ? d.kind : 'primario';
    if (kind === 'primario' && !str(d.lot)) throw new InputError('El acondicionamiento primario necesita el nº de lote.');
    let internal = str(d.internal_no);
    // PN/L/PG/006/00, 4.1 y 4.2: tras la inspección se registra con su nº de registro interno.
    if (!prev && !internal) internal = nextInternalNo(await getLive('packaging'), 'AC-0001');
    await uniqueInternal('packaging', internal, prev && prev.uuid);
    const status = prev ? prev.status : (STATUS.packaging[d.status] ? d.status : 'aceptado');
    // Reposición: el lote nuevo no puede repetir el del retirado.
    const replaced = !prev && d.replaces ? await getOne('packaging', d.replaces) : null;
    if (replaced && replaced.lot && str(d.lot) && lc(str(d.lot)) === lc(replaced.lot)) throw new InputError(`Es el mismo lote que el retirado (${replaced.lot}). Indica el lote nuevo.`);
    const rec = {
      ...(prev || { uuid: newId(), status, quantity_received: quantity, ...(status === 'aceptado' ? { decision_date: todayIso(), decision_by: state.profile.name } : {}) }),
      name: name.slice(0, 160), kind, capacity: str(d.capacity).slice(0, 40), internal_no: internal.slice(0, 40),
      supplier: str(d.supplier).slice(0, 160), lot: str(d.lot).slice(0, 100), received_date: isDay(d.received_date) ? d.received_date : null,
      quantity, containers: intOrNull(d.containers, 'Nº de cajas'), min_stock: intOrNull(d.min_stock, 'Stock mínimo'),
      expiry: isDay(d.expiry) ? d.expiry : null, storage: str(d.storage).slice(0, 200), observations: str(d.observations).slice(0, 2000),
      inspection: {
        ...Object.fromEntries(Object.keys(PACK_CHECKS).map((k) => [k, d[`insp_${k}`] === 'on'])),
        by: readSigner(form, 'insp_by', prev && prev.inspection && prev.inspection.by, { other: true, required: false }), date: isDay(d.insp_date) ? d.insp_date : null,
      },
    };
    if (!prev && rec.status === 'aceptado') rec.decision_by = isSigner(rec.inspection.by) ? rec.inspection.by : state.profile.name;
    if (replaced && !replaced.deleted_at) Object.assign(rec, { replaces: replaced.uuid, replaces_ref: { lot: replaced.lot || '', internal_no: replaced.internal_no || '' } });
    if (!prev && rec.status === 'aceptado' && !inspectionDone(rec.inspection)) {
      throw new InputError('Para registrarlo como aceptado, marca las tres comprobaciones de la inspección en la recepción, o regístralo en cuarentena.');
    }
    const restock = !prev && rec.replaces;
    await save('packaging', rec, prev ? 'edicion_acondicionamiento' : restock ? 'reposicion_acondicionamiento' : 'alta_acondicionamiento',
      `${rec.name}${rec.lot ? ` / ${rec.lot}` : ''}${restock ? `: ${fmtNum(rec.quantity)} uds., repone el ${replaced.lot ? `lote ${replaced.lot}` : 'lote'}${replaced.internal_no ? ` (${replaced.internal_no})` : ''}` : ''}`);
    toast(prev ? 'Ficha guardada.' : restock ? `Reposición registrada: lote nuevo con el nº ${rec.internal_no}.` : `Envase registrado con el nº ${rec.internal_no}.`);
    location.hash = `#envases--${rec.uuid}`;
  },
});

DELETE_CHECKS.packaging = async (p) => {
  const used = (await getLive('production')).filter((x) => (x.packaging_used || []).some((u) => u.packaging_uuid === p.uuid));
  if (used.length) return { block: `${p.name}${p.lot ? ` (lote ${p.lot})` : ''} se ha usado en ${used.length === 1 ? 'la elaboración' : 'las elaboraciones'} ${used.slice(0, 3).map((x) => x.lot || x.record_code).join(', ')}${used.length > 3 ? '…' : ''}: su registro debe conservarse. Si ya no queda, retíralo por agotado.` };
  const docs = await docsOf(p.uuid);
  return { message: `${DELETE_GONE}${docs.length ? ` Sus documentos (${docs.length}) se quedan con ella en la papelera.` : ''}${p.internal_no ? ` Su nº ${p.internal_no} queda libre.` : ''}` };
};
RESTORE_CHECKS.packaging = async (p) => {
  if (!p.internal_no) return null;
  const clash = (await getLive('packaging')).find((x) => x.uuid !== p.uuid && x.internal_no && lc(x.internal_no) === lc(p.internal_no));
  return clash ? `El nº ${p.internal_no} ya es de otra ficha: ${clash.name}${clash.lot ? ` (lote ${clash.lot})` : ''}. Cambia el nº de esa ficha antes de restaurar esta.` : null;
};
STATUS_CHECKS.packaging = async (p, status) => {
  if (status === 'rechazado') return { title: 'Rechazar material', message: `Se registrará el rechazo de ${p.name} con fecha de hoy. Debe devolverse al proveedor.`, confirmLabel: 'Rechazar', danger: true };
  if (status !== 'aceptado') return null;
  const missing = [];
  if (!p.internal_no) missing.push('el nº de registro interno');
  if (!inspectionDone(p.inspection)) missing.push('la inspección en la recepción (en «Editar ficha»)');
  return missing.length ? { title: 'Aceptar material', message: `Falta ${missing.join(' y ')}. ¿Aceptarlo igualmente?`, confirmLabel: 'Aceptar igualmente' } : null;
};
