'use strict';
/* FARMA·LAB móvil · Elaborar: guía de elaboración (RD 175/2001), estados, lote, consumo de stock y etiquetas. */

ROUTES.elaboraciones = (arg, extra) => (arg === 'nueva' ? viewProductionNew(extra) : arg === 'dispensadas' ? viewClosed('dispensada') : arg === 'rechazadas' ? viewClosed('rechazada') : arg ? viewProduction(arg) : viewProductions());
ROUTES.etiqueta = (arg) => viewLabel(arg);

const makeLot = (settings, n, ymd) => {
  const [y, m] = (isDay(ymd) ? ymd : todayIso()).split('-');
  return `${y}-${settings.lot.letter || 'J'}-${m}-FM-${n}`;
};
const addDays = (ymd, days) => {
  const [y, m, d] = ymd.split('-').map(Number);
  const t = new Date(y, m - 1, d + days);
  return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}`;
};

/** Datos de la guía de elaboración que faltan para completar la ficha (RD 175/2001, capítulo III). */
function pendingItems(p) {
  const miss = [];
  const ws = p.weighings || [];
  if (!ws.length || ws.some((w) => !isNum(w.actual) || !w.material_lot)) miss.push('pesadas o lotes de materias primas');
  if (p.status === 'en_proceso' || p.status === 'rechazada') return miss;
  if (!p.lot) miss.push('número de lote');
  if (!str(p.form)) miss.push('forma farmacéutica');
  if (!(p.pnt_refs || []).length && !str(p.method_notes)) miss.push('modus operandi (PNT o descripción)');
  if (!str(p.staff_pharmacists ?? p.operator)) miss.push('farmacéutico elaborador');
  if (!(p.equipment || []).length) miss.push('utillaje utilizado');
  if (!((p.qc && p.qc.tests) || []).some((t) => str(t.result))) miss.push('resultados del control de calidad');
  if (!str(p.qc && p.qc.by)) miss.push('personal del control de calidad');
  if (!(p.packaging_used || []).length) miss.push('material de acondicionamiento');
  if (!isDay(p.elaborated_date)) miss.push('fecha de elaboración');
  if (!isDay(p.expiry_date)) miss.push('fecha de caducidad');
  if (!str(p.storage)) miss.push('condiciones de conservación');
  if (p.decision !== 'aceptada') miss.push('decisión de aceptación del farmacéutico');
  if (p.status === 'dispensada') {
    if (!str(p.recetario_no)) miss.push('nº del libro recetario');
    if (!isDay(p.dispensed_date)) miss.push('fecha de dispensación');
    if (!isNum(p.dispensed_qty)) miss.push('cantidad dispensada');
  }
  return miss;
}
const staleDays = (p) => (p.status === 'en_proceso' ? Math.floor((Date.now() - Date.parse(p.status_changed_at || p.created_at)) / 864e5) : 0);

// ------------------------------------------------------------------ lista y alta
const STATUS_ORDER = { en_proceso: 0, elaborada: 1, dispensada: 2, rechazada: 3 };
/*
 * La lista de Elaborar muestra el trabajo abierto: en proceso y elaboradas pendientes de dispensar.
 * Al dispensarse o rechazarse, la elaboración pasa a su apartado (#elaboraciones--dispensadas / --rechazadas),
 * con su guía, su etiqueta (las dispensadas) y su ficha de registro.
 */
const CLOSED = {
  dispensada: {
    route: 'dispensadas', title: 'Dispensadas', when: (p) => p.dispensed_date, whenLabel: 'Dispensada el',
    qty: (p) => (isNum(p.dispensed_qty) && round6(p.dispensed_qty) !== round6(p.target_amount) ? `${fmtNum(p.dispensed_qty)} ${p.unit}` : qtyShort(p)),
    intro: 'Fórmulas ya dispensadas, de la más reciente a la más antigua. No salen en la lista de Elaborar, pero conservan su guía, su etiqueta y su ficha de registro en PDF.',
    none: 'Ninguna fórmula dispensada coincide con la búsqueda.',
    empty: ['Aún no hay fórmulas dispensadas.', 'Al marcar una elaboración como dispensada, sale de la lista de Elaborar y se guarda aquí.'],
  },
  rechazada: {
    route: 'rechazadas', title: 'Rechazadas', when: (p) => p.decision_date || String(p.status_changed_at || '').slice(0, 10), whenLabel: 'Rechazada el',
    qty: (p) => qtyShort(p),
    intro: 'Preparados rechazados, del más reciente al más antiguo. No se pueden dispensar ni salen en la lista de Elaborar, pero conservan su guía y su ficha de registro en PDF con la decisión de rechazo.',
    none: 'Ningún preparado rechazado coincide con la búsqueda.',
    empty: ['No hay preparados rechazados.', 'Al rechazar un preparado, sale de la lista de Elaborar y se guarda aquí.'],
  },
};
const prodWarn = (p) => (['elaborada', 'dispensada'].includes(p.status) && pendingItems(p).length > 0) || staleDays(p) >= STALE_PRODUCTION_DAYS;
const prodText = (p) => lc([p.lot, p.record_code, p.formula_name, p.recetario_no, STATUS.production[p.status], p.dispensed_date && fmtDay(p.dispensed_date), CLOSED[p.status] && isDay(CLOSED[p.status].when(p)) && fmtDay(CLOSED[p.status].when(p))].join(' '));
async function viewProductions() {
  const all = await getAll('production');
  const live = all.filter((p) => !p.deleted_at);
  const items = live.filter((p) => !CLOSED[p.status]).sort((a, b) => (STATUS_ORDER[a.status] - STATUS_ORDER[b.status]) || String(b.created_at).localeCompare(String(a.created_at)));
  const closed = Object.keys(CLOSED).map((st) => [st, live.filter((p) => p.status === st)]);
  const dispPending = live.filter((p) => p.status === 'dispensada' && prodWarn(p)).length;
  const trashed = all.length - live.length;
  const list = items.length
    ? `<ul class="list" data-list>${items.map((p) => `<li data-text="${esc(prodText(p))}"><a class="row" href="#elaboraciones--${esc(p.uuid)}"><div class="row-main"><strong>${esc(p.lot || p.record_code)}</strong><span class="sub"><span>${esc(p.formula_name)}</span><span>${esc(qtyShort(p))}</span><span>${esc(fmtStamp(p.created_at).slice(0, 10))}</span>${prodWarn(p) ? '<span class="warn">Pendiente</span>' : ''}</span></div>${pill('production', p.status)}</a></li>`).join('')}</ul><p class="none" data-none hidden>Ninguna elaboración coincide con la búsqueda.</p>`
    : closed.some(([, l]) => l.length)
      ? empty('No hay elaboraciones abiertas.', 'Las dispensadas y las rechazadas están en sus apartados, debajo.')
      : empty('Aún no hay elaboraciones.', 'Crea una con «Nueva elaboración» a partir de una fórmula aprobada.');
  return `${items.length ? searchBox('Buscar lote, fórmula o nº de recetario') : ''}${list}
    ${dispPending ? `<p class="msg warn disp-pending">${dispPending === 1 ? 'Una fórmula dispensada tiene' : `${dispPending} fórmulas dispensadas tienen`} datos pendientes. <a href="#elaboraciones--dispensadas">Ver dispensadas</a></p>` : ''}
    ${closed.filter(([, l]) => l.length).map(([st, l]) => `<p><a class="btn secondary block" href="#elaboraciones--${CLOSED[st].route}">${ICON.archive}${CLOSED[st].title} (${l.length})</a></p>`).join('')}
    ${trashed ? `<p class="more"><a href="#papelera">Eliminadas (${trashed})</a></p>` : ''}${fab('#elaboraciones--nueva', 'Nueva elaboración')}`;
}

async function viewClosed(status) {
  const C = CLOSED[status];
  state.parent = '#elaboraciones';
  const items = (await getAll('production')).filter((p) => !p.deleted_at && p.status === status)
    .sort((a, b) => (prodWarn(b) - prodWarn(a)) || String(C.when(b) || '').localeCompare(String(C.when(a) || '')) || String(b.created_at).localeCompare(String(a.created_at)));
  const list = items.length
    ? `<ul class="list" data-list>${items.map((p) => `<li data-text="${esc(prodText(p))}"><a class="row" href="#elaboraciones--${esc(p.uuid)}"><div class="row-main"><strong>${esc(p.lot || p.record_code)}</strong><span class="sub"><span>${esc(p.formula_name)}</span><span>${esc(C.qty(p))}</span>${isDay(C.when(p)) ? `<span>${C.whenLabel} ${fmtDay(C.when(p))}</span>` : ''}${p.recetario_no ? `<span>Libro recetario nº ${esc(p.recetario_no)}</span>` : ''}${prodWarn(p) ? '<span class="warn">Pendiente</span>' : ''}</span></div></a></li>`).join('')}</ul><p class="none" data-none hidden>${C.none}</p>`
    : empty(...C.empty);
  return `<h2>${C.title}</h2><p class="hint intro">${C.intro}</p>
    ${items.length ? searchBox('Buscar lote, fórmula, recetario o fecha') : ''}${list}`;
}

async function suggestRecordCode() {
  const day = todayIso().replaceAll('-', '');
  const prods = await getAll('production');
  const prefix = `E-${day}-`;
  let n = prods.filter((p) => String(p.record_code).startsWith(prefix)).length + 1;
  const used = new Set(prods.map((p) => lc(p.record_code)));
  while (used.has(lc(`${prefix}${pad2(n)}`))) n += 1;
  return `${prefix}${pad2(n)}`;
}
const presentationAmount = (text) => { const m = String(text || '').match(/(\d+(?:[.,]\d+)?)/); return m ? Number(m[1].replace(',', '.')) : null; };
const presentationUnit = (text) => (/\d\s*(ml|mililitros?)\b/i.test(String(text || '')) ? 'ml' : /\d\s*(g|gr|gramos?)\b/i.test(String(text || '')) ? 'g' : null);
/*
 * Peso o volumen total: la composición de la fórmula se lee como porcentajes (5 g en 100 = 5 %) y se aplica al total
 * que se elija, en g o en ml (5 % p/v de 60 ml = 3 g). Cada componente conserva la unidad con la que está escrito.
 */
/*
 * Nombre del código nacional elaborado, para la ficha de registro: el oficial si tiene precio tasado
 * («ACEITE SALICÍLICO 1% 100 ML SOLUCIÓN»); si no, la fórmula con la concentración y la presentación del CN
 * («Vaselina salicílica 2 % 50 g»), sin repetir lo que el nombre ya diga.
 */
const squash = (x) => fold(str(x)).replace(/[\s.,]+/g, '');
/** ¿El texto ya dice esa parte? «2 %» está en «Vaselina salicílica 2 %», pero «1 %» no está en «… 11 %». */
function hasPart(text, part) {
  const h = squash(text); const n = squash(part);
  if (!n) return true;
  for (let i = h.indexOf(n); i >= 0; i = h.indexOf(n, i + 1)) {
    const cutBefore = /^[0-9]/.test(n) && /[0-9]/.test(h[i - 1] || '');
    const cutAfter = /[0-9]$/.test(n) && /[0-9]/.test(h[i + n.length] || '');
    if (!cutBefore && !cutAfter) return true;
  }
  return false;
}
async function cnNameFor(cn, formulaName) {
  if (!cn || !str(cn.cn)) return '';
  const hit = await tasadoFor(cn.cn);
  if (hit && str(hit.producto)) return str(hit.producto);
  const base = str(formulaName);
  const extra = [cn.concentration, cn.presentation].map((x) => str(x)).filter((x) => x && !hasPart(base, x));
  return [base, ...extra].filter(Boolean).join(' ');
}
/** Nombre de lo elaborado: el del CN (guardado al elegirlo) o la fórmula con la concentración de sus activos y la cantidad total. */
async function producedName(p) {
  if (p.cn && str(p.cn.cn)) return str(p.cn.name) || cnNameFor(p.cn, p.formula_name);
  const base = str(p.formula_name);
  const conc = base.includes('%') || !['g', 'ml'].includes(p.unit) || !(p.target_amount > 0) ? [] : (p.weighings || [])
    .filter((w) => w.role === 'activo' && PCT_FACTOR[w.unit] > 0 && isNum(w.theoretical))
    .map((w) => `${w.ingredient} ${fmtNum(Math.round((w.theoretical * PCT_FACTOR[w.unit] / p.target_amount) * 100 * 1000) / 1000)} %`);
  const qty = `${fmtNum(eachAmount(p))} ${p.unit}`;   // el nombre es el de cada fórmula, aunque se elaboren varias
  return `${base}${conc.length ? ` (${conc.join(', ')})` : ''} ${hasPart(base, qty) ? '' : qty}`.trim();
}
const UNIT_WORDS = { g: 'g (peso)', ml: 'ml (volumen)', unidades: 'unidades' };
const unitChoices = (formulaUnit) => (['g', 'ml'].includes(formulaUnit) ? ['g', 'ml'] : [formulaUnit || 'g']);
const PCT_FACTOR = { g: 1, mg: 0.001, ml: 1 };
/** Porcentaje de un componente en la fórmula («5 % p/v»), según la unidad del total que se elabora. */
function compPct(c, f, totalUnit) {
  if (!(PCT_FACTOR[c.unit] > 0) || !['g', 'ml'].includes(f.unit) || !['g', 'ml'].includes(totalUnit) || !(f.target_amount > 0) || !isNum(c.amount)) return '';
  const pct = Math.round(((c.amount * PCT_FACTOR[c.unit]) / f.target_amount) * 100 * 1000) / 1000;
  return `${fmtNum(pct)} % ${c.unit === 'ml' ? 'v' : 'p'}/${totalUnit === 'ml' ? 'v' : 'p'}`;
}
/*
 * Varias fórmulas iguales (si piden más de una): se elaboran juntas, en el mismo lote. target_amount es el total
 * que se pesa, unit_amount la cantidad de cada fórmula y count cuántas son (sin count, una).
 */
const MAX_COUNT = 50;
const prodCount = (p) => (Number.isInteger(p.count) && p.count > 1 ? p.count : 1);
const eachAmount = (p) => (prodCount(p) > 1 ? (isNum(p.unit_amount) ? p.unit_amount : round6(p.target_amount / prodCount(p))) : p.target_amount);
/** «3 × 30 g» en las listas; con una sola fórmula, «30 g». */
const qtyShort = (p) => (prodCount(p) > 1 ? `${prodCount(p)} × ${fmtNum(eachAmount(p))} ${p.unit}` : `${fmtNum(p.target_amount)} ${p.unit}`);
const splitText = (p) => (prodCount(p) > 1 ? `${prodCount(p)} fórmulas de ${fmtNum(eachAmount(p))} ${p.unit}` : '');
/** «90 g (3 fórmulas de 30 g)»: una cantidad de la elaboración; el reparto solo si es el total. */
const amountText = (p, amount) => `${fmtNum(amount)} ${p.unit}${prodCount(p) > 1 && round6(amount) === round6(p.target_amount) ? ` (${splitText(p)})` : ''}`;
/** Farmacéuticos de la elaboración guardados como texto («Ana García López (nº col. 1), Luis Pérez»). */
function staffNames(textValue) {
  let rest = str(textValue);
  if (!rest) return [];
  const found = signers().filter((sg) => rest.includes(sg));
  found.forEach((sg) => { rest = rest.split(sg).join(','); });   // lo que no es de ningún farmacéutico de la lista queda aparte
  return [...found, ...rest.split(/[,;]/).map((x) => x.trim()).filter(Boolean)];
}
/** Personal elaborador: una casilla por farmacéutico dado de alta (y las firmas anteriores que ya no lo están). */
function staffBoxes(p) {
  const saved = staffNames(p.staff_pharmacists ?? p.operator);
  const names = [...new Set([...signers(), ...saved])];
  return `<fieldset class="group staff-group" data-staff><legend>Farmacéutico/s</legend><div class="checks">
    ${names.map((n) => checkbox('staff_pharmacist', esc(n), saved.includes(n), `value="${esc(n)}"`)).join('')}
  </div></fieldset>`;
}
/** Precio de cada fórmula y el de todas: « cada una · 3 fórmulas: 36,90 €». */
const eachPrice = (p, price) => (prodCount(p) > 1 && isNum(price) ? ` cada una · ${prodCount(p)} fórmulas: <strong>${money(round2(price * prodCount(p)))}</strong>` : '');
/** «60 ml»: cantidad de una elaboración (las de la v0.3.30 con densidad muestran también su equivalencia). */
const prodQty = (p, html = true) => {
  const base = amountText(p, p.target_amount);
  if (!isNum(p.density) || !isNum(p.formula_amount)) return html ? esc(base) : base;
  const eq = `${fmtNum(round2(p.formula_amount))} ${p.formula_unit} con densidad ${fmtNum(p.density)} g/ml`;
  return html ? `${esc(base)} <span class="hint">(${esc(eq)})</span>` : `${base} (${eq})`;
};

async function viewProductionNew(preselect) {
  const formulas = (await getLive('formula')).filter((f) => f.status === 'aprobada').sort(byText('name'));
  state.formulaCache = Object.fromEntries(formulas.map((f) => [f.uuid, f]));
  if (!formulas.length) {
    return `<div class="empty"><strong>No hay fórmulas aprobadas.</strong>Solo se puede elaborar a partir de una fórmula en estado Aprobada.<a class="btn secondary small" href="#formulas">Ir a Fórmulas</a></div>`;
  }
  const code = await suggestRecordCode();
  return `<form class="form" data-form="productionNew" novalidate>
    ${formMsg()}
    ${field('Fórmula aprobada', `<select name="formula_uuid" required>${formulas.map((f) => `<option value="${esc(f.uuid)}"${f.uuid === preselect ? ' selected' : ''}>${esc(f.code ? `${f.code} ` : '')}${esc(f.name)} (v${esc(f.version)})</option>`).join('')}</select>`)}
    <div data-cn-box></div>
    <div class="field">
      <span id="countLabel">Número de fórmulas</span>
      <div class="stepper">
        <button type="button" class="step" data-act="countStep" data-step="-1" aria-label="Una fórmula menos">${ICON.minus}</button>
        <input type="text" inputmode="numeric" name="count" value="1" maxlength="2" autocomplete="off" aria-labelledby="countLabel">
        <button type="button" class="step" data-act="countStep" data-step="1" aria-label="Una fórmula más">${ICON.plus}</button>
      </div>
      <span class="hint">Si te piden más de una igual: se elaboran juntas, en el mismo lote, y las cantidades se multiplican.</span>
    </div>
    <div class="grid2">
      <label class="field"><span data-qty-label>Cantidad a elaborar</span>${decimal('target_amount', 'required')}</label>
      ${field('Unidad', '<select name="unit"></select>')}
    </div>
    <p class="hint" data-unit-hint></p>
    ${field('Código de registro', text('record_code', `value="${esc(code)}" required maxlength="80"`), 'Identifica la elaboración hasta que se le asigne el lote. No puede repetirse.')}
    ${signerField('operator', 'Farmacéutico que elabora', undefined, { hint: 'Puedes añadir más farmacéuticos en la guía, en «Personal elaborador».' })}
    ${field('Observaciones', '<textarea name="notes" maxlength="2000"></textarea>')}
    <section><h2>Cantidades teóricas</h2><div id="preview"></div>
    <p class="hint">Cada componente mantiene su porcentaje en la fórmula aprobada, aplicado al peso o volumen total. No contempla mermas ni sobrellenado: usa la calculadora si lo necesitas.</p></section>
    <button class="btn block" type="submit">Empezar elaboración</button>
  </form>`;
}
function updatePreview(form) {
  const f = state.formulaCache[form.formula_uuid.value];
  const box = $('#preview');
  if (!f || !box) return;
  const sel = form.elements.unit;
  if (sel.dataset.formula !== f.uuid) {
    sel.dataset.formula = f.uuid;
    sel.innerHTML = options(unitChoices(f.unit), f.unit, UNIT_WORDS);
  }
  const unit = sel.value;
  const count = countOf(form);
  const many = count > 1;
  $('[data-qty-label]', form).textContent = many ? 'Cantidad de cada fórmula' : 'Cantidad a elaborar';
  $('[data-unit-hint]', form).textContent = unitChoices(f.unit).length > 1 ? (many ? 'Peso (g) o volumen (ml) de cada fórmula terminada.' : 'Peso total (g) o volumen total (ml) de la fórmula terminada.') : '';
  $$('[data-act="countStep"]', form).forEach((b) => { b.disabled = Number(b.dataset.step) < 0 ? !(count > 1) : count !== null && count >= MAX_COUNT; });
  const cnBox = $('[data-cn-box]', form);
  if (cnBox && cnBox.dataset.formula !== f.uuid) {
    cnBox.dataset.formula = f.uuid;
    const cns = f.national_codes || [];
    cnBox.innerHTML = cns.length ? field('Presentación y código nacional', `<select name="cn"><option value="">Sin código nacional</option>${cns.map((c, i) => `<option value="${i}">${esc([c.presentation, c.concentration].filter(Boolean).join(' · '))} · CN ${esc(c.cn)}</option>`).join('')}</select>`, 'Al elegirla se proponen su cantidad y su unidad.') : '';
  }
  let target = null;
  try { target = parseNum(form.target_amount.value, 'Cantidad'); } catch { target = null; }
  if (count === null) {
    box.innerHTML = `<p class="hint">Escribe un número de fórmulas entre 1 y ${MAX_COUNT}.</p>`;
    return;
  }
  if (!target || target <= 0 || !(f.target_amount > 0)) {
    box.innerHTML = `<p class="hint">Escribe la cantidad ${many ? 'de cada fórmula' : 'total'} para ver la de cada componente.</p>`;
    return;
  }
  const total = round6(target * count);
  const factor = total / f.target_amount;
  box.innerHTML = `${many ? `<p class="total-line">Total a elaborar: <strong>${fmtNum(total)} ${esc(unit)}</strong> (${count} fórmulas de ${fmtNum(target)} ${esc(unit)}). Se pesa todo junto.</p>` : ''}<ul class="list">${(f.components || []).map((c) => {
    const pct = compPct(c, f, unit);
    return `<li><div class="row"><span class="row-main">${esc(c.ingredient)} ${compTags(c)}${pct ? `<span class="sub"><span>${esc(pct)}</span></span>` : ''}</span><b class="num">${fmtNum(round6(c.amount * factor))} ${esc(c.unit)}</b></div></li>`;
  }).join('')}</ul>`;
}
/** Número de fórmulas del formulario: vacío es una; null si no es un entero entre 1 y MAX_COUNT. */
function countOf(form) {
  const t = str(form.count && form.count.value);
  if (!t) return 1;
  if (!/^\d{1,2}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= MAX_COUNT ? n : null;
}
ACTIONS.countStep = (el) => {
  const form = el.closest('form');
  if (!form || !form.count) return;
  const n = Math.min(MAX_COUNT, Math.max(1, (countOf(form) || 1) + Number(el.dataset.step)));
  form.count.value = String(n);
  form.count.dispatchEvent(new Event('input', { bubbles: true }));
};
INPUT_HOOKS.push((t) => { const f = t.closest('form[data-form="productionNew"]'); if (f) updatePreview(f); });
CHANGE_HOOKS.push((t) => {
  const f = t.closest('form[data-form="productionNew"]');
  if (!f) return;
  if (t.name === 'cn' && t.value !== '') {
    const formula = state.formulaCache[f.formula_uuid.value];
    const c = formula && (formula.national_codes || [])[Number(t.value)];
    const amount = c && presentationAmount(c.presentation);
    if (amount) f.target_amount.value = fmtNum(amount);
    const unit = c && presentationUnit(c.presentation);   // «Frasco 60 ml» → ml
    if (unit && [...f.elements.unit.options].some((o) => o.value === unit)) f.elements.unit.value = unit;
  }
  updatePreview(f);
});
AFTER_RENDER.push(() => { const f = $('form[data-form="productionNew"]'); if (f) updatePreview(f); });

// ------------------------------------------------------------------ guía de elaboración
function packRow(u = {}, packs = state.packs || []) {
  const opts = packs.filter((p) => (p.status === 'aceptado' && !lotArchived(p)) || p.uuid === u.packaging_uuid);   // sin el terminado ni el caducado
  return `<div class="packrow" data-comp>
    <select name="pack_uuid" aria-label="Envase"><option value="">Elegir envase</option>${opts.map((p) => `<option value="${esc(p.uuid)}"${p.uuid === u.packaging_uuid ? ' selected' : ''}>${esc(p.name)}${p.capacity ? ` ${esc(p.capacity)}` : ''}${p.lot ? `, lote ${esc(p.lot)}` : ''} (quedan ${fmtNum(p.quantity)})</option>`).join('')}</select>
    <input type="text" inputmode="numeric" name="pack_qty" aria-label="Unidades" placeholder="Uds." maxlength="5" value="${esc(u.qty ?? '1')}">
    <button type="button" class="icon-btn quiet" data-act="removeRow" aria-label="Quitar">${ICON.x}</button>
  </div>`;
}
/** Lote de una pesada cuyo envase sirve de acondicionamiento (vehículos que se elaboran en su propio frasco). */
function includedPackFor(w, mats = state.materials || []) {
  const m = (w.material_uuid && mats.find((x) => x.uuid === w.material_uuid)) || findMaterialLot(mats, w.ingredient, w.material_lot);
  if (m) return packIncluded(m) ? m : null;
  return mats.find((x) => fold(x.name) === fold(w.ingredient) && packIncluded(x)) || null;   // aún sin lote: vale la descripción de otro lote
}
/** Casillas «envase incluido» de la guía: una por cada producto que se elabora en su propio envase. */
function includedPackRows(p) {
  const used = p.packaging_used || [];
  const seen = new Set();
  return (p.weighings || []).map((w, i) => {
    if (seen.has(fold(w.ingredient))) return '';
    const m = includedPackFor(w);
    const u = used.find((x) => x.included && fold(x.ingredient) === fold(w.ingredient));
    if (!m && !u) return '';
    seen.add(fold(w.ingredient));
    const desc = m ? m.pack_desc : u.desc;
    const declined = (p.pack_incl_off || []).includes(fold(w.ingredient));   // se desmarcó a propósito
    const checked = u ? true : !used.length && !declined;   // la primera vez se propone marcado
    return `<div class="incl-pack"><input type="hidden" name="pack_incl_shown" value="${i}">
      ${checkbox('pack_incl', `Envase de <strong>${esc(w.ingredient)}</strong>: ${esc(desc)}${w.material_lot ? ` <span class="code">lote ${esc(w.material_lot)}</span>` : ''}`, checked, `value="${i}"`)}
      <label class="incl-qty"><input type="text" inputmode="numeric" name="pack_incl_qty_${i}" maxlength="4" value="${esc(u ? u.qty : prodCount(p))}" aria-label="Unidades del envase de ${esc(w.ingredient)}"><span>uds.</span></label>
    </div>`;
  }).join('');
}
function qcRow(t = {}) {
  return `<div class="qcrow" data-comp>
    <input type="text" name="qc_test" aria-label="Prueba" placeholder="Prueba" maxlength="120" value="${esc(t.test || '')}">
    <input type="text" name="qc_result" aria-label="Resultado" placeholder="Resultado" maxlength="160" value="${esc(t.result || '')}">
    <select name="qc_ok" aria-label="Conforme">${options(['', 'si', 'no'], t.ok === true ? 'si' : t.ok === false ? 'no' : '', { '': 'Conforme', si: 'Conforme: sí', no: 'Conforme: no' })}</select>
    <button type="button" class="icon-btn quiet" data-act="removeRow" aria-label="Quitar">${ICON.x}</button>
  </div>`;
}

async function viewProduction(id) {
  const p = await getOne('production', id);
  if (!p) return empty('Este registro no existe.', '');
  if (CLOSED[p.status] && !p.deleted_at) state.parent = `#elaboraciones--${CLOSED[p.status].route}`;
  if (p.deleted_at) {
    return `${deletedBanner('production', p)}<div class="panel">
      <div class="head-row"><h2 class="big">${esc(p.record_code)}</h2>${pill('production', p.status)}</div>
      ${facts([
        ['Fórmula', `${esc(p.formula_name)} (versión ${esc(p.formula_version)})`],
        ['Cantidad', prodQty(p)],
        ['Elaborador', val(p.operator)],
        ['Inicio', esc(fmtStamp(p.created_at))],
      ])}</div>
      <p class="hint">Restáurala para seguir con ella, o bórrala del todo desde la <a href="#papelera">papelera</a>.</p>`;
  }
  const s = await loadSettings();
  state.materials = await getLive('material');
  state.packs = (await getAll('packaging')).sort(byText('name'));
  const open = p.status === 'en_proceso';
  const editableGuide = ['en_proceso', 'elaborada', 'dispensada'].includes(p.status);
  const ws = p.weighings || [];
  const done = ws.filter((w) => isNum(w.actual) && w.material_lot).length;
  const missing = pendingItems(p);
  const stale = staleDays(p);
  const qc = p.qc || {};
  const tests = (qc.tests && qc.tests.length) ? qc.tests : s.qc_tests.map((t) => ({ test: t }));
  const equipment = [...new Set([...(await balanceEquipment(s.equipment || [])), ...(p.equipment || [])])];
  const balNotes = await balanceGuideNotes();
  const tasado = p.cn ? await tasadoFor(p.cn.cn) : null;
  const retFact = await retentionFact('production', p);

  const header = `<div class="panel">
    <div class="head-row"><h2 class="big">${esc(p.lot || p.record_code)}</h2>${pill('production', p.status)}</div>
    ${facts([
      ['Fórmula', `<a href="#formulas--${esc(p.formula_uuid)}">${esc(p.formula_name)}</a> (versión ${esc(p.formula_version)})`],
      p.lot ? ['Registro', esc(p.record_code)] : ['Lote', '<span class="hint">Se asigna al marcarla como elaborada</span>'],
      ['Tipo', esc(FORMULA_TYPES[p.formula_type] || FORMULA_TYPES.fm)],
      ['Forma y vía', `${val(p.form)}${p.route ? ` · ${esc(p.route)}` : ''}`],
      ['Cantidad', prodQty(p)],
      p.cn ? ['Código nacional', `${esc(p.cn.cn)} · ${esc(await producedName(p))}`] : null,
      tasado ? ['PVP tasado', `<strong>${money(tasado.pvp)}</strong>${eachPrice(p, tasado.pvp)}`] : null,
      !tasado && p.valuation ? ['Precio de valoración', `<strong>${money(p.valuation.total)}</strong>${eachPrice(p, p.valuation.total)} <span class="hint">(${fmtDay(p.valuation.date)})</span>`] : null,
      ['Elaborador', val(p.operator)],
      ['Inicio', esc(fmtStamp(p.created_at))],
      p.status === 'dispensada' ? ['Dispensada', `${fmtDay(p.dispensed_date)} · Libro recetario nº ${val(p.recetario_no)}`] : null,
      retFact,
    ])}
  </div>
  ${stale >= STALE_PRODUCTION_DAYS ? `<p class="msg warn">En proceso desde hace ${stale} días sin cambiar de estado.</p>` : ''}
  ${missing.length && p.status !== 'en_proceso' ? `<div class="msg warn"><strong>Faltan datos para completar la guía:</strong> ${esc(missing.join(', '))}.</div>` : ''}
  ${['elaborada', 'dispensada'].includes(p.status) && p.lot ? `<p><a class="btn block secondary" href="#etiqueta--${esc(p.uuid)}">${ICON.tag}Generar etiqueta en PDF</a></p>` : ''}
  ${['elaborada', 'dispensada', 'rechazada'].includes(p.status) && p.lot ? `<p><a class="btn block secondary" href="#ficha--${esc(p.uuid)}">${ICON.doc}Ficha de registro en PDF (RD 175/2001)</a></p>` : ''}
  ${!tasado && p.status !== 'rechazada' ? `<p><a class="btn block secondary" href="#valoracion--elab--${esc(p.uuid)}">${ICON.calc}${p.valuation ? 'Revisar el precio de valoración' : 'Calcular el precio de valoración'}</a></p>` : ''}
  ${p.status === 'elaborada' && !p.lot ? `<p class="msg warn">Esta elaboración se registró con una versión anterior y no tiene lote. <button class="btn small" data-act="assignLot" data-id="${esc(p.uuid)}">Asignar lote</button></p>` : ''}`;

  const weighBlocks = ws.map((w, i) => {
    const lots = state.materials.filter((m) => fold(m.name) === fold(w.ingredient) && !lotArchived(m));   // sin los terminados ni los caducados
    return `<div class="weigh" role="group" aria-labelledby="w${i}">
      <h3 id="w${i}">${esc(w.ingredient)} ${compTags(w)}</h3>
      <div class="readouts">
        <div class="readout"><span>Teórico</span><div class="display theo"><span class="v">${fmtNum(w.theoretical)}</span><span class="u">${esc(w.unit)}</span></div></div>
        <label class="readout"><span>Real pesado</span><div class="display">${open
          ? `<input class="display-input" type="text" inputmode="decimal" autocomplete="off" name="actual_${i}" value="${esc(inputNum(w.actual))}" data-weigh-actual="${i}" data-theo="${w.theoretical}" aria-label="Cantidad real pesada de ${esc(w.ingredient)}">`
          : `<span class="v">${fmtNum(w.actual)}</span>`}<span class="u">${esc(w.unit)}</span></div></label>
      </div>
      <p class="dev" data-dev="${i}"></p>
      ${open
        ? `<label class="field"><span>Lote de materia prima</span><input type="text" name="lot_${i}" maxlength="100" list="lots${i}" value="${esc(w.material_lot || '')}" data-weigh-lot="${i}" data-ingredient="${esc(w.ingredient)}" autocomplete="off"></label>
           <datalist id="lots${i}">${lots.map((m) => `<option value="${esc(m.lot)}">${esc(`${m.internal_no ? `${m.internal_no}, ` : ''}${STATUS.material[m.status] || m.status}${isDay(m.expiry) ? `, cad. ${fmtDay(m.expiry)}` : ''}, quedan ${fmtNum(m.quantity)} ${m.unit}`)}</option>`).join('')}</datalist>
           <p class="lotwarn" data-lotwarn="${i}"></p>`
        : `<p class="lot-ro">Lote <strong>${esc(w.material_lot || '—')}</strong>${w.supplier ? ` · ${esc(w.supplier)}` : ''}</p>`}
    </div>`;
  }).join('');

  const packUsed = p.packaging_used || [];
  const regularPacks = packUsed.filter((u) => !u.included);
  const inclRows = editableGuide ? includedPackRows(p) : '';
  const packSection = editableGuide
    ? `${inclRows ? `<div class="panel incl-packs" data-incl-pack>${inclRows}<p class="hint">Este envase no se descuenta aparte: va con la materia prima. Si además usas otro envase o una caja, añádelo abajo.</p></div>` : ''}
       <div data-rows="pack">${(regularPacks.length ? regularPacks : [{ qty: prodCount(p) }]).map((u) => packRow(u)).join('')}</div>
       <button type="button" class="btn secondary small" data-act="addRow" data-kind="pack">${ICON.plus}Añadir envase</button>
       <p class="hint">${prodCount(p) > 1 ? `Son ${prodCount(p)} fórmulas: cuenta los envases de todas. ` : ''}${open ? 'Se descuenta del stock al marcarla como elaborada.' : 'Al guardar la guía se descuenta del stock lo que añadas (y se repone lo que quites).'}</p>`
    : (packUsed.length ? `<ul class="list">${packUsed.map((u) => `<li><div class="row"><span class="row-main">${esc(u.name)}${u.lot ? ` <span class="code">lote ${esc(u.lot)}</span>` : ''}</span><b class="num">${fmtNum(u.qty)} uds.</b></div></li>`).join('')}</ul>` : '<p class="hint none-docs">Sin material de acondicionamiento registrado.</p>');

  const pnts = p.pnt_refs || [];
  const guide = `<form class="form" data-form="guide" data-id="${esc(p.uuid)}" data-status="${esc(p.status)}" data-pnts="${pnts.length}"${isNum(p.validity_days) ? ' data-validity' : ''} novalidate>
    ${formMsg()}
    <section><h2>Pesadas</h2>
      <div class="progress"><progress max="${ws.length}" value="${done}"></progress><span>${done} de ${ws.length} pesadas completas</span></div>
      <div class="weighs">${weighBlocks}</div>
      ${open ? '<p class="hint"><a href="#calculadora">Abrir la calculadora</a> para conversiones y concentraciones.</p>' : ''}
    </section>
    <section><h2>Material de acondicionamiento</h2>${packSection}</section>
    <section><h2>Modus operandi</h2>
      ${pnts.length ? `<ul class="list">${pnts.map((r) => `<li><a class="row" href="#pnt--${esc(r.uuid)}"><div class="row-main"><strong><span class="code">${esc(r.code)}</span> ${esc(r.title)}</strong><span class="sub"><span>Versión ${esc(r.version)}</span></span></div></a></li>`).join('')}</ul>` : '<p class="hint">La fórmula no tiene PNT vinculado: describe el procedimiento abajo.</p>'}
      ${field('Descripción o incidencias del procedimiento', `<textarea name="method_notes" maxlength="4000">${esc(p.method_notes || '')}</textarea>`)}
    </section>
    <section><h2>Personal elaborador</h2><div class="panel form">
      ${staffBoxes(p)}
      ${field('Auxiliares (nombre y apellidos)', text('staff_assistants', `value="${esc(p.staff_assistants || '')}" maxlength="200"`), 'Separados por comas. Aparecen en la ficha de registro.')}
    </div></section>
    <section><h2>Utillaje utilizado</h2><div class="panel checks" data-equipment>
      ${equipment.map((e) => checkbox('equipment', esc(e), (p.equipment || []).includes(e), `value="${esc(e)}"`)).join('')}
      ${field('Otro utillaje', text('equipment_other', 'maxlength="200" placeholder="Separado por comas"'))}
    </div>${balNotes ? `<div class="bal-notes">${balNotes}</div>` : ''}</section>
    <section><h2>Control de calidad</h2><div class="panel form">
      <div data-rows="qc">${tests.map((t) => qcRow(t)).join('')}</div>
      <button type="button" class="btn secondary small" data-act="addRow" data-kind="qc">${ICON.plus}Añadir prueba</button>
      <div class="grid2">
        ${signerField('qc_by', 'Realizado por', qc.by || '', { other: true })}
        ${field('Aparataje', text('qc_apparatus', `value="${esc(qc.apparatus || '')}" maxlength="200"`))}
      </div>
      ${field('Reactivos y su lote', text('qc_reagents', `value="${esc(qc.reagents || '')}" maxlength="200"`))}
    </div></section>
    <section><h2>Fechas y conservación</h2><div class="panel form">
      <div class="grid2">
        ${field('Fecha de elaboración', dateInput('elaborated_date', p.elaborated_date), open ? 'Se pone sola al marcarla como elaborada.' : '')}
        ${field('Fecha de caducidad', dateInput('expiry_date', p.expiry_date), isNum(p.validity_days) ? `Plazo de validez de la fórmula: ${p.validity_days} días.` : '')}
      </div>
      ${field('Condiciones de conservación', text('storage', `value="${esc(p.storage || '')}" maxlength="160"`))}
    </div></section>
    ${p.status !== 'en_proceso' ? `<section><h2>Decisión del farmacéutico</h2><div class="panel">
      ${p.status === 'rechazada'
        ? `<p class="bad">Rechazada el ${fmtDay(p.decision_date)} por ${esc(p.decision_by)}.</p>`
        : `${checkbox('decision', `Acepto el preparado${p.decision === 'aceptada' && p.decision_date ? ` (aceptado el ${fmtDay(p.decision_date)} por ${esc(p.decision_by)})` : ''}`, p.decision === 'aceptada')}
        ${signerField('decision_by', 'Firma la decisión', p.decision === 'aceptada' ? p.decision_by : undefined)}`}
    </div></section>` : ''}
    ${['elaborada', 'dispensada'].includes(p.status) ? `<section><h2>Dispensación</h2><div class="panel form">
      <div class="grid2">
        ${field('Nº libro recetario', text('recetario_no', `value="${esc(p.recetario_no || '')}" maxlength="40"`))}
        ${field('Fecha de dispensación', dateInput('dispensed_date', p.dispensed_date || (p.status === 'elaborada' ? todayIso() : '')))}
      </div>
      ${field(`Cantidad dispensada (${esc(p.unit)})`, decimal('dispensed_qty', `value="${esc(inputNum(p.dispensed_qty ?? p.target_amount))}"`), prodCount(p) > 1 ? `Total de las ${esc(splitText(p))}.` : '')}
      <p class="hint">El paciente y el prescriptor constan en el libro recetario; en la app solo se escriben al imprimir la etiqueta y no se guardan.</p>
    </div></section>` : ''}
    ${field('Observaciones', `<textarea name="notes" maxlength="4000">${esc(p.notes || '')}</textarea>`)}
    ${editableGuide ? '<button class="btn secondary block" type="submit" name="intent" value="save">Guardar guía</button>' : ''}
    ${p.status === 'en_proceso' ? '<button class="btn block" type="submit" name="intent" value="elaborate">Marcar como elaborada</button><p class="hint">Asigna el lote, descuenta el stock de materias primas y envases y bloquea las pesadas.</p>' : ''}
    ${p.status === 'elaborada' ? '<button class="btn block" type="submit" name="intent" value="dispense">Marcar como dispensada</button><button class="btn danger block" type="button" data-act="rejectProduction" data-id="' + esc(p.uuid) + '">Rechazar el preparado</button>' : ''}
  </form>`;
  const receta = await docsSection('production', p.uuid, ['receta'], 'Receta', {
    pickLabel: 'Elegir archivo', accept: RECETA_ACCEPT, camera: true, none: 'Sin receta adjunta.', submit: 'Guardar receta',
    note: 'Solo se guarda en este dispositivo: no va en las copias de seguridad ni se sincroniza porque contiene datos del paciente.',
  });
  const remove = open ? `<section><h2>Eliminar</h2>
    <button class="btn danger-outline block" data-act="deleteRecord" data-store="production" data-id="${esc(p.uuid)}">Eliminar la elaboración</button>
    <p class="hint">Si finalmente no se va a elaborar. Todavía no tiene lote ni se ha descontado stock. Pasa a la papelera, desde donde se puede restaurar o borrar del todo.</p></section>` : '';
  return header + receta + guide + remove;
}

