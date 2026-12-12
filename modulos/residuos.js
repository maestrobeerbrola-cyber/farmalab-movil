'use strict';
/*
 * Residuos (pestaña Controles). La farmacia tiene contratada la recogida y el tratamiento de sus residuos:
 * la empresa suele venir cada 6 meses y se lleva cada contenedor si está lleno. Store `waste_visit`: cada visita
 * con su fecha, qué contenedores se han llevado (containers: [{name, taken}], v0.3.43; taken = alguno, para las
 * visitas anteriores y los equipos sin actualizar), la empresa, el nº del documento y el documento que entregan
 * (PDF o foto, en los documentos con owner_type `waste_visit`). Se eliminan a la papelera.
 * Los contenedores de la farmacia están en los ajustes (settings.waste.containers: Laboratorio y Sala de análisis).
 */
const WASTE_MONTHS = 6;   // cada cuánto suelen venir: solo para orientar sobre la próxima visita
const WASTE_MAX_CONTAINERS = 6;

const addMonths = (ymd, n) => {
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(y, m - 1 + n, d);
  if (t.getDate() !== d) t.setDate(0);   // 31 de agosto + 6 meses → 28 de febrero
  return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}`;
};
// la más reciente primero; a igual fecha, la registrada después
const byVisit = (a, b) => String(b.date).localeCompare(String(a.date)) || String(b.created_at || '').localeCompare(String(a.created_at || ''));
const visitTitle = (v) => `Visita del ${fmtDay(v.date)}`;
/** Contenedores de una visita: los suyos o, en las visitas de antes de la v0.3.43, uno solo. */
const visitContainers = (v) => (Array.isArray(v.containers) && v.containers.length ? v.containers : null);
const takenNames = (v) => (visitContainers(v) || []).filter((c) => c.taken).map((c) => c.name);
function takenPill(v) {
  const cs = visitContainers(v);
  if (!cs) return v.taken ? '<span class="pill green">Retirado</span>' : '<span class="pill">No retirado</span>';
  const n = cs.filter((c) => c.taken).length;
  if (!n) return `<span class="pill">${cs.length > 1 ? 'No retirados' : 'No retirado'}</span>`;
  if (n === cs.length) return `<span class="pill green">${cs.length > 1 ? 'Retirados' : 'Retirado'}</span>`;
  return `<span class="pill green">Retirado ${n} de ${cs.length}</span>`;
}
/** «Laboratorio: sí · Sala de análisis: no». */
const containersLine = (v) => (visitContainers(v) || []).map((c) => `${c.name}: ${c.taken ? 'sí' : 'no'}`).join(' · ');
const docCount = (id) => tx(FILE_STORE, 'readonly', (t) => t.objectStore(FILE_STORE).index('owner_uuid').count(id));
function describeVisit(v) {
  const cs = visitContainers(v);
  const took = cs ? cs.filter((c) => c.taken).map((c) => c.name) : [];
  const left = cs ? cs.filter((c) => !c.taken).map((c) => c.name) : [];
  const what = cs
    ? [took.length ? `retirados: ${took.join(', ')}` : '', left.length ? `no retirados: ${left.join(', ')}` : ''].filter(Boolean).join('; ')
    : `contenedor ${v.taken ? 'retirado' : 'no retirado'}`;
  return `${fmtDay(v.date)}${v.company ? ` · ${v.company}` : ''}: ${what}${v.doc_no ? ` (documento ${v.doc_no})` : ''}`;
}

ROUTES.residuos = (arg, extra) => {
  if (arg === 'nueva') return viewWasteForm(null);
  if (arg === 'contenedores') return viewWasteContainers();
  if (arg && extra === 'editar') return viewWasteForm(arg);
  if (arg) return viewWasteVisit(arg);
  return viewWaste();
};

// ------------------------------------------------------------------ pantalla principal
async function viewWaste() {
  const visits = (await getLive('waste_visit')).sort(byVisit);
  const counts = await Promise.all(visits.map((v) => docCount(v.uuid)));
  const docsOfVisit = new Map(visits.map((v, i) => [v.uuid, counts[i]]));
  const last = visits[0];
  const row = (v) => {
    const n = docsOfVisit.get(v.uuid);
    return `<li><a class="row" href="#residuos--${esc(v.uuid)}"><div class="row-main"><strong>${fmtDay(v.date)}</strong><span class="sub">${visitContainers(v) ? `<span>${esc(containersLine(v))}</span>` : ''}${v.company ? `<span>${esc(v.company)}</span>` : ''}${v.doc_no ? `<span>Documento ${esc(v.doc_no)}</span>` : ''}<span class="${n ? '' : 'bad'}">${n ? `${n} ${n === 1 ? 'documento' : 'documentos'}` : 'Sin documento'}</span></span></div>${takenPill(v)}</a></li>`;
  };
  const panel = last
    ? `<div class="head-row"><h2 class="big">Retirada de residuos</h2>${takenPill(last)}</div>
      ${facts([
        ['Última visita', fmtDay(last.date)],
        visitContainers(last) ? ['Se llevaron', esc(takenNames(last).join(', ') || 'Ninguno')] : null,
        last.company ? ['Empresa', esc(last.company)] : null,
        ['Próxima visita', `hacia ${esc(monthLabel(addMonths(last.date, WASTE_MONTHS).slice(0, 7)))} <span class="hint">(suelen venir cada ${WASTE_MONTHS} meses)</span>`],
      ])}
      ${docsOfVisit.get(last.uuid) ? '' : `<p class="msg warn">Falta el documento de la empresa de la última visita. <a href="#residuos--${esc(last.uuid)}">Adjúntalo</a>.</p>`}`
    : `<h2 class="big">Retirada de residuos</h2>
      <p class="hint">Registra cada visita de la empresa de recogida y tratamiento de residuos, aunque no se lleven ningún contenedor, con el documento que entregan.</p>`;
  const conts = (await loadSettings()).waste.containers;
  return `${segmented(CONTROL_TABS, '#residuos')}
    <section class="temp-point"><div class="panel">
      ${panel}
      <p><a class="btn block" href="#residuos--nueva">Registrar una visita</a></p>
      <p class="hint">Contenedores: ${esc(joinY(conts))}. <a href="#residuos--contenedores">Cambiar</a></p>
    </div></section>
    ${visits.length ? `<section><h2>Registro</h2>
      ${historyBox({
        title: 'Visitas',
        summary: `${visits.length} ${visits.length === 1 ? 'visita' : 'visitas'} · la última el ${fmtDay(last.date)}`,
        attrs: 'data-history="residuos"',
        body: `<ul class="list">${visits.map(row).join('')}</ul>`,
      })}
    </section>` : ''}`;
}

// ------------------------------------------------------------------ una visita
async function viewWasteVisit(id) {
  const v = await getOne('waste_visit', id);
  if (!v) return empty('Esta visita no existe.', '');
  return `${v.deleted_at ? deletedBanner('waste_visit', v) : ''}
    <div class="panel">
      <div class="head-row"><h2 class="big">${esc(visitTitle(v))}</h2>${takenPill(v)}</div>
      ${facts([
        ...(visitContainers(v) ? visitContainers(v).map((c) => [esc(c.name), c.taken ? 'Se lo han llevado' : 'No se lo han llevado']) : [['Contenedor', v.taken ? 'Se lo han llevado' : 'No se lo han llevado']]),
        ['Empresa', esc(v.company || '—')],
        v.doc_no ? ['Nº del documento', esc(v.doc_no)] : null,
        ['Firma', esc(v.by || '—')],
        v.edited_by ? ['Corregida por', esc(v.edited_by)] : null,
        v.notes ? ['Observaciones', esc(v.notes)] : null,
      ])}
    </div>
    ${v.deleted_at ? '' : `${await docsSection('waste_visit', v.uuid, ['retirada'], 'Documento de la empresa', { none: 'Aún no has adjuntado el documento que entrega la empresa.', note: 'PDF o foto del documento. Si tiene varias hojas, añade una foto de cada una.' })}
    <p><a class="btn block secondary" href="#residuos--${esc(v.uuid)}--editar">Corregir la visita</a></p>
    <section><h2>Eliminar</h2><button class="btn danger-outline block" data-act="deleteRecord" data-store="waste_visit" data-id="${esc(v.uuid)}">Eliminar la visita</button>
      <p class="hint">Pasa a la papelera, desde donde se puede restaurar.</p></section>`}`;
}

// ------------------------------------------------------------------ alta y corrección
async function viewWasteForm(id) {
  const v = id ? await getOne('waste_visit', id) : null;
  if (id && (!v || v.deleted_at)) return empty('Esta visita no existe.', '');
  if (v) state.parent = `#residuos--${v.uuid}`;
  const last = v ? null : (await getLive('waste_visit')).sort(byVisit)[0];
  const company = v ? v.company : (last ? last.company : '');
  // los contenedores de la visita al corregirla; si no, los de la farmacia (las visitas antiguas se vuelven a marcar)
  const conts = (v && visitContainers(v)) || (await loadSettings()).waste.containers.map((name) => ({ name, taken: null }));
  return `<form class="form" data-form="wasteVisit" ${v ? `data-id="${esc(v.uuid)}"` : ''} novalidate>
    ${formMsg()}
    ${field('Fecha de la visita', dateInput('date', v ? v.date : todayIso(), `max="${todayIso()}"`))}
    <fieldset class="group waste-conts"><legend>¿Qué contenedores se han llevado?</legend>
      ${conts.map((c, i) => `<div class="cont-row" data-cont="${i}">
        <input type="hidden" name="cont_name_${i}" value="${esc(c.name)}">
        <span class="cont-name" id="cont-${i}">${esc(c.name)}</span>
        <div class="yesno" role="radiogroup" aria-labelledby="cont-${i}">
          <label class="check"><input type="radio" name="taken_${i}" value="si"${c.taken === true ? ' checked' : ''}><span>Sí</span></label>
          <label class="check"><input type="radio" name="taken_${i}" value="no"${c.taken === false ? ' checked' : ''}><span>No</span></label>
        </div>
      </div>`).join('')}
      <p class="hint">Marca «No» si lo han dejado porque no estaba lleno.${v ? '' : ' <a href="#residuos--contenedores">Cambiar los contenedores</a>'}</p>
    </fieldset>
    ${field('Empresa', text('company', `value="${esc(company || '')}" maxlength="80" autocomplete="organization"`), 'La de recogida y tratamiento de residuos.')}
    ${field('Nº del documento', text('doc_no', `value="${esc(v ? v.doc_no || '' : '')}" maxlength="60" placeholder="Opcional"`), 'El del documento o albarán que entrega la empresa.')}
    ${field('Observaciones', `<textarea name="notes" maxlength="1000" placeholder="Opcional">${esc(v ? v.notes || '' : '')}</textarea>`)}
    ${v ? '' : `<div class="field"><span>Documento de la empresa</span>${filePicker()}<span class="hint">Puedes adjuntarlo también después, desde la visita.</span></div>`}
    ${signerField('by', 'Firma', v ? v.by || '' : undefined)}
    <button class="btn block" type="submit">${v ? 'Guardar la corrección' : 'Guardar la visita'}</button>
  </form>`;
}