function updateDeviation(input) {
  const out = $(`[data-dev="${input.dataset.weighActual}"]`);
  if (!out) return;
  const theo = Number(input.dataset.theo);
  let v = null;
  try { v = parseNum(input.value, 'Real'); } catch { out.textContent = 'Número no válido'; out.className = 'dev bad'; return; }
  if (v === null || !(theo > 0)) { out.textContent = ''; out.className = 'dev'; return; }
  if (round6(v - theo) === 0) { out.textContent = 'Coincide con el teórico'; out.className = 'dev'; return; }
  const pct = ((v - theo) / theo) * 100;
  out.textContent = `Diferencia ${v - theo >= 0 ? '+' : '−'}${fmtNum(round6(Math.abs(v - theo)))} (${pct >= 0 ? '+' : '−'}${Math.abs(pct).toLocaleString('es-ES', { maximumFractionDigits: 2 })} %)`;
  out.className = 'dev';
}
/** Busca el lote de materia prima de una pesada (mismo nombre si es posible). */
function findMaterialLot(mats, ingredient, lot) {
  const l = lc(str(lot));
  if (!l) return null;
  const matches = mats.filter((m) => lc(m.lot) === l);
  return matches.find((m) => fold(m.name) === fold(ingredient)) || (matches.length === 1 ? matches[0] : null);
}
function updateLotWarning(input) {
  const out = $(`[data-lotwarn="${input.dataset.weighLot}"]`);
  if (!out) return;
  const lot = lc(str(input.value));
  if (!lot) { out.textContent = ''; return; }
  const matches = state.materials.filter((m) => lc(m.lot) === lot);
  const sameName = matches.filter((m) => fold(m.name) === fold(input.dataset.ingredient));
  const warnings = [];
  if (!matches.length) warnings.push('Este lote no está registrado en Materias primas: no se descontará del stock.');
  else if (!sameName.length) warnings.push(`Ese lote está registrado para ${matches.map((m) => m.name).join(', ')}.`);
  for (const m of sameName.length ? sameName : matches) {
    if (m.status !== 'aceptado') warnings.push(`Lote en estado ${lc(STATUS.material[m.status] || m.status)}.`);
    if (isDay(m.expiry) && daysUntil(m.expiry) < 0) warnings.push(`Lote caducado el ${fmtDay(m.expiry)}.`);
  }
  out.textContent = [...new Set(warnings)].join(' ');
}
INPUT_HOOKS.push((t) => {
  if (t.matches('[data-weigh-actual]')) updateDeviation(t);
  else if (t.matches('[data-weigh-lot]')) updateLotWarning(t);
});
AFTER_RENDER.push(() => {
  $$('[data-weigh-actual]').forEach(updateDeviation);
  $$('[data-weigh-lot]').forEach(updateLotWarning);
});

/** Lee el formulario de la guía y actualiza el registro (sin cambiar de estado). */
function readGuide(form, rec) {
  const all = new FormData(form);
  const el = form.elements;
  if (rec.status === 'en_proceso') {
    const actuals = rec.weighings.map((w, i) => parseNum(el[`actual_${i}`].value, `Real de ${w.ingredient}`));
    rec.weighings.forEach((w, i) => {
      w.actual = actuals[i];
      w.material_lot = str(el[`lot_${i}`].value).slice(0, 100);
      const m = findMaterialLot(state.materials, w.ingredient, w.material_lot);
      w.material_uuid = m ? m.uuid : null;
      w.supplier = m ? m.supplier || '' : '';
    });
  }
  if (form.querySelector('[data-rows="pack"]')) {
    const before = rec.packaging_used || [];
    const uuids = all.getAll('pack_uuid'); const qtys = all.getAll('pack_qty');
    rec.packaging_used = [];
    // Envase incluido con una materia prima (no tiene stock propio: va con ella).
    const inclOn = all.getAll('pack_incl');
    const off = new Set(rec.pack_incl_off || []);
    all.getAll('pack_incl_shown').forEach((v) => {
      const w = rec.weighings[Number(v)];
      if (!w) return;
      if (inclOn.includes(v)) off.delete(fold(w.ingredient)); else off.add(fold(w.ingredient));
    });
    rec.pack_incl_off = [...off];
    inclOn.forEach((v) => {
      const i = Number(v);
      const w = rec.weighings[i];
      if (!w) return;
      const qty = intOrNull(all.get(`pack_incl_qty_${i}`), `Unidades del envase de ${w.ingredient}`) || 1;
      if (qty <= 0) throw new InputError(`Las unidades del envase de ${w.ingredient} deben ser mayores que cero.`);
      const m = includedPackFor(w);
      const prev = before.find((x) => x.included && fold(x.ingredient) === fold(w.ingredient));
      const desc = m ? m.pack_desc : prev ? prev.desc : '';
      if (!desc) return;
      rec.packaging_used.push({ included: true, ingredient: w.ingredient, material_uuid: m ? m.uuid : null, desc, name: `${desc} (envase de ${w.ingredient})`, lot: w.material_lot || '', qty });
    });
    uuids.forEach((u, i) => {
      if (!u) return;
      const pk = (state.packs || []).find((x) => x.uuid === u);
      if (!pk) return;
      const qty = intOrNull(qtys[i], `Unidades de ${pk.name}`) || 1;
      if (qty <= 0) throw new InputError(`Las unidades de ${pk.name} deben ser mayores que cero.`);
      const prev = rec.packaging_used.find((x) => x.packaging_uuid === pk.uuid);
      if (prev) prev.qty += qty;   // el mismo envase en dos filas se suma
      else rec.packaging_used.push({ packaging_uuid: pk.uuid, name: `${pk.name}${pk.capacity ? ` ${pk.capacity}` : ''}`, lot: pk.lot || '', qty });
    });
  }
  rec.method_notes = str(el.method_notes.value).slice(0, 4000);
  if ($('[data-staff]', form)) {
    const before = staffNames(rec.staff_pharmacists ?? rec.operator);
    const chosen = [...new Set(all.getAll('staff_pharmacist').map((x) => str(x)).filter(Boolean))];
    if (chosen.some((x) => !isSigner(x) && !before.includes(x))) throw new InputError('Elige los farmacéuticos de la lista.');
    rec.staff_pharmacists = chosen.join(', ').slice(0, 400);
    rec.staff_assistants = str(el.staff_assistants.value).slice(0, 200);
  }
  rec.equipment = [...all.getAll('equipment'), ...str(el.equipment_other.value).split(',').map((x) => x.trim()).filter(Boolean)].map((x) => x.slice(0, 120));
  const tests = all.getAll('qc_test'); const results = all.getAll('qc_result'); const oks = all.getAll('qc_ok');
  rec.qc = {
    tests: tests.map((t, i) => ({ test: str(t).slice(0, 120), result: str(results[i]).slice(0, 160), ok: oks[i] === 'si' ? true : oks[i] === 'no' ? false : null })).filter((t) => t.test || t.result),
    by: readSigner(form, 'qc_by', rec.qc && rec.qc.by, { other: true, required: false }), apparatus: str(el.qc_apparatus.value).slice(0, 200), reagents: str(el.qc_reagents.value).slice(0, 200),
  };
  rec.elaborated_date = isDay(el.elaborated_date.value) ? el.elaborated_date.value : rec.elaborated_date || null;
  rec.expiry_date = isDay(el.expiry_date.value) ? el.expiry_date.value : null;
  rec.storage = str(el.storage.value).slice(0, 160);
  if (el.decision && rec.status !== 'rechazada') {
    if (el.decision.checked && rec.decision !== 'aceptada') { rec.decision = 'aceptada'; rec.decision_date = todayIso(); rec.decision_by = readSigner(form, 'decision_by', null, { label: 'quién firma la decisión' }); }
    else if (el.decision.checked && el.decision_by && str(el.decision_by.value) !== str(rec.decision_by)) rec.decision_by = readSigner(form, 'decision_by', rec.decision_by, { label: 'quién firma la decisión' });
    if (!el.decision.checked && rec.decision === 'aceptada') { rec.decision = null; rec.decision_date = null; rec.decision_by = null; }
  }
  if (el.recetario_no) {
    rec.recetario_no = str(el.recetario_no.value).slice(0, 40);
    rec.dispensed_date = isDay(el.dispensed_date.value) ? el.dispensed_date.value : null;
    rec.dispensed_qty = parseNum(el.dispensed_qty.value, 'Cantidad dispensada');
  }
  rec.notes = str(el.notes.value).slice(0, 4000);
}