Object.assign(FORMS, {
  async wasteVisit(form) {
    const prev = form.dataset.id ? await getOne('waste_visit', form.dataset.id) : null;
    if (form.dataset.id && (!prev || prev.deleted_at)) throw new InputError('Esta visita ya no existe.');
    const d = formData(form);
    if (!isDay(d.date)) throw new InputError('Indica la fecha de la visita.');
    if (d.date > todayIso()) throw new InputError('La fecha no puede ser posterior a hoy.');
    const containers = $$('[data-cont]', form).map((row) => {
      const i = row.dataset.cont;
      const name = str(d[`cont_name_${i}`]).slice(0, 40);
      if (!['si', 'no'].includes(d[`taken_${i}`])) throw new InputError(`Indica si se han llevado el contenedor de ${name}.`);
      return { name, taken: d[`taken_${i}`] === 'si' };
    });
    if (!containers.length) throw new InputError('No hay contenedores. Añádelos en «Cambiar los contenedores».');
    if (!str(d.company)) throw new InputError('Indica la empresa de recogida.');
    const rec = {
      ...(prev || { uuid: newId() }),
      by: readSigner(form, 'by', prev && prev.by),
      date: d.date, containers, taken: containers.some((c) => c.taken), company: str(d.company).slice(0, 80), doc_no: str(d.doc_no).slice(0, 60), notes: str(d.notes).slice(0, 1000),
    };
    if (prev) rec.edited_by = state.profile.name;
    const file = prev ? null : pickedFile(form);
    const entries = [['waste_visit', rec]];
    if (file) entries.push([FILE_STORE, await buildDocRecord(file, 'waste_visit', rec.uuid, [], { kind: 'retirada' })]);
    const detail = prev ? `${describeVisit(rec)}. Antes: ${describeVisit(prev)}` : `${describeVisit(rec)}${file ? ', con su documento' : ''}`;
    await saveMany(entries, prev ? 'edicion_visita_residuos' : 'alta_visita_residuos', detail);
    toast(prev ? 'Visita corregida.' : file ? 'Visita registrada con su documento.' : 'Visita registrada. Adjunta el documento de la empresa cuando lo tengas.');
    location.hash = `#residuos--${rec.uuid}`;
  },
});