/** Calcula qué stock se descuenta al elaborar. */
function planConsumption(rec, mats, packs) {
  const totals = new Map(); const notes = [];
  for (const w of rec.weighings) {
    const m = (w.material_uuid && mats.find((x) => x.uuid === w.material_uuid)) || findMaterialLot(mats, w.ingredient, w.material_lot);
    if (!m) { notes.push(`${w.ingredient}: el lote ${w.material_lot} no está registrado, no se descuenta`); continue; }
    const amount = convertQty(w.actual, w.unit, m.unit);
    if (amount === null) { notes.push(`${w.ingredient}: unidades distintas (${w.unit} y ${m.unit}), no se descuenta`); continue; }
    const k = `material:${m.uuid}`;
    totals.set(k, { store: 'material', rec: m, amount: round6((totals.get(k)?.amount || 0) + amount), unit: m.unit });
  }
  for (const u of rec.packaging_used || []) {
    if (u.included) continue;   // va con la materia prima, que ya se descuenta en su pesada
    const pk = packs.find((x) => x.uuid === u.packaging_uuid);
    if (!pk) { notes.push(`${u.name}: ya no está registrado, no se descuenta`); continue; }
    const k = `packaging:${pk.uuid}`;
    totals.set(k, { store: 'packaging', rec: pk, amount: (totals.get(k)?.amount || 0) + u.qty, unit: 'uds.' });
  }
  const changes = [...totals.values()].map((c) => ({ ...c, after: round6(Math.max(0, c.rec.quantity - c.amount)), short: c.rec.quantity < c.amount }));
  return { changes, notes };
}

Object.assign(FORMS, {
  async productionNew(form) {
    const d = formData(form);
    const code = str(d.record_code);
    if (!code) throw new InputError('Escribe el código de registro.');
    const f = await getOne('formula', d.formula_uuid);
    if (!f || f.deleted_at || f.status !== 'aprobada') throw new InputError('Elige una fórmula aprobada.');
    const count = intOrNull(d.count, 'Número de fórmulas') ?? 1;
    if (count < 1 || count > MAX_COUNT) throw new InputError(`El número de fórmulas debe estar entre 1 y ${MAX_COUNT}.`);
    const each = parseNum(d.target_amount, count > 1 ? 'Cantidad de cada fórmula' : 'Cantidad a elaborar');   // la casilla es la de cada fórmula
    if (!each || each <= 0) throw new InputError('La cantidad debe ser mayor que cero.');
    if (!(f.target_amount > 0)) throw new InputError('La fórmula no tiene un lote de referencia válido.');
    const target = round6(each * count);
    if ((await getAll('production')).some((p) => lc(p.record_code) === lc(code))) throw new InputError('Ya existe un registro de elaboración con ese código.');
    const pnts = (await getLive('pnt')).filter((p) => (f.pnt_uuids || []).includes(p.uuid));
    const unit = unitChoices(f.unit).includes(d.unit) ? d.unit : f.unit;
    const factor = target / f.target_amount;   // cada componente conserva su porcentaje sobre el total, en g o en ml
    const cnPick = d.cn !== undefined && d.cn !== '' ? (f.national_codes || [])[Number(d.cn)] || null : null;
    const cn = cnPick ? { ...cnPick, name: await cnNameFor(cnPick, f.name) } : null;   // el nombre queda fijado al elaborarla
    const now = nowIso();
    const rec = {
      uuid: newId(), record_code: code.slice(0, 80), status: 'en_proceso', status_changed_at: now,
      formula_uuid: f.uuid, formula_code: f.code, formula_name: f.name, formula_version: f.version, formula_type: f.type || 'fm',
      form: f.form || '', route: f.route || '', storage: f.storage || '', validity_days: isNum(f.validity_days) ? f.validity_days : null,
      pnt_refs: pnts.map((p) => ({ uuid: p.uuid, code: p.code, title: p.title, version: p.version })), cn,
      target_amount: target, unit_amount: each, count, unit, operator: readSigner(form, 'operator', null, { label: 'el farmacéutico que elabora' }), notes: str(d.notes),
      weighings: (f.components || []).map((c) => ({
        uuid: newId(), ingredient: c.ingredient, role: c.role || 'excipiente', edo: isEdo(c), theoretical: round6(c.amount * factor), actual: null, unit: c.unit, material_lot: '',
      })),
      packaging_used: [], equipment: [], qc: { tests: [] }, decision: null,
    };
    await save('production', rec, 'crear_registro_elaboracion', `${rec.record_code} ${rec.formula_name}${count > 1 ? ` (${splitText(rec)})` : ''}`);
    toast(count > 1 ? `Elaboración en proceso: ${count} fórmulas en el mismo lote. Completa las pesadas y los lotes.` : 'Elaboración en proceso. Completa las pesadas y los lotes.');
    location.hash = `#elaboraciones--${rec.uuid}`;
  },

  async guide(form, submitter) {
    const rec = await getOne('production', form.dataset.id);
    if (!rec) throw new InputError('Este registro ya no existe.');
    if (rec.deleted_at) throw new InputError('Esta elaboración está en la papelera. Restáurala para seguir con ella.');
    if (rec.status === 'rechazada') throw new InputError('Esta elaboración está rechazada y no se puede modificar.');
    const wasStatus = rec.status;
    const packsBefore = (rec.packaging_used || []).map((u) => ({ ...u }));
    readGuide(form, rec);
    const intent = submitter ? submitter.value : 'save';

    // Elaborada o dispensada: los envases añadidos o quitados después se descuentan o reponen al guardar.
    let packEntries = []; let packAudit = [];
    if (wasStatus !== 'en_proceso' && rec.stock_applied) {
      const delta = new Map();
      packsBefore.filter((u) => !u.included).forEach((u) => delta.set(u.packaging_uuid, (delta.get(u.packaging_uuid) || 0) - u.qty));
      (rec.packaging_used || []).filter((u) => !u.included).forEach((u) => delta.set(u.packaging_uuid, (delta.get(u.packaging_uuid) || 0) + u.qty));
      const packs = await getAll('packaging');
      const changes = [...delta.entries()].filter(([, d]) => d !== 0).map(([uuid, d]) => ({ pk: packs.find((x) => x.uuid === uuid), d })).filter((c) => c.pk);
      if (changes.length) {
        const lines = changes.map(({ pk, d }) => `${recordLabel('packaging', pk)}: ${d > 0 ? '−' : '+'}${fmtNum(Math.abs(d))} uds. (quedan ${fmtNum(Math.max(0, pk.quantity - d))})${d > 0 && pk.quantity < d ? ' ¡stock insuficiente!' : ''}`);
        const ok = await ask({ title: 'Material de acondicionamiento', message: `Al guardar se ajustará el stock:\n${lines.join('\n')}`, confirmLabel: 'Guardar' });
        if (!ok) return;
        const tag = rec.lot || rec.record_code;
        rec.consumption = rec.consumption || [];
        changes.forEach(({ pk, d }) => {
          pk.quantity = Math.max(0, pk.quantity - d);
          packEntries.push(['packaging', pk]);
          packAudit.push(['consumo_stock', `${tag}: ${recordLabel('packaging', pk)} ${d > 0 ? '−' : '+'}${fmtNum(Math.abs(d))} uds.`]);
          const c = rec.consumption.find((x) => x.store === 'packaging' && x.uuid === pk.uuid);
          if (c) c.amount += d; else rec.consumption.push({ store: 'packaging', uuid: pk.uuid, name: recordLabel('packaging', pk), amount: d, unit: 'uds.' });
        });
        rec.consumption = rec.consumption.filter((x) => !(x.store === 'packaging' && x.amount === 0));
      }
    }

    if (intent === 'elaborate' && wasStatus === 'en_proceso') {
      const missing = rec.weighings.filter((w) => !isNum(w.actual) || !w.material_lot);
      if (!rec.weighings.length || missing.length) {
        await save('production', rec, 'actualizar_pesadas', rec.record_code);
        throw new InputError(`Faltan pesadas reales o lotes de: ${missing.map((w) => w.ingredient).join(', ')}. Lo que has escrito se ha guardado.`);
      }
      if (!(await beforeLot())) {
        await save('production', rec, 'actualizar_pesadas', rec.record_code);
        toast('Guía guardada. Todavía no se ha asignado el lote.');
        await route();
        return;
      }
      const [mats, packs, s] = [await getLive('material'), await getAll('packaging'), await loadSettings()];
      const bad = rec.weighings.map((w) => findMaterialLot(mats, w.ingredient, w.material_lot)).filter((m) => m && (m.status !== 'aceptado' || lotArchived(m)));
      const elaborated = rec.elaborated_date || todayIso();
      const used = new Set((await getAll('production')).map((x) => x.lot).filter(Boolean));
      let n = Number(s.lot.next) || 1;
      while (used.has(makeLot(s, n, elaborated))) n += 1;
      const lot = makeLot(s, n, elaborated);
      const plan = planConsumption(rec, mats, packs);
      const lines = plan.changes.map((c) => `${recordLabel(c.store, c.rec)}: −${fmtNum(c.amount)} ${c.unit} (quedan ${fmtNum(c.after)})${c.short ? ' ¡stock insuficiente!' : ''}`);
      const msg = `Se asignará el lote ${lot}.\n\n${lines.length ? `Se descontará del stock:\n${lines.join('\n')}` : 'No hay stock registrado que descontar.'}${plan.notes.length ? `\n\nAvisos:\n${plan.notes.join('\n')}` : ''}${bad.length ? `\n\nAtención: hay lotes no aceptados, caducados o terminados (${bad.map((m) => `${m.name} ${m.lot}`).join(', ')}).` : ''}\n\nDespués no se podrán cambiar las pesadas.`;
      if (!(await ask({ title: 'Marcar como elaborada', message: msg, confirmLabel: 'Marcar como elaborada' }))) {
        await save('production', rec, 'actualizar_pesadas', rec.record_code);
        toast('Guía guardada.');
        await route();
        return;
      }
      rec.status = 'elaborada';
      rec.status_changed_at = nowIso();
      rec.lot = lot;
      rec.lot_number = n;
      rec.elaborated_date = elaborated;
      if (!isDay(rec.expiry_date) && isNum(rec.validity_days)) rec.expiry_date = addDays(elaborated, rec.validity_days);
      rec.stock_applied = true;
      rec.consumption = plan.changes.map((c) => ({ store: c.store, uuid: c.rec.uuid, name: recordLabel(c.store, c.rec), amount: c.amount, unit: c.unit }));
      const entries = [['production', rec]];
      const extra = [];
      plan.changes.forEach((c) => {
        c.rec.quantity = c.after;
        entries.push([c.store, c.rec]);
        extra.push(['consumo_stock', `${lot}: ${recordLabel(c.store, c.rec)} −${fmtNum(c.amount)} ${c.unit}`]);
      });
      const ns = { ...s, lot: { ...s.lot, next: n + 1 }, updated_at: nowIso() };
      await saveMany(entries, 'marcar_elaborada', `${lot} ${rec.formula_name} (${rec.record_code})`, extra, { settings: ns });
      state.settings = ns;
      const emptied = plan.changes.filter((c) => c.store === 'material' && !(c.after > 0)).map((c) => recordLabel(c.store, c.rec));
      toast(`Elaborada. Lote ${lot}.${emptied.length ? ` Sin existencias: ${emptied.join(', ')}. Si se ${emptied.length === 1 ? 'ha' : 'han'} terminado, márca${emptied.length === 1 ? 'lo' : 'los'} como terminado${emptied.length === 1 ? '' : 's'} en Almacén.` : ''}`);
      await route();
      return;
    }

    if (intent === 'dispense' && wasStatus === 'elaborada') {
      const need = [];
      if (rec.decision !== 'aceptada') need.push('marca la aceptación del farmacéutico');
      if (!rec.recetario_no) need.push('escribe el nº del libro recetario');
      if (!isDay(rec.dispensed_date)) need.push('indica la fecha de dispensación');
      if (!isNum(rec.dispensed_qty)) need.push('indica la cantidad dispensada');
      if (need.length) {
        await saveMany([['production', rec], ...packEntries], 'actualizar_pesadas', rec.lot || rec.record_code, packAudit);
        throw new InputError(`Para dispensarla: ${need.join(', ')}. Lo demás se ha guardado.`);
      }
      if (isDay(rec.expiry_date) && rec.dispensed_date > rec.expiry_date) throw new InputError('La fecha de dispensación es posterior a la caducidad del preparado.');
      rec.status = 'dispensada';
      rec.status_changed_at = nowIso();
      await saveMany([['production', rec], ...packEntries], 'marcar_dispensada', `${rec.lot}: libro recetario nº ${rec.recetario_no}`, packAudit);
      toast('Dispensada. Se guarda en «Dispensadas» y sale de la lista de Elaborar.');
      await route();
      return;
    }

    await saveMany([['production', rec], ...packEntries], 'actualizar_pesadas', rec.lot || rec.record_code, packAudit);
    toast('Guía guardada.');
    await route();
  },
});