// cada contenedor cuenta como una casilla: en rojo hasta marcar Sí o No
NEEDED.wasteVisit = { goal: 'guardar la visita', legend: false, fields: (f) => ['date', ...$$('[data-cont]', f).map((r) => [r, $$('input[type="radio"]', r).some(isFilled)]), 'company'] };

// ------------------------------------------------------------------ contenedores de la farmacia
const joinY = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} y ${list[list.length - 1]}` : list.join(''));
async function viewWasteContainers() {
  state.parent = '#residuos';
  const conts = (await loadSettings()).waste.containers;
  const rows = [...conts, ...Array(Math.max(1, Math.min(2, WASTE_MAX_CONTAINERS - conts.length))).fill('')].slice(0, WASTE_MAX_CONTAINERS);
  return `<form class="form" data-form="wasteContainers" novalidate>
    ${formMsg()}
    <p class="hint">Los contenedores de residuos que tiene la farmacia. En cada visita se marca por separado si se han llevado cada uno. Las visitas ya registradas conservan los suyos.</p>
    ${rows.map((name, i) => field(`Contenedor ${i + 1}`, text('container', `value="${esc(name)}" maxlength="40"${i >= conts.length ? ' placeholder="Opcional"' : ''}`))).join('')}
    <p class="hint">Deja en blanco el que quieras quitar. Hasta ${WASTE_MAX_CONTAINERS}.</p>
    <button class="btn block" type="submit">Guardar los contenedores</button>
  </form>`;
}
FORMS.wasteContainers = async (form) => {
  const names = [];
  for (const n of new FormData(form).getAll('container').map((x) => str(x).slice(0, 40)).filter(Boolean)) {
    if (names.some((m) => lc(m) === lc(n))) throw new InputError(`«${n}» está repetido.`);
    names.push(n);
  }
  if (!names.length) throw new InputError('Indica al menos un contenedor.');
  const s = await loadSettings();
  await saveSettings({ ...s, waste: { ...s.waste, containers: names.slice(0, WASTE_MAX_CONTAINERS) } }, `Contenedores de residuos: ${names.join(', ')}`);
  toast('Contenedores guardados.');
  location.hash = '#residuos';
};

Object.assign(ACTION_LABELS, {
  alta_visita_residuos: 'Visita de residuos registrada',
  edicion_visita_residuos: 'Visita de residuos corregida',
  eliminar_waste_visit: 'Visita de residuos eliminada',
  restaurar_waste_visit: 'Visita de residuos restaurada',
});