Object.assign(ACTIONS, {
  rejectProduction: async (el) => {
    const rec = await getOne('production', el.dataset.id);
    if (!rec || rec.status !== 'elaborada') return;
    const ok = await ask({ title: 'Rechazar el preparado', message: `Se registrará el rechazo de ${rec.lot || rec.record_code} con fecha de hoy. No se podrá dispensar y pasará al apartado «Rechazadas». El stock consumido no se repone.`, confirmLabel: 'Rechazar', danger: true, signer: true });
    if (!ok) return;
    rec.status = 'rechazada';
    rec.status_changed_at = nowIso();
    rec.decision = 'rechazada';
    rec.decision_date = todayIso();
    rec.decision_by = ok;
    await save('production', rec, 'rechazar_elaboracion', `${rec.lot || rec.record_code}${ok !== state.profile.name ? ` (firma ${ok})` : ''}`);
    toast('Preparado rechazado. Se guarda en «Rechazadas» y sale de la lista de Elaborar.');
    await route();
  },
  assignLot: async (el) => {
    const rec = await getOne('production', el.dataset.id);
    if (!rec || rec.lot) return;
    if (!(await beforeLot())) return;
    const s = await loadSettings();
    const elaborated = rec.elaborated_date || String(rec.submitted_at || rec.updated_at || nowIso()).slice(0, 10);
    const used = new Set((await getAll('production')).map((x) => x.lot).filter(Boolean));
    let n = Number(s.lot.next) || 1;
    while (used.has(makeLot(s, n, elaborated))) n += 1;
    const lot = makeLot(s, n, elaborated);
    if (!(await ask({ title: 'Asignar lote', message: `Se asignará el lote ${lot}. No se descuenta stock, porque esta elaboración es anterior al control de stock.`, confirmLabel: 'Asignar' }))) return;
    rec.lot = lot; rec.lot_number = n; rec.elaborated_date = elaborated;
    const ns = { ...s, lot: { ...s.lot, next: n + 1 }, updated_at: nowIso() };
    await saveMany([['production', rec]], 'asignar_lote', `${lot} (${rec.record_code})`, [], { settings: ns });
    state.settings = ns;
    toast(`Lote ${lot} asignado.`);
    await route();
  },
});

// ------------------------------------------------------------------ etiquetas en PDF (RD 175/2001)
let pdfLibPromise = null;
function loadPdfLib() {
  if (!pdfLibPromise) {
    pdfLibPromise = new Promise((resolve, reject) => {
      if (window.PDFLib) { resolve(window.PDFLib); return; }
      const sc = document.createElement('script');
      sc.src = vendorUrl('pdf-lib/pdf-lib.min.js');
      sc.onload = () => resolve(window.PDFLib);
      sc.onerror = () => { pdfLibPromise = null; reject(new Error('no se pudo cargar el generador de PDF')); };
      document.head.append(sc);
    });
  }
  return pdfLibPromise;
}

/** Códigos nacionales que se pueden poner en la etiqueta: los de la fórmula más el de la elaboración. */
async function labelCns(p) {
  const f = p.formula_uuid ? await getOne('formula', p.formula_uuid) : null;
  const list = [...((f && f.national_codes) || [])];
  if (p.cn && p.cn.cn && !list.some((c) => c.cn === p.cn.cn)) list.unshift(p.cn);
  return list;
}
const CN_RE = /^\d{6}(\.\d)?$|^\d{7}$/;

async function viewLabel(id) {
  const p = await getOne('production', id);
  if (!p) return empty('Este registro no existe.', '');
  state.parent = `#elaboraciones--${p.uuid}`;
  state.label = null;
  const s = await loadSettings();
  const warn = [];
  if (!s.pharmacy.name || !s.pharmacy.address || !s.pharmacy.phone) warn.push('los datos de la farmacia (Ajustes)');
  if (!isDay(p.expiry_date)) warn.push('la fecha de caducidad');
  if (!str(p.storage)) warn.push('las condiciones de conservación');
  if (!str(p.route)) warn.push('la vía de administración');
  const n = prodCount(p);
  const perPage = s.label.layout === '2' ? 2 : 8;
  const copiesMax = Math.max(perPage, n);   // una etiqueta por envase: varias fórmulas pueden necesitar más de un folio
  const cns = await labelCns(p);
  // por defecto, el CN de la elaboración; si no tiene, el de la presentación con la misma cantidad
  const guess = p.cn ? p.cn.cn : ((cns.find((c) => presentationAmount(c.presentation) === eachAmount(p)) || {}).cn || '');
  const cnField = cns.length
    ? field('Código nacional', `<select name="cn"><option value="">Sin código nacional</option>${cns.map((c) => `<option value="${esc(c.cn)}"${c.cn === guess ? ' selected' : ''}>${esc(`${c.cn}${[c.presentation, c.concentration].filter(Boolean).length ? ` · ${[c.presentation, c.concentration].filter(Boolean).join(', ')}` : ''}`)}</option>`).join('')}</select>`,
      p.cn ? '' : 'Si eliges uno, se guarda también en la elaboración.')
    : field('Código nacional', text('cn', 'inputmode="numeric" maxlength="9" placeholder="Opcional"'), 'La fórmula no tiene códigos nacionales. Puedes escribirlo aquí.');
  if (!guess) warn.push('el código nacional (si la fórmula lo tiene)');
  return `<div class="panel">
      <div class="head-row"><h2 class="big">${esc(p.lot)}</h2>${pill('production', p.status)}</div>
      <p>${esc(p.formula_name)} · ${prodQty(p)}</p>
    </div>
    ${warn.length ? `<p class="msg warn">Falta ${esc(warn.join(', '))}. La etiqueta se puede generar, pero quedará incompleta.</p>` : ''}
    <form class="form" data-form="label" data-id="${esc(p.uuid)}" novalidate autocomplete="off">
      ${formMsg()}
      ${cnField}
      ${field('Paciente', text('patient', 'maxlength="120" autocomplete="off"'))}
      <div class="grid2">
        ${field('Prescriptor', text('prescriber', 'maxlength="120" autocomplete="off"'))}
        ${field('Nº de colegiado', text('collegiate', 'maxlength="30" autocomplete="off"'))}
      </div>
      <div class="grid2">
        ${field('Nº libro recetario', text('recetario_no', `value="${esc(p.recetario_no || '')}" maxlength="40"`))}
        ${field(n > 1 ? `Cantidad de cada envase (${esc(p.unit)})` : `Cantidad (${esc(p.unit)})`, decimal('qty', `value="${esc(inputNum(n > 1 ? eachAmount(p) : p.dispensed_qty ?? p.target_amount))}"`))}
      </div>
      ${field('Copias', `<select name="copies">${Array.from({ length: copiesMax }, (_, i) => i + 1).map((k) => `<option value="${k}"${k === n ? ' selected' : ''}>${k}</option>`).join('')}</select>`, `${n > 1 ? `Son ${n} fórmulas: una etiqueta para cada envase${n > perPage ? `, en ${Math.ceil(n / perPage)} folios` : ''}. ` : ''}Folio A4 con ${s.label.layout === '2' ? '2 etiquetas grandes' : '8 etiquetas'} para recortar. Se cambia en Ajustes.`)}
      <p class="hint">El paciente, el prescriptor y su nº de colegiado solo se usan para esta etiqueta: no se guardan en la app ni en las copias de seguridad.</p>
      <button class="btn block" type="submit">Generar etiqueta</button>
    </form>
    <div id="labelOut"></div>`;
}

const LAYOUTS = {
  8: { cols: 2, rows: 4, w: 92, h: 66, gx: 6, gy: 5, base: 7.2, title: 9.5 },
  2: { cols: 1, rows: 2, w: 190, h: 135, gx: 0, gy: 7, base: 11, title: 15 },
};
/** Genera el PDF de la etiqueta con los datos del RD 175/2001. */
async function buildLabelPdf(p, extra, s) {
  const { PDFDocument, StandardFonts, rgb } = await loadPdfLib();
  const doc = await PDFDocument.create();
  doc.setTitle(`Etiqueta ${p.lot}`);
  doc.setCreator('FARMA·LAB');
  doc.setProducer('FARMA·LAB');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const charset = new Set(font.getCharacterSet());
  const clean = (t) => [...String(t ?? '').replace(/\s+/g, ' ')].map((ch) => (charset.has(ch.codePointAt(0)) ? ch : '?')).join('').trim();
  const mm = (v) => (v * 72) / 25.4;
  const L = LAYOUTS[s.label.layout] || LAYOUTS[8];
  const mx = (210 - (L.cols * L.w + (L.cols - 1) * L.gx)) / 2;
  const my = (297 - (L.rows * L.h + (L.rows - 1) * L.gy)) / 2;

  const ph = s.pharmacy;
  const comps = (p.weighings || []).filter((w) => s.label.all_components || w.role === 'activo' || w.edo || edoMatch(w.ingredient));
  const factor = isNum(extra.qty) && p.target_amount > 0 ? extra.qty / p.target_amount : 1;
  const compText = comps.map((w) => `${w.ingredient} ${fmtNum(round6(w.theoretical * factor))} ${w.unit}`).join('; ');
  const hasOthers = (p.weighings || []).length > comps.length;
  const edos = (p.weighings || []).filter((w) => w.edo || edoMatch(w.ingredient)).map((w) => w.ingredient);
  const qty = isNum(extra.qty) ? extra.qty : p.target_amount;
  const blocks = [
    [bold, 1, clean(ph.name || 'Oficina de farmacia')],
    [font, 0.85, clean([ph.address, ph.phone ? `Tel. ${ph.phone}` : ''].filter(Boolean).join(' · '))],
    ph.pharmacist ? [font, 0.85, clean(`Farmacéutico: ${ph.pharmacist}`)] : null,
    ['gap'],
    [bold, L.title / L.base, clean(p.formula_name)],
    extra.cn ? [bold, 1, clean(`C.N. ${extra.cn.cn}`)] : null,
    [font, 1, clean(`Composición: ${compText}${hasOthers ? `; excipientes c.s.p. ${fmtNum(qty)} ${p.unit}` : ''}.`)],
    edos.length ? [font, 0.9, clean(`Excipientes de declaración obligatoria: ${edos.join(', ')}.`)] : null,
    [font, 1, clean([p.form && `Forma: ${p.form}`, p.route && `Vía: ${p.route}`, `Cantidad: ${fmtNum(qty)} ${p.unit}`].filter(Boolean).join(' · '))],
    [bold, 1, clean(`Lote: ${p.lot}${extra.recetario_no ? ` · Nº libro recetario: ${extra.recetario_no}` : ''}`)],
    [font, 1, clean(`Elaboración: ${fmtDay(p.elaborated_date)} · Caducidad: ${fmtDay(p.expiry_date)}`)],
    p.storage ? [font, 1, clean(`Conservación: ${p.storage}`)] : null,
    extra.prescriber || extra.collegiate ? [font, 1, clean(`Prescriptor: ${extra.prescriber || '—'}${extra.collegiate ? ` · Nº col. ${extra.collegiate}` : ''}`)] : null,
    extra.patient ? [font, 1, clean(`Paciente: ${extra.patient}`)] : null,
    ['gap'],
    [bold, 1, 'Manténgase fuera del alcance de los niños.'],
  ].filter(Boolean);

  const pad = mm(3);
  const boxW = mm(L.w) - 2 * pad;
  const boxH = mm(L.h) - 2 * pad;
  const wrap = (f, size, t) => {
    const words = t.split(' '); const out = []; let line = '';
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (f.widthOfTextAtSize(next, size) <= boxW || !line) line = next; else { out.push(line); line = w; }
    }
    if (line) out.push(line);
    return out;
  };
  let size = L.base;
  let laid;
  for (; size >= 4.5; size -= 0.25) {
    laid = []; let h = 0;
    for (const b of blocks) {
      if (b[0] === 'gap') { h += size * 0.5; laid.push({ gap: size * 0.5 }); continue; }
      const [f, k, t] = b;
      const fs = size * k;
      for (const ln of wrap(f, fs, t)) { laid.push({ f, fs, t: ln }); h += fs * 1.22; }
    }
    if (h <= boxH) break;
  }
  const dash = { thickness: 0.5, color: rgb(0.55, 0.55, 0.55), dashArray: [3, 3] };
  const perPage = L.cols * L.rows;
  const copies = Math.max(1, Math.min(extra.copies, Math.max(perPage, MAX_COUNT)));   // pasado un folio, sigue en otro
  let page = null;
  for (let i = 0; i < copies; i += 1) {
    const k = i % perPage;
    if (k === 0) page = doc.addPage([mm(210), mm(297)]);
    const col = k % L.cols; const row = Math.floor(k / L.cols);
    const x0 = mm(mx + col * (L.w + L.gx));
    const yTop = mm(297 - my - row * (L.h + L.gy));
    const x1 = x0 + mm(L.w); const yBot = yTop - mm(L.h);
    page.drawLine({ start: { x: x0, y: yTop }, end: { x: x1, y: yTop }, ...dash });
    page.drawLine({ start: { x: x0, y: yBot }, end: { x: x1, y: yBot }, ...dash });
    page.drawLine({ start: { x: x0, y: yTop }, end: { x: x0, y: yBot }, ...dash });
    page.drawLine({ start: { x: x1, y: yTop }, end: { x: x1, y: yBot }, ...dash });
    let y = yTop - pad;
    for (const l of laid) {
      if (l.gap) { y -= l.gap; continue; }
      y -= l.fs * 1.22;
      page.drawText(l.t, { x: x0 + pad, y: y + l.fs * 0.22, size: l.fs, font: l.f, color: rgb(0, 0, 0) });
    }
  }
  return new Blob([await doc.save()], { type: 'application/pdf' });
}

Object.assign(FORMS, {
  async label(form) {
    const p = await getOne('production', form.dataset.id);
    if (!p || !p.lot) throw new InputError('Esta elaboración aún no tiene lote.');
    const s = await loadSettings();
    const d = formData(form);
    const extra = {
      patient: str(d.patient).slice(0, 120), prescriber: str(d.prescriber).slice(0, 120), collegiate: str(d.collegiate).slice(0, 30),
      recetario_no: str(d.recetario_no).slice(0, 40), qty: parseNum(d.qty, 'Cantidad'), copies: Math.max(1, Number(d.copies) || 1),
      cn: null,
    };
    const cnCode = str(d.cn).replace(/\s+/g, '');
    if (cnCode) {
      if (!CN_RE.test(cnCode)) throw new InputError('El código nacional debe tener 6 cifras (o 6 cifras y su dígito de control).');
      extra.cn = (await labelCns(p)).find((c) => c.cn === cnCode) || { cn: cnCode, presentation: '', concentration: '' };
    }
    const blob = await buildLabelPdf(p, extra, s);
    const name = `etiqueta-${p.lot}.pdf`;
    state.label = { blob, name };
    const changes = [];
    if (extra.recetario_no && !p.recetario_no) { p.recetario_no = extra.recetario_no; changes.push(`nº libro recetario ${p.recetario_no}`); }
    if (extra.cn && !p.cn) { p.cn = { cn: extra.cn.cn, presentation: extra.cn.presentation || '', concentration: extra.cn.concentration || '' }; p.cn.name = await cnNameFor(p.cn, p.formula_name); changes.push(`código nacional ${p.cn.cn}`); }
    if (changes.length) await save('production', p, 'actualizar_pesadas', `${p.lot}: ${changes.join(', ')}`);
    await logOnly('etiqueta_generada', `${p.lot} (${extra.copies} ${extra.copies === 1 ? 'copia' : 'copias'})`);
    const canShare = navigator.canShare && navigator.canShare({ files: [new File([blob], name, { type: 'application/pdf' })] });
    const out = $('#labelOut');
    out.innerHTML = `<section><h2>Etiqueta lista</h2>
      <div class="actions"><button class="btn" data-act="downloadLabel">Descargar PDF</button>${canShare ? '<button class="btn secondary" data-act="shareLabel">Compartir o imprimir</button>' : ''}</div>
      <p class="hint">Imprímela al 100 % (tamaño real) y recorta por las líneas discontinuas.</p>
      <div id="docview" class="docview spaced"><p class="hint">Preparando la vista previa...</p></div></section>`;
    renderDocument($('#docview'));
    out.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
});
Object.assign(ACTIONS, {
  downloadLabel: () => {
    if (!state.label) return;
    if (PREVIEW) { toast('En la vista previa no se pueden descargar archivos.'); return; }
    downloadBlob(state.label.blob, state.label.name);
    toast(`Guardada en Descargas: ${state.label.name}`);
  },
  shareLabel: async () => {
    if (!state.label) return;
    try {
      await navigator.share({ files: [new File([state.label.blob], state.label.name, { type: 'application/pdf' })], title: state.label.name });
    } catch (err) {
      if (!err || err.name !== 'AbortError') toast('No se pudo compartir. Usa «Descargar PDF».');
    }
  },
});

// Casillas necesarias para la ficha de registro (ficha 2), en rojo en la guía.
NEEDED.guide = {
  goal: 'generar la ficha de registro (ficha 2)',
  when: (f) => f.dataset.status !== 'rechazada',
  after: (f) => (f.dataset.status === 'en_proceso' ? 'El lote y la fecha de elaboración se ponen al marcarla como elaborada.' : ''),
  fields: (f) => {
    const status = f.dataset.status;
    const out = [...$$('[data-weigh-actual]', f), ...$$('[data-weigh-lot]', f)];
    const packs = $$('select[name="pack_uuid"]', f);
    const incl = $$('input[name="pack_incl"]', f);
    if (packs.length || incl.length) {
      const chosen = [...packs, ...incl].filter(isFilled);
      out.push(chosen.length ? [chosen, true] : [[packs[0], ...incl].filter(Boolean), false]);
    }
    if (f.dataset.pnts === '0') out.push('method_notes');
    const staff = $('[data-staff]', f);
    if (staff) out.push([staff, $$('input[name="staff_pharmacist"]', f).some(isFilled)]);
    const eq = $('[data-equipment]', f);
    if (eq) out.push([eq, $$('input[name="equipment"]', f).some(isFilled) || isFilled(f.elements.equipment_other)]);
    const rows = $$('[data-rows="qc"] [data-comp]', f);
    const done = rows.filter((r) => str($('[name="qc_result"]', r).value));
    if (done.length) done.forEach((r) => out.push($('[name="qc_ok"]', r)));
    else if (rows.length) out.push($('[name="qc_result"]', rows[0]), $('[name="qc_ok"]', rows[0]));
    out.push('qc_by');
    if (status !== 'en_proceso') out.push('elaborated_date');
    if (status !== 'en_proceso' || f.dataset.validity === undefined) out.push('expiry_date');
    out.push('storage');
    if (f.elements.decision) out.push('decision');
    if (status === 'dispensada') out.push('recetario_no', 'dispensed_date', 'dispensed_qty');
    return out;
  },
};

// Eliminar una elaboración en proceso (si finalmente no se elabora): pasa a la papelera. Las ya elaboradas se rechazan.
DELETE_CHECKS.production = async (p) => {
  if (p.status !== 'en_proceso') {
    return { block: 'Solo se puede eliminar una elaboración en proceso. Si ya está elaborada, recházala para que quede en el registro.' };
  }
  const receta = (await docsOf(p.uuid)).some((d) => d.kind === 'receta');
  return { message: `Todavía no tiene lote ni se ha descontado stock.${receta ? ' La receta adjunta se queda con ella en la papelera, solo en este dispositivo; si la borras del todo, se borra también.' : ''}` };
};
