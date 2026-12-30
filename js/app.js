/* =====================================================================
   CONFIGURACIÓN SUPABASE
   ===================================================================== */
const SUPABASE_URL = "https://dhxewgotxnxsekoreocl.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRoeGV3Z290eG54c2Vrb3Jlb2NsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU4NTA0OTQsImV4cCI6MjEwMTQyNjQ5NH0.TzzaKExvPCnrItS0HwHwIoQVYqEWCL-oYlUR4Cut91Y";

const sb = (SUPABASE_URL && SUPABASE_KEY) ? supabase.createClient(SUPABASE_URL, SUPABASE_KEY) : null;
const CACHE = 'bodega:cache', SESION = 'bodega:usuario';
const UBIC_BASE = ['REC-01','TALLER ZAPOTAL','TRI-01','DSM-01','DSM-02','CMP-01','SCR-01','A20','A23','E7','E22','G17','S2'];

/* ── ROLES: 'admin' | 'supervisor' | 'operador' ── */
const ROL = { ADMIN:'admin', SUP:'supervisor', OP:'operador', CCNBM:'ccn_bm' };
const ADMIN_ID = 'USR-ixel-flores';  // fallback mientras el campo rol esté en BD

let D = { nucleos:[], partes:[], movs:[], usuarios:[], categorias:[], ciclicos:[], config:{}, referencias:[] };
let tab = 'nucleos', filtro = '', USUARIO = null, fotoPend = null;
let confirmCallback = null;

/* ── CONTEO CÍCLICO — estado de la sesión activa en este dispositivo ── */
let cicloActivo = null;         // id de la sesión (D.ciclicos) que se está contando ahora
let cicloIrregularidad = null;  // { codigo, ubicActual } pendiente de corregir/reportar
let cicloUltimo = null;         // último resultado escaneado, para feedback inmediato
let cicloPrefijoNucleo = 'TR';  // 'TR' | 'DF' — prefijo activo al contar núcleos
let cicloDetalle = null;        // id de la sesión (D.ciclicos) que se está viendo en detalle

/* ── EDICIÓN MASIVA — estado de la herramienta en este dispositivo ── */
let masTab = 'campos';          // 'campos' | 'consignacion'
let masModoCampos = 'filtro';   // 'filtro' | 'lista'
let masModoConsig = 'filtro';   // 'filtro' | 'lista'
let masPreviewCampos = null;    // resultado de "Buscar"/"Previsualizar" en Editar campos
let masPreviewConsig = null;    // resultado de "Buscar"/"Previsualizar" en Enviar a consignación

/* ── PIVOT DE INVENTARIO ── */
let pivotCategoria = 'diferencial'; // 'diferencial' | 'transmision' | 'partes'
let pivotColapsados = new Set();    // índices de grupos de nivel 1 colapsados
let pivotUltimosGrupos = [];        // último resultado calculado, para el toggle de colapsar

/* ── CONSIGNACIÓN — helpers ── */
function semanaKey(fechaStr){
  /* Devuelve "YYYY-Www" de la fecha dada, o de hoy si no hay fecha */
  const d = fechaStr ? new Date(fechaStr.length===10 ? fechaStr+'T00:00:00' : fechaStr) : new Date();
  const jan4 = new Date(d.getFullYear(), 0, 4);
  const startOfWeek1 = new Date(jan4);
  startOfWeek1.setDate(jan4.getDate() - (jan4.getDay()||7) + 1);
  const weekNum = Math.ceil(((d - startOfWeek1) / 86400000 + 1) / 7);
  return `${d.getFullYear()}-W${String(weekNum).padStart(2,'0')}`;
}
function semanaLabel(key){
  /* "2026-W34" → "Semana 34 — 2026" */
  const [yr, wStr] = key.split('-W');
  return `Semana ${wStr} · ${yr}`;
}
function enConsignacion(item){
  return item.consig && item.consig.activo;
}

/* ── % que representa el costo de re-manufactura sobre el precio de venta ──
   < 40% verde · 40–65% amarillo · > 65% rojo */
function pctRemfg(costo, precioVenta){
  const c = Number(costo)||0, p = Number(precioVenta)||0;
  if(!c || !p) return null;
  return (c/p)*100;
}
function pctRemfgColor(pct){
  if(pct>65) return '#7A1A12';   // rojo (mismo tono que edad-rojo)
  if(pct>=40) return '#7A6000';  // amarillo/ámbar (mismo tono que edad-amarillo)
  return '#1E6B35';              // verde (mismo tono que edad-verde)
}

/* ── CATEGORÍA ABC (semáforo) ──
   Clave por la que se agrupan y categorizan los artículos:
   - Núcleos: por marca + modelo.
   - Partes: por el valor de la característica cuyo NOMBRE empieza con
     "#" (el "# parte" / "# tapa de cilindro" / etc. que ya usa la app
     como número de parte). Si ninguna característica tiene ese nombre,
     pero la primera (Car1) tiene valor y su nombre quedó genérico —
     "CARACTERÍSTICA 1" o vacío, el que deja el formulario cuando no se
     personaliza — se asume igual que ahí vive el código: evita que un
     dato mal etiquetado rompa el agrupamiento y las referencias
     cruzadas. Si no hay ninguna de las dos (p. ej. Coplín y
     Corona-Piñón, que usan Ratio/N° Corona en vez de "# algo" y nunca
     quedan con nombre genérico), se agrupan por tipo de pieza completo. */
function esNombreGenericoCar(nombre){
  const n = mayus(String(nombre||'').trim());
  return !n || /^CARACTER[IÍ]STICA\s*\d*$/.test(n);
}
function codigoDeItem(item){
  const cars = item.cars||[];
  const conCodigo = cars.find(c=>c.n && mayus(c.n).trim().startsWith('#') && c.v);
  if(conCodigo) return conCodigo.v;
  const car1 = cars[0];
  if(car1 && car1.v && esNombreGenericoCar(car1.n)) return car1.v;
  return null;
}
function claveCategoria(item, esNucleo){
  if(esNucleo) return 'N:' + mayus(`${item.marca||''} ${item.modelo||''}`.trim());
  const codigo = codigoDeItem(item);
  return 'P:' + mayus(String(codigo || item.tipo || 'SIN TIPO').trim());
}
function mapaCategorias(){
  return new Map(D.categorias.map(c=>[c.id, c.categoria]));
}
async function guardarCategoria(clave, letra){
  if(!esSup()) return;
  const actual = D.categorias.find(c=>c.id===clave);
  const cat = { id:clave, categoria:letra, actualizadoPor:USUARIO?USUARIO.nombre:'', fecha:hoy() };
  if(actual) Object.assign(actual, cat); else D.categorias.push(cat);
  await persistir('categoria', cat);
  render();
}
function badgeCategoria(clave, mapa){
  const cat = mapa.get(clave);
  if(!cat) return '';
  const claseColor = cat==='A'?'cat-a':cat==='B'?'cat-b':'cat-c';
  return `<span class="cat-badge ${claseColor}" title="Categoría ${cat}">${cat}</span>`;
}

/* ── REFERENCIAS CRUZADAS (grupos de equivalencia entre # códigos de partes) ──
   Cada fila de D.referencias es { id: clave (ej. "P:U-20840"), grupo: 'G-...' }.
   Dos claves "equivalentes" comparten el mismo grupo; no hay una "principal":
   cualquiera de los códigos del grupo encuentra a los demás. Se consulta en
   vivo (no se copia nada dentro de cada parte), así que corregir un grupo
   actualiza automáticamente a todas las partes con esos códigos. */
function grupoDeCodigo(clave){
  const r = D.referencias.find(x=>x.id===clave);
  return r ? r.grupo : null;
}
function codigosDelGrupo(grupoId){
  return D.referencias.filter(r=>r.grupo===grupoId).map(r=>r.id);
}
function referenciasDeCodigo(clave){
  const g = grupoDeCodigo(clave);
  if(!g) return [];
  return codigosDelGrupo(g).filter(c=>c!==clave);
}
/* Para mostrar: quita el prefijo interno "P:" y deja solo el código. */
function mostrarCodigo(clave){ return String(clave||'').replace(/^P:/,''); }
/* Vincula dos claves al mismo grupo. Si alguna ya pertenecía a un grupo
   distinto, se fusionan ambos grupos en uno solo. Solo supervisor/admin. */
async function vincularCodigos(claveA, claveB){
  if(!esSup() || !claveA || !claveB || claveA===claveB) return;
  const gA = grupoDeCodigo(claveA), gB = grupoDeCodigo(claveB);
  const grupo = gA || gB || ('G-'+Date.now()+'-'+Math.floor(Math.random()*9999));
  if(gA && gB && gA!==gB){
    for(const rec of D.referencias.filter(r=>r.grupo===gB)){
      rec.grupo = grupo;
      await persistir('referencia', rec);
    }
  }
  for(const clave of [claveA, claveB]){
    let rec = D.referencias.find(r=>r.id===clave);
    if(!rec){ rec = { id:clave, grupo, fecha:hoy(), actualizadoPor:USUARIO?USUARIO.nombre:'' }; D.referencias.push(rec); }
    else if(rec.grupo!==grupo){ rec.grupo = grupo; }
    await persistir('referencia', rec);
  }
  render();
}
/* Saca una clave de su grupo (no borra las partes, solo el vínculo). */
async function desvincularCodigo(clave){
  if(!esSup()) return;
  const idx = D.referencias.findIndex(r=>r.id===clave);
  if(idx<0) return;
  D.referencias.splice(idx,1);
  await eliminar(clave);
  render();
}
function idSeguro(s){ return String(s||'').replace(/[^a-zA-Z0-9_]/g,'_'); }
function vincularDesdeInput(claveActual, inputId){
  const el = $('#'+inputId); if(!el) return;
  const texto = mayus(el.value.trim());
  if(!texto) return;
  el.value = '';
  vincularCodigos(claveActual, 'P:'+texto);
}

let consVista = 'todo'; // 'todo' | 'semanas'


/* ── FILTROS STATE ── */
let F = {
  tipo: '',      // 'Transmisión' | 'Diferencial'
  posicion: '',  // 'Delantero' | 'Trasero'
  marca: '',     // 'MERITOR'|'EATON'|'INTERNATIONAL'|'MACK'
  modelo: '',    // texto libre por modelo de núcleo
  parteTipo: '', // texto libre por tipo de pieza
  car1: '', car2: '', car3: '',
  edad: '',      // ''|'<3m'|'3-6m'|'6-12m'|'>1a'
  estado: ''     // ''|'disponible'|'vendido' — Núcleos, Partes, Pivot y Consignación
};

/* ── DISPONIBLE / VENDIDO — compartido entre Núcleos, Partes, Pivot y
   Consignación, para no repetir la lista de zonas "vendidas" de núcleo
   en cada pantalla. */
const NUCLEO_ZONAS_VENDIDO = ['Vendido - Re-manufactura','Vendido - Consignación'];
function nucleoVendido(n){ return NUCLEO_ZONAS_VENDIDO.includes(n.zona); }
function parteVendida(p){ return p.venta === 'Vendido'; }

/* ── ORDEN — aplica a las listas de todas las pestañas ── */
let orden = { campo:'correlativo', dir:'desc' }; // campo: 'fecha'|'alfabetico'|'correlativo'

/* Ejecuta fn como mucho una vez cada `ms` tras la última llamada — evita
   re-renderizar la lista completa en cada tecla mientras el usuario escribe. */
function debounce(fn, ms){
  let t;
  return (...args)=>{ clearTimeout(t); t=setTimeout(()=>fn(...args), ms); };
}
/* renderVista() se define más abajo; como es function declaration queda
   disponible desde ya (hoisting). */
const renderVistaDebounced = debounce(()=>renderVista(), 150);
/* Igual, pero también repinta la barra de filtros (para que el botón
   "Limpiar filtros" aparezca/desaparezca al escribir en el buscador
   principal, que vive fuera de #filtros-wrap y no le pasa nada al
   reconstruirla). */
const renderTrasBusquedaDebounced = debounce(()=>{ renderFiltros(); renderVista(); }, 150);

/* ── PAGINACIÓN de la pestaña Partes ──
   Es la pestaña con más registros (creciendo hacia miles), así que la
   lista se muestra por páginas en vez de renderizar todo de una vez. */
const PARTES_POR_PAGINA = 150;
let partesLimite = PARTES_POR_PAGINA;
function cargarMasPartes(){ partesLimite += PARTES_POR_PAGINA; renderVista(); }

/* ── ANTIGÜEDAD — helpers ── */
const EDAD_RANGOS = [
  { key:'<3m',   label:'< 3 meses',  dias:[0,   89],  cls:'edad-verde'    },
  { key:'3-6m',  label:'3–6 meses',  dias:[90,  179], cls:'edad-amarillo' },
  { key:'6-12m', label:'6–12 meses', dias:[180, 364], cls:'edad-naranja'  },
  { key:'>1a',   label:'> 1 año',    dias:[365, Infinity], cls:'edad-rojo' }
];

function diasDesde(fechaStr){
  if(!fechaStr) return 0;
  const f = new Date(fechaStr + (fechaStr.length===10 ? 'T00:00:00' : ''));
  return Math.floor((Date.now() - f.getTime()) / 86400000);
}

function edadInfo(fechaStr){
  const d = diasDesde(fechaStr);
  return EDAD_RANGOS.find(r => d >= r.dias[0] && d <= r.dias[1])
      || EDAD_RANGOS[EDAD_RANGOS.length-1];
}

function edadBadge(fechaStr){
  if(!fechaStr) return '';
  const d = diasDesde(fechaStr);
  const info = edadInfo(fechaStr);
  const txt = d < 30  ? `${d}d`
             : d < 365 ? `${Math.floor(d/30)}m`
             : `${(d/365).toFixed(1)}a`;
  return `<span class="edad-badge ${info.cls}" title="${d} días en inventario">⏱ ${txt}</span>`;
}

/* Mapa de marcas cabeza → submarcas que incluye */
const MARCAS_MAPA = {
  'MERITOR':      ['MERITOR','ROCKWELL'],
  'EATON':        ['EATON','DANA','SPICER','FULLER','PFIZER'],
  'INTERNATIONAL':['INTERNATIONAL'],
  'MACK':         ['MACK']
};
const MARCAS_CABEZA = Object.keys(MARCAS_MAPA);

/* Lista maestra de modelos compatibles (ampliable por el usuario) */
let MODELOS_LISTA = JSON.parse(localStorage.getItem('bodega:modelos') || '[]');
if(!MODELOS_LISTA.length) MODELOS_LISTA = [
  'KENWORTH T800','KENWORTH T600','PETERBILT 379','PETERBILT 389',
  'FREIGHTLINER FLD','FREIGHTLINER CASCADIA','INTERNATIONAL 9400',
  'VOLVO VNL','MACK CH613','WESTERN STAR 4900'
];

const SOLO_VER = new URLSearchParams(location.search).has('ver');
const $ = s => document.querySelector(s);
const esc = s => String(s??'').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const mayus = s => String(s??'').toUpperCase();
/* Formato de moneda fijo (coma para miles, punto para decimales — 12,523.00)
   sin depender del idioma configurado en el navegador de cada dispositivo. */
const formatoMoneda = n => Number(n||0).toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2});
/* Fecha/hora actual como string para datetime-local */
const ahoraLocal = () => {
  const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0,16);
};
const hoy = () => new Date().toISOString().slice(0,10);
const dot = c => $('#syncdot').style.background = c;

/* ── SUGERENCIAS DE CARACTERÍSTICAS ── */
const SUG = {
  'Transmisión':   ['VELOCIDADES','DIRECTA / OVERDRIVE','TOMA DE FUERZA','BOMBA / ENFRIADOR','TIPO DE YUGO'],
  'Diferencial':   ['RELACIÓN','DIENTES DE CORONA','DIENTES DE PIÑÓN','POSICIÓN (DEL/TRAS)','BLOQUEO'],
  'Coplín':        ['TH (DIENTES)','CRUZ (LARGO)','PISTA (DIÁMETRO)','MODELOS COMPATIBLES',''],
  'Corona-Piñón':  ['RATIO','N° CORONA','N° PIÑÓN','MODELOS COMPATIBLES',''],
  'Eje Principal (Mainshaft)':['LARGO','DIÁMETRO','ESTRÍAS','CUÑERO','N° DE REFERENCIA'],
  'Eje Contramarcha (Countershaft)':['LARGO','DIÁMETRO','DIENTES ENGRANE MANDO','TIPO (HELICOIDAL/RECTO)','N° DE REFERENCIA'],
  'Eje de Entrada (Input Shaft)':['LARGO','DIÁMETRO','ESTRÍAS','TIPO (PULL/PUSH)','N° DE REFERENCIA'],
  'Engrane':       ['N° DE DIENTES','DIÁMETRO','ESPESOR','ESTRÍAS INTERNAS','POSICIÓN (1RA, 2DA…)'],
  'Portadiferencial':['RELACIÓN','MARCA','MODELO','ESTRÍAS PIÑÓN','ESTADO DE CORONAS'],
  'Rodamiento':    ['N° DE REFERENCIA','DIÁMETRO INTERNO','DIÁMETRO EXTERNO','ESPESOR','MARCA'],
  _def:['# PARTE','CARACTERÍSTICA 2','CARACTERÍSTICA 3','CARACTERÍSTICA 4','CARACTERÍSTICA 5']
};

/* =====================================================================
   UTILIDADES — rol
   ===================================================================== */
const rolUsuario = () => {
  if(!USUARIO) return ROL.OP;
  /* Prioridad 1: campo rol en base de datos (después del UPDATE en Supabase) */
  if(USUARIO.rol) return USUARIO.rol;
  /* Prioridad 2: fallback por ID para compatibilidad antes del UPDATE */
  if(USUARIO.id === ADMIN_ID) return ROL.ADMIN;
  return ROL.OP;
};
const esAdmin   = () => rolUsuario() === ROL.ADMIN;
const esSup     = () => esAdmin() || rolUsuario() === ROL.SUP;
const puedeElim = () => esSup();
/* CCN BM: rol de acceso muy acotado — solo "Datos Re-Mfg" en Re-Mfg,
   "Marcar vendido" en Consignación, exportar en Resumen y categorizar
   en Categ. Ve el resto de las pestañas, pero sin botones de acción. */
const esCCNBM = () => rolUsuario() === ROL.CCNBM;
/* Sin botones de acción / sin FAB en Núcleos y Partes (solo lectura) */
const soloAccionesLimitadas = () => SOLO_VER || esCCNBM();
const puedeExportar    = () => esSup() || esCCNBM();
const puedeCategorizar = () => esSup() || esCCNBM();
/* Conteo cíclico: solo operadores y admin (ni supervisor ni CCN BM) */
const puedeCiclico     = () => !SOLO_VER && (esAdmin() || rolUsuario()===ROL.OP);
/* Edición masiva: solo supervisor y admin */
const puedeEdicionMasiva = () => esSup();

/* =====================================================================
   PÁGINAS DE NAVEGACIÓN — agrupan varias pestañas bajo un solo botón de
   la barra inferior, para que no quede sobrecargada. Cada pestaña
   (tab) sigue siendo la misma de siempre; esto solo cambia cómo se
   llega a ella.
   ===================================================================== */
const PAGINAS = {
  inventario: { label:'Inventario', icon:'📦', tabs:['nucleos','partes','pivot','resumen'] },
  traslados:  { label:'Traslados',  icon:'🚚', tabs:['remfg','cons','movs'] },
  funciones:  { label:'Funciones',  icon:'🛠', tabs:['categorias','ciclico','masiva'] }
};
/* Si una pestaña requiere un rol concreto para verse, se decide aquí —
   un solo lugar, en vez de repartir la lógica entre nav y renderVista(). */
function tabVisible(t){
  if(t==='categorias') return puedeCategorizar();
  if(t==='ciclico')    return puedeCiclico();
  if(t==='masiva')     return puedeEdicionMasiva();
  return true;
}
function paginaVisible(key){ return PAGINAS[key].tabs.some(tabVisible); }
function paginaDeTab(t){ return Object.keys(PAGINAS).find(k=>PAGINAS[k].tabs.includes(t)) || 'inventario'; }

/* =====================================================================
   USUARIOS
   ===================================================================== */
function sesion(){ try{ return JSON.parse(localStorage.getItem(SESION)); }catch(e){ return null; } }
function pintarUsuario(){
  const lbl = SOLO_VER ? '👁 SOLO LECTURA' : ('👤 ' + (USUARIO ? USUARIO.nombre.toUpperCase() : '—'));
  $('#usuario-chip').textContent = lbl;
  const navFun = $('#nav-funciones');
  if(navFun) navFun.style.display = paginaVisible('funciones') ? '' : 'none';
}
function pedirUsuario(){
  if(SOLO_VER) return;
  const caja = $('#login-caja');
  caja.innerHTML = `<h2>¿Quién trabaja?</h2>
    <p>Todo lo que registres quedará firmado con tu nombre en la trazabilidad.</p>
    ${D.usuarios.map(u=>{
      const r = u.rol || (u.id===ADMIN_ID ? 'admin' : 'operador');
      const rc = r==='admin'?'rol-admin':r==='supervisor'?'rol-sup':r==='ccn_bm'?'rol-ccnbm':'rol-op';
      const rl = r==='admin'?'ADMIN':r==='supervisor'?'SUPERVISOR':r==='ccn_bm'?'CCN BM':'OPERADOR';
      return `<button class="ubtn" onclick="entrar('${esc(u.id)}')">
        <span class="ini">${esc(u.nombre.charAt(0).toUpperCase())}</span>${esc(u.nombre)}
        <span class="rol-chip ${rc}">${rl}</span></button>`;
    }).join('')}
    <button class="ubtn" style="border:2px dashed #4A4F55;background:transparent" onclick="location.search='ver'">👁 Entrar solo para ver</button>`;
  $('#login').classList.add('abierto');
}
function formUsuario(){
  if(!esAdmin() && D.usuarios.length>0){ alert('Solo el administrador puede crear usuarios.'); return; }
  $('#login-caja').innerHTML = `<h2>Usuario nuevo</h2>
    <label>Nombre</label><input id="u-nombre" placeholder="Ej: Juan Pérez" style="text-transform:uppercase">
    <label>PIN de 4 números</label><input id="u-pin" type="tel" inputmode="numeric" maxlength="4" placeholder="Ej: 2580">
    <label>Rol</label>
    <select id="u-rol">
      <option value="operador">OPERADOR — captura y edición</option>
      <option value="ccn_bm">CCN BM — Datos Re-Mfg, marcar vendido, exportar y categorizar</option>
      <option value="supervisor">SUPERVISOR — puede eliminar registros</option>
      <option value="admin">ADMIN — control total</option>
    </select>
    <button class="guardar" onclick="crearUsuario()">Crear usuario</button>
    <button class="ubtn" style="margin-top:10px" onclick="esAdmin()?cambiarUsuario():pedirUsuario()">← Volver</button>`;
}
async function crearUsuario(){
  if(!esAdmin() && D.usuarios.length>0){ alert('Solo el administrador puede crear usuarios.'); return; }
  const nombre = mayus($('#u-nombre').value.trim()), pin = $('#u-pin').value.trim();
  const rol = $('#u-rol').value;
  if(!nombre || pin.length!==4){ alert('Escribe el nombre y un PIN de 4 números.'); return; }
  const u = { id:'USR-'+nombre.toLowerCase().replace(/[^a-z0-9]/g,'-'), nombre, pin, rol };
  if(D.usuarios.some(x=>x.id===u.id)){ alert('Ya existe un usuario con ese nombre.'); return; }
  D.usuarios.push(u); await persistir('usuario', u);
  if(esAdmin()){
    $('#login').classList.remove('abierto');
    alert('Usuario "'+nombre+'" creado ✓. Rol: '+rol.toUpperCase());
    return;
  }
  USUARIO = u; localStorage.setItem(SESION, JSON.stringify(u));
  $('#login').classList.remove('abierto'); pintarUsuario(); render();
}
function entrar(id){
  const u = D.usuarios.find(x=>x.id===id); if(!u) return;
  const pin = prompt('PIN de ' + u.nombre + ':');
  if(pin !== u.pin){ alert('PIN incorrecto.'); return; }
  USUARIO = u; localStorage.setItem(SESION, JSON.stringify(u));
  $('#login').classList.remove('abierto'); pintarUsuario(); render();
}
function cambiarUsuario(){
  if(SOLO_VER){ if(confirm('¿Salir del modo solo lectura para trabajar con usuario?')) location.search=''; return; }
  if(esAdmin()){
    $('#login-caja').innerHTML = `<h2>Administración</h2>
      <p>Hola ${esc(USUARIO.nombre)} — eres administrador.</p>
      <button class="ubtn" onclick="formUsuario()">＋ Crear usuario nuevo</button>
      <button class="ubtn" onclick="formGestionUsuarios()">👥 Gestionar usuarios</button>
      <button class="ubtn" onclick="salirUsuario()">Cambiar de usuario</button>
      <button class="ubtn" style="margin-top:10px;border:2px dashed #4A4F55;background:transparent" onclick="$('#login').classList.remove('abierto')">← Volver a la app</button>`;
    $('#login').classList.add('abierto'); return;
  }
  salirUsuario();
}
function formGestionUsuarios(){
  const filas = D.usuarios.filter(u=>u.id!==ADMIN_ID).map(u=>{
    const r = u.rol||'operador';
    return `<div style="background:#31363D;border-radius:8px;padding:10px 12px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center">
      <div><b style="color:#fff">${esc(u.nombre)}</b><br><span style="font-size:12px;color:#9AA0A8">${r==='ccn_bm'?'CCN BM':r.toUpperCase()}</span></div>
      <button onclick="cambiarRolUsuario('${esc(u.id)}')" style="background:#4A4F55;color:#fff;border:none;border-radius:6px;padding:6px 10px;cursor:pointer;font-size:12px">Cambiar rol</button>
    </div>`;
  }).join('');
  $('#login-caja').innerHTML = `<h2>Gestionar usuarios</h2>
    ${filas || '<p>No hay usuarios adicionales.</p>'}
    <button class="ubtn" style="margin-top:10px" onclick="cambiarUsuario()">← Volver</button>`;
}
function cambiarRolUsuario(id){
  const u = D.usuarios.find(x=>x.id===id); if(!u) return;
  const nuevoRol = prompt(`Rol actual de ${u.nombre}: ${u.rol||'operador'}\n\nEscribe el nuevo rol:\n  operador\n  ccn_bm\n  supervisor\n  admin`);
  if(!nuevoRol || !['operador','ccn_bm','supervisor','admin'].includes(nuevoRol.toLowerCase())) return;
  u.rol = nuevoRol.toLowerCase(); persistir('usuario', u);
  alert(`Rol de ${u.nombre} actualizado a: ${u.rol==='ccn_bm'?'CCN BM':u.rol.toUpperCase()}`);
  formGestionUsuarios();
}
function salirUsuario(){ USUARIO = null; localStorage.removeItem(SESION); pintarUsuario(); pedirUsuario(); }

/* =====================================================================
   CONFIRMACIÓN DE BORRADO (reemplaza confirm() nativo para borrados)
   ===================================================================== */
function pedirConfirm(titulo, msg, cb){
  $('#confirm-titulo').textContent = titulo;
  $('#confirm-msg').textContent = msg;
  confirmCallback = cb;
  $('#confirm-overlay').classList.add('abierto');
}
function cerrarConfirm(){
  $('#confirm-overlay').classList.remove('abierto');
  confirmCallback = null;
}
function ejecutarConfirm(){
  const cb = confirmCallback;
  cerrarConfirm();
  if(cb) cb();
}

/* =====================================================================
   ALMACENAMIENTO
   ===================================================================== */
function cacheLocal(){ try{ localStorage.setItem(CACHE, JSON.stringify(D)); }catch(e){
  alert('Almacenamiento lleno. Configura Supabase para espacio ilimitado.'); } }
function leerCacheLocal(){ try{ const v = localStorage.getItem(CACHE); if(v) D = Object.assign(D, JSON.parse(v)); }catch(e){} }
function guardarModelosLocal(){ localStorage.setItem('bodega:modelos', JSON.stringify(MODELOS_LISTA)); }

async function cargar(mostrar=true){
  $('#modo').textContent = sb ? '· BASE COMPARTIDA' : '· SOLO ESTE DISPOSITIVO';
  leerCacheLocal();
  USUARIO = sesion(); pintarUsuario();
  if(mostrar) render(); pintarUbic();
  if(!sb){ dot('#3FBF6A'); if(!USUARIO) pedirUsuario(); return; }
  dot('#E8A400');
  try{
    /* ── Paginación real — Supabase devuelve máx. 1000 filas por llamada ── */
    const BLOQUE = 1000;
    let todas = [];
    let desde = 0;
    $('#modo').textContent = '· CARGANDO…';
    while(true){
      const { data, error } = await sb
        .from('bodega')
        .select('id,col,data')
        .order('id', { ascending: true })   // orden estable y consistente
        .range(desde, desde + BLOQUE - 1);
      if(error) throw error;
      todas = todas.concat(data || []);
      if(!data || data.length < BLOQUE) break;  // última página
      desde += BLOQUE;
    }

    D = { nucleos:[], partes:[], movs:[], usuarios:[], categorias:[], ciclicos:[], config:{}, referencias:[] };
    for(const fila of todas){
      if(fila.col==='nucleo')        D.nucleos.push(fila.data);
      else if(fila.col==='parte')    D.partes.push(fila.data);
      else if(fila.col==='mov')      D.movs.push(fila.data);
      else if(fila.col==='usuario')  D.usuarios.push(fila.data);
      else if(fila.col==='categoria') D.categorias.push(fila.data);
      else if(fila.col==='ciclico')  D.ciclicos.push(fila.data);
      else if(fila.col==='config')  D.config[fila.data.id] = fila.data;
      else if(fila.col==='referencia') D.referencias.push(fila.data);
    }
    /* Ordenar partes/núcleos de más nuevo a más viejo numéricamente */
    const numId = id => parseInt((id||'').replace(/[^0-9]/g,'').slice(-6)||'0', 10);
    D.nucleos.sort((a,b) => numId(b.id) - numId(a.id));
    D.partes.sort((a,b)  => numId(b.id) - numId(a.id));
    D.movs.sort((a,b)    => (b.ts||'').localeCompare(a.ts||''));

    cacheLocal(); dot('#3FBF6A');
    $('#modo').textContent = '· BASE COMPARTIDA';
    render(); pintarUbic();
    console.log(`Cargados: ${D.nucleos.length} núcleos, ${D.partes.length} partes, ${D.movs.length} movs, ${D.usuarios.length} usuarios`);
  }catch(e){ dot('#D24B3F'); console.error('Supabase:', e); }
  if(!USUARIO) pedirUsuario();
}

async function persistir(col, obj){
  cacheLocal();
  if(!sb){ dot('#3FBF6A'); return; }
  dot('#E8A400');
  try{
    const { error } = await sb.from('bodega').upsert({ id: obj.id, col, data: obj });
    if(error) throw error;
    dot('#3FBF6A');
  }catch(e){ dot('#D24B3F'); alert('No se pudo guardar en la base compartida. Revisa internet y toca ⟳.\n\nEl dato quedó guardado en este dispositivo.'); }
}

async function eliminar(id){
  cacheLocal();
  if(!sb){ dot('#3FBF6A'); return; }
  try{ await sb.from('bodega').delete().eq('id', id); dot('#3FBF6A'); }catch(e){ dot('#D24B3F'); }
}

/* Inserta un registro NUEVO (no una edición). A diferencia de persistir()
   —que usa upsert() y por lo tanto sobrescribiría en silencio cualquier
   registro existente con el mismo id— esto usa insert(), que Supabase
   rechaza con error 23505 (llave duplicada) si el id ya existe. Si eso
   pasa (dos personas registrando al mismo tiempo), se pide un id nuevo
   con regenerarId() y se reintenta, en vez de perder uno de los dos
   registros. Muta obj.id si hubo que regenerar. */
async function crearNuevo(col, obj, regenerarId){
  if(!sb){ cacheLocal(); dot('#3FBF6A'); return obj.id; }
  dot('#E8A400');
  for(let intento=0; intento<3; intento++){
    try{
      const { error } = await sb.from('bodega').insert({ id: obj.id, col, data: obj });
      if(!error){ cacheLocal(); dot('#3FBF6A'); return obj.id; }
      if(error.code === '23505'){ obj.id = await regenerarId(); continue; }
      throw error;
    }catch(e){
      if(e && e.code === '23505'){ obj.id = await regenerarId(); continue; }
      dot('#D24B3F');
      alert('No se pudo guardar en la base compartida. Revisa internet y toca ⟳.\n\nEl dato quedó guardado en este dispositivo.');
      cacheLocal();
      return obj.id;
    }
  }
  dot('#D24B3F');
  alert('No se pudo generar un ID único después de varios intentos. Intenta guardar de nuevo.');
  cacheLocal();
  return obj.id;
}

/* =====================================================================
   GENERACIÓN DE IDs — secuencial real
   
   Estrategia:
   1. Si hay Supabase: consulta el máximo número real de la BD antes de
      insertar para evitar colisiones entre usuarios concurrentes.
   2. Si no hay Supabase (modo local): usa el array D local.
   3. El formato es limpio y secuencial: PRT-0339, PRT-0340, etc.
      Sin sufijos de timestamp que rompen la legibilidad y la secuencia.
   4. Para el caso de colisión real (dos usuarios literalmente al mismo
      milisegundo), crearNuevo() usa insert() en vez de upsert() para
      que Supabase rechace el segundo registro con error de clave
      duplicada (23505), y reintenta con un id nuevo automáticamente.
   ===================================================================== */

/* Extrae el número secuencial del ID dado un prefijo */
function extraerNum(id, pref){
  const m = String(id||'').match(new RegExp('^' + pref + '-(\\d+)'));
  return m ? parseInt(m[1], 10) : 0;
}

/* Calcula el máximo local en D.partes o D.nucleos */
function maxLocal(pref, lista){
  let max = 0;
  for(const o of lista) max = Math.max(max, extraerNum(o.id, pref));
  return max;
}

/* Consulta el máximo real a Supabase para el prefijo dado.
   Filtra por col='parte' o col='nucleo' según prefijo. */
async function maxSupabase(pref){
  if(!sb) return 0;
  const col = (pref==='TR'||pref==='DF') ? 'nucleo' : 'parte';
  try{
    // Traer solo los IDs de esa colección, ordenados descendentemente por id
    const { data, error } = await sb
      .from('bodega')
      .select('id')
      .eq('col', col)
      .like('id', pref + '-%')
      .order('id', { ascending: false })
      .limit(5);   // solo necesitamos los más altos
    if(error || !data || !data.length) return 0;
    return Math.max(...data.map(r => extraerNum(r.id, pref)));
  }catch(e){ return 0; }
}

/* Genera el siguiente ID de parte. async porque consulta Supabase. */
async function generarIdParte(){
  const pref = 'PRT';
  const local = maxLocal(pref, D.partes);
  const remoto = await maxSupabase(pref);
  const siguiente = Math.max(local, remoto) + 1;
  return `${pref}-${String(siguiente).padStart(4,'0')}`;
}

/* Genera el siguiente ID de núcleo. async porque consulta Supabase.
   Formato: TR-2026-08-0042  (prefijo-año-mes-secuencia del mes) */
async function generarIdNucleo(tipo){
  const pref = tipo==='Transmisión' ? 'TR' : 'DF';
  const mes = hoy().slice(0,7);   // "2026-08"
  /* Máximo local del mes actual */
  let localMax = 0;
  D.nucleos.forEach(n=>{
    if(String(n.id).startsWith(`${pref}-${mes}-`))
      localMax = Math.max(localMax, extraerNum(n.id.replace(`${pref}-${mes}-`,''), ''));
  });
  /* Máximo remoto del mes actual */
  let remotoMax = 0;
  if(sb){
    try{
      const { data } = await sb
        .from('bodega').select('id').eq('col','nucleo')
        .like('id', `${pref}-${mes}-%`)
        .order('id',{ascending:false}).limit(5);
      if(data && data.length){
        remotoMax = Math.max(...data.map(r=>{
          const partes = String(r.id).split('-');
          return parseInt(partes[partes.length-1],10)||0;
        }));
      }
    }catch(e){}
  }
  const siguiente = Math.max(localMax, remotoMax) + 1;
  return `${pref}-${mes}-${String(siguiente).padStart(4,'0')}`;
}

/* =====================================================================
   FOTOS
   ===================================================================== */
function comprimirFoto(file){
  return new Promise((res, rej)=>{
    const img = new Image();
    img.onload = ()=>{
      const MAX = 1280; let w = img.width, h = img.height;
      if(w>h && w>MAX){ h=h*MAX/w; w=MAX; } else if(h>=w && h>MAX){ w=w*MAX/h; h=MAX; }
      const c = document.createElement('canvas'); c.width=w; c.height=h;
      c.getContext('2d').drawImage(img,0,0,w,h);
      c.toBlob(b=>b?res({blob:b,dataUrl:c.toDataURL('image/jpeg',.72)}):rej('sin blob'),'image/jpeg',.72);
    };
    img.onerror = rej; img.src = URL.createObjectURL(file);
  });
}
async function subirFoto(id){
  if(!fotoPend) return '';
  if(!sb) return fotoPend.dataUrl;
  const ruta = `${id}_${Date.now()}.jpg`;
  const { error } = await sb.storage.from('fotos').upload(ruta, fotoPend.blob, {contentType:'image/jpeg'});
  if(error){ alert('La foto no se pudo subir. El registro se guardará sin foto; edítalo luego para agregarla.'); return ''; }
  return sb.storage.from('fotos').getPublicUrl(ruta).data.publicUrl;
}
async function seleccionFoto(input){
  if(!input.files || !input.files[0]) return;
  try{
    fotoPend = await comprimirFoto(input.files[0]);
    const p = $('#foto-prev'); p.src=fotoPend.dataUrl; p.style.display='block';
    $('#fotobtn-txt').textContent = '✓ Foto lista — tocar para cambiar';
  }catch(e){ alert('No se pudo leer la imagen. Intenta con otra foto.'); }
}
function verFoto(url){ $('#visor-img').src=url; $('#visor').classList.add('abierto'); }
const bloqueFoto = () => `
  <div class="fotozona">
    <label class="fotobtn" style="margin:0">
      <span id="fotobtn-txt">📷 Tomar foto o elegir de galería</span>
      <input type="file" accept="image/*" capture="environment" style="display:none" onchange="seleccionFoto(this)">
    </label>
    <img id="foto-prev" class="foto-prev" alt="vista previa">
  </div>`;

/* =====================================================================
   UBICACIONES
   ===================================================================== */
function ubicaciones(){
  const s = new Set(UBIC_BASE);
  D.nucleos.forEach(n=>n.ubic&&s.add(n.ubic.toUpperCase()));
  D.partes.forEach(p=>p.ubic&&s.add(p.ubic.toUpperCase()));
  return [...s];
}
function pintarUbic(){ $('#dl-ubic').innerHTML = ubicaciones().map(u=>`<option>${esc(u)}</option>`).join(''); }

/* =====================================================================
   MOVIMIENTOS — con fecha editable
   ===================================================================== */
function mov(id, origen, destino, motivo, fechaOverride){
  const fechaUsada = fechaOverride || hoy();
  const m = {
    id:'MOV-'+Date.now()+'-'+Math.floor(Math.random()*9999),
    ts: new Date().toISOString(),
    fecha: fechaUsada,
    ref:id, origen:origen||'—', destino, motivo,
    resp: USUARIO ? USUARIO.nombre : ''
  };
  D.movs.unshift(m); persistir('mov', m);
}

/* =====================================================================
   FILTROS — lógica de filtrado
   ===================================================================== */
/* Buscador de texto libre (arriba, #search) — reutilizable en cualquier
   pestaña, no solo Núcleos/Partes. */
function coincideTexto(obj){
  return !filtro || JSON.stringify(obj).toUpperCase().includes(filtro);
}

/* ── ORDEN — helpers compartidos por todas las pestañas ── */
/* Número correlativo de un id tipo PRT-0339 / TR-2026-08-0042 → el valor
   crece con cada registro nuevo, así que sirve para "orden de captura". */
function numeroCorrelativo(id){
  return parseInt(String(id||'').replace(/[^0-9]/g,'').slice(-6)||'0', 10);
}
/* opts.fecha/alfa/correlativo son funciones que, dado un elemento de la
   lista, devuelven el valor por el cual comparar en cada modo. */
function ordenar(lista, opts){
  const f = orden.dir==='asc' ? 1 : -1;
  const copia = [...lista];
  if(orden.campo==='fecha'){
    copia.sort((a,b)=> f*String(opts.fecha(a)||'').localeCompare(String(opts.fecha(b)||'')));
  } else if(orden.campo==='alfabetico'){
    copia.sort((a,b)=> f*mayus(opts.alfa(a)||'').localeCompare(mayus(opts.alfa(b)||'')));
  } else {
    copia.sort((a,b)=> f*(opts.correlativo(a) - opts.correlativo(b)));
  }
  return copia;
}
function setOrden(campo){
  if(orden.campo===campo){
    orden.dir = orden.dir==='asc' ? 'desc' : 'asc';
  } else {
    orden.campo = campo;
    orden.dir = campo==='alfabetico' ? 'asc' : 'desc';
  }
  renderFiltros(); render();
}
function botonOrden(campo, etiqueta){
  const activo = orden.campo===campo;
  return `<button class="filtro-btn${activo?' on':''}" onclick="setOrden('${campo}')">${etiqueta}${activo?(orden.dir==='asc'?' ↑':' ↓'):''}</button>`;
}
function barraOrden(){
  return `<div class="fila-filtro">
    <span class="filtro-label">Ordenar:</span>
    ${botonOrden('fecha','Fecha de ingreso')}
    ${botonOrden('alfabetico','Alfabético')}
    ${botonOrden('correlativo','Correlativo')}
  </div>`;
}
function marcaCoincide(marcaRegistro, filtroCabeza){
  if(!filtroCabeza) return true;
  const sub = MARCAS_MAPA[filtroCabeza] || [];
  const mr = mayus(marcaRegistro||'');
  return sub.some(s => mr.includes(s));
}

function edadCoincide(fechaStr){
  if(!F.edad) return true;
  const rango = EDAD_RANGOS.find(r=>r.key===F.edad);
  if(!rango) return true;
  const d = diasDesde(fechaStr);
  return d >= rango.dias[0] && d <= rango.dias[1];
}
function coincideNucleo(n){
  if(F.tipo && n.tipo !== F.tipo) return false;
  if(F.posicion){
    const cars = (n.cars||[]).map(c=>mayus(c.v||''));
    const posStr = F.posicion.toUpperCase();
    if(!cars.some(v=>v.includes(posStr)) && !mayus(n.notas||'').includes(posStr) && mayus(n.posicion||'')!==posStr) return false;
  }
  if(F.marca && !marcaCoincide(n.marca, F.marca)) return false;
  if(F.modelo && !mayus(n.modelo||'').includes(F.modelo.toUpperCase())) return false;
  if(F.edad && !edadCoincide(n.fecha)) return false;
  if(F.estado==='disponible' && nucleoVendido(n)) return false;
  if(F.estado==='vendido' && !nucleoVendido(n)) return false;
  if(filtro && !JSON.stringify(n).toUpperCase().includes(filtro)) return false;
  return true;
}
function coincideParte(p){
  if(F.parteTipo && !mayus(p.tipo||'').includes(F.parteTipo.toUpperCase())) return false;
  const cars = p.cars||[];
  if(F.car1 && !mayus(cars[0]?.v||'').includes(F.car1.toUpperCase())) return false;
  if(F.car2 && !mayus(cars[1]?.v||'').includes(F.car2.toUpperCase())) return false;
  if(F.car3 && !mayus(cars[2]?.v||'').includes(F.car3.toUpperCase())) return false;
  if(F.edad && !edadCoincide(p.fecha)) return false;
  if(F.estado==='disponible' && parteVendida(p)) return false;
  if(F.estado==='vendido' && !parteVendida(p)) return false;
  if(filtro){
    const coincideDirecto = JSON.stringify(p).toUpperCase().includes(filtro);
    const coincidePorReferencia = referenciasDeCodigo(claveCategoria(p,false)).some(r=>mayus(r).includes(filtro));
    if(!coincideDirecto && !coincidePorReferencia) return false;
  }
  return true;
}

/* =====================================================================
   FILTROS — render de la barra
   ===================================================================== */
/* Fila compartida Disponible/Vendido — Núcleos, Partes, Pivot y Consignación. */
function filaEstadoVenta(){
  return `<div class="fila-filtro">
    <span class="filtro-label">Estado:</span>
    <button class="filtro-btn${F.estado==='disponible'?' on':''}" onclick="setF('estado','disponible')">Disponible</button>
    <button class="filtro-btn${F.estado==='vendido'?' on':''}" onclick="setF('estado','vendido')">Vendido</button>
  </div>`;
}
/* Fila compartida de filtro de antigüedad — se inserta en ambas pestañas */
function filaEdad(){
  return `<div class="fila-filtro" style="border-top:1px solid #2C3138;margin-top:4px;padding-top:6px">
    <span class="filtro-label">Antigüedad:</span>
    ${EDAD_RANGOS.map(r=>`
      <button class="filtro-btn${F.edad===r.key?' edad-on':''}"
        onclick="setF('edad','${r.key}')"
        style="font-size:11px;${F.edad===r.key?'':''}">
        <span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${
          r.cls==='edad-verde'?'#2E7D46':r.cls==='edad-amarillo'?'#C9B300':r.cls==='edad-naranja'?'#DE5A1E':'#B3372B'
        };margin-right:4px;vertical-align:middle"></span>${r.label}</button>`).join('')}
    ${F.edad?`<button class="filtro-btn" onclick="setF('edad','')" style="font-size:11px;color:#9AA0A8">✕ Quitar</button>`:''}
  </div>`;
}

/* Botón visible en cuanto haya algún filtro activo (búsqueda de texto o
   cualquiera de los F.*), en cualquier pestaña que filtre — incluidas
   Re-Mfg, Consig. y Movim., que solo usan el buscador de texto. */
function barraLimpiar(){
  const hayFiltro = filtro || F.tipo || F.posicion || F.marca || F.modelo || F.parteTipo || F.car1 || F.car2 || F.car3 || F.edad || F.estado;
  if(!hayFiltro) return '';
  return `<div class="fila-filtro" style="justify-content:flex-end">
    <button class="filtro-btn" onclick="limpiarFiltros()" style="border-color:var(--naranja);color:var(--naranja)">✕ Limpiar filtros</button>
  </div>`;
}
function renderFiltros(){
  const wrap = $('#filtros-wrap');
  if(tab==='nucleos'){
    wrap.innerHTML = `
      <div class="fila-filtro">
        <span class="filtro-label">Tipo:</span>
        ${['Transmisión','Diferencial'].map(t=>`
          <button class="filtro-btn${F.tipo===t?' on':''}" onclick="setF('tipo','${t}')">${t}</button>`).join('')}
      </div>
      <div class="fila-filtro">
        <span class="filtro-label">Pos:</span>
        ${(F.tipo==='Transmisión'
          ? ['Delantera','Trasera','Intermedia']
          : ['Delantero','Trasero']
        ).map(p=>`
          <button class="filtro-btn${F.posicion===p?' on':''}" onclick="setF('posicion','${p}')">${p}</button>`).join('')}
        <span class="filtro-label" style="margin-left:6px">Marca:</span>
        ${MARCAS_CABEZA.map(m=>`
          <button class="filtro-btn${F.marca===m?' marca-on':''}" onclick="setF('marca','${m}')">${m}</button>`).join('')}
      </div>
      <div class="fila-filtro" style="gap:4px">
        <input placeholder="Buscar por modelo…" value="${esc(F.modelo)}" oninput="setFTexto('modelo',this.value)" style="flex:1;padding:5px 8px;font-size:12px;border-radius:16px;border:1.5px solid #3C4148;background:#31363D;color:#fff;text-transform:uppercase">
      </div>
      ${filaEstadoVenta()}
      ${filaEdad()}
      ${barraOrden()}
      ${barraLimpiar()}`;
  } else if(tab==='partes'){
    const tiposExistentes = [...new Set(D.partes.map(p=>mayus(p.tipo||'')).filter(Boolean))].slice(0,8);
    const ejCars = D.partes[0]?.cars||[];
    const lbl1 = ejCars[0]?.n||'CAR 1';
    const lbl2 = ejCars[1]?.n||'CAR 2';
    const lbl3 = ejCars[2]?.n||'CAR 3';
    wrap.innerHTML = `
      <div class="fila-filtro" style="gap:4px">
        <span class="filtro-label">Tipo:</span>
        ${tiposExistentes.map(t=>`
          <button class="filtro-btn${F.parteTipo===t?' on':''}" onclick="setF('parteTipo','${esc(t)}')" style="font-size:11px">${t}</button>`).join('')}
      </div>
      <div class="fila-filtro" style="gap:4px">
        <input placeholder="${esc(lbl1)}…" value="${esc(F.car1)}" oninput="setFTexto('car1',this.value)" style="flex:1;padding:5px 8px;font-size:12px;border-radius:16px;border:1.5px solid #3C4148;background:#31363D;color:#fff;text-transform:uppercase">
        <input placeholder="${esc(lbl2)}…" value="${esc(F.car2)}" oninput="setFTexto('car2',this.value)" style="flex:1;padding:5px 8px;font-size:12px;border-radius:16px;border:1.5px solid #3C4148;background:#31363D;color:#fff;text-transform:uppercase">
        <input placeholder="${esc(lbl3)}…" value="${esc(F.car3)}" oninput="setFTexto('car3',this.value)" style="flex:1;padding:5px 8px;font-size:12px;border-radius:16px;border:1.5px solid #3C4148;background:#31363D;color:#fff;text-transform:uppercase">
      </div>
      ${filaEstadoVenta()}
      ${filaEdad()}
      ${barraOrden()}
      ${barraLimpiar()}`;
  } else if(tab==='remfg'||tab==='cons'||tab==='movs'){
    wrap.innerHTML = barraOrden() + barraLimpiar();
  } else if(tab==='categorias'){
    wrap.innerHTML = barraLimpiar();
  } else {
    wrap.innerHTML = '';
  }
}
function setF(key, val){
  /* Toggle: si ya está seleccionado, deselecciona */
  F[key] = (F[key]===val) ? '' : val;
  partesLimite = PARTES_POR_PAGINA;
  renderFiltros(); render();
}
/* Para los campos de texto libre (car1/car2/car3): NO reconstruye la barra
   de filtros (eso destruiría el <input> mientras se escribe y le haría
   perder el foco a cada letra) y espera una pausa antes de re-renderizar
   la lista, para no recalcular todo en cada tecla con miles de partes. */
function setFTexto(key, val){
  F[key] = val;
  partesLimite = PARTES_POR_PAGINA;
  renderVistaDebounced();
}
/* Solo los filtros de botones/campos propios de cada pestaña (tipo,
   marca, car1-3, edad, etc). NO toca el buscador de texto de arriba —
   se usa al cambiar de pestaña, para poder buscar "10X37" en
   Diferenciales, no encontrarlo, y pasar a Partes con la misma
   búsqueda ya aplicada en vez de tener que volver a escribirla. */
function limpiarFiltrosEstructurados(){
  F = {tipo:'',posicion:'',marca:'',modelo:'',parteTipo:'',car1:'',car2:'',car3:'',edad:'',estado:''};
  partesLimite = PARTES_POR_PAGINA;
}
/* Limpia todo, incluido el buscador de texto — la del botón "✕ Limpiar filtros". */
function limpiarFiltros(){
  limpiarFiltrosEstructurados();
  filtro = '';
  const buscador = $('#search'); if(buscador) buscador.value = '';
  renderFiltros(); render();
}

/* =====================================================================
   VISTAS — render principal
   ===================================================================== */
function chips(cars){
  const c = (cars||[]).filter(x=>x&&x.v);
  return c.length ? `<div class="chips">${c.map(x=>`<span class="chip">${esc(x.n)}: <b>${esc(x.v)}</b></span>`).join('')}</div>` : '';
}
/* Chips de referencias cruzadas (solo informativo) para la tarjeta de una parte. */
function chipsReferencias(p){
  const refs = referenciasDeCodigo(claveCategoria(p,false));
  if(!refs.length) return '';
  return `<div class="ref-chips-card" title="Códigos equivalentes">${refs.map(r=>`<span class="ref-chip">🔗 ${esc(mostrarCodigo(r))}</span>`).join('')}</div>`;
}
const miniFoto = o => o.foto ? `<img class="foto-mini" src="${esc(o.foto)}" onclick="verFoto('${esc(o.foto)}')" alt="foto">` : '';

function render(){
  renderSubnav();
  renderFiltros();
  renderVista();
}
/* Fila de sub-pestañas de la página activa (Núcleos/Partes/Pivot/Resumen,
   etc.) — mismo estilo que ya usan Consig. y Masiva para sus sub-vistas.
   Se oculta si la página solo tiene una pestaña visible para este rol. */
const SUBNAV_ICONOS = { nucleos:'⚙',partes:'🔩',pivot:'📊',resumen:'▦',remfg:'🔧',cons:'🏪',movs:'↔',categorias:'🚦',ciclico:'🔄',masiva:'🧰' };
const SUBNAV_LABELS = { nucleos:'Núcleos',partes:'Partes',pivot:'Pivot',resumen:'Resumen',remfg:'Re-Mfg',cons:'Consig.',movs:'Movim.',categorias:'Categ.',ciclico:'Cíclico',masiva:'Masiva' };
function renderSubnav(){
  const wrap = $('#subnav-wrap');
  const pagina = PAGINAS[paginaDeTab(tab)];
  const visibles = pagina.tabs.filter(tabVisible);
  if(visibles.length<=1){ wrap.innerHTML=''; return; }
  wrap.innerHTML = `<div class="subnav">${visibles.map(t=>`
    <button class="subnav-btn${tab===t?' on':''}" onclick="irATab('${t}')">
      <span class="ic">${SUBNAV_ICONOS[t]}</span>${SUBNAV_LABELS[t]}
    </button>`).join('')}</div>`;
}
/* Solo repinta la lista de la pestaña activa, sin tocar la barra de
   filtros — así los inputs de texto (car1/car2/car3) no pierden el foco
   mientras el usuario escribe. */
function renderVista(){
  /* Si cambia de usuario en el mismo dispositivo y el que entra no es
     supervisor/admin, sacarlo de la pestaña de Categorías. */
  if(tab==='categorias' && !puedeCategorizar()){ tab='nucleos'; marcarTab(); }
  if(tab==='ciclico' && !puedeCiclico()){ tab='nucleos'; marcarTab(); }
  if(tab==='masiva' && !puedeEdicionMasiva()){ tab='nucleos'; marcarTab(); }
  const v = $('#vista');
  /* Habilita el layout de columnas para PC solo en las pestañas que son
     listas de tarjetas — ver css/styles.css @media (min-width:900px). */
  v.classList.toggle('vista-cards', tab==='nucleos'||tab==='partes'||tab==='remfg'||tab==='cons');
  const puedeAgregar = !soloAccionesLimitadas() && (tab==='nucleos'||tab==='partes');
  $('#fab').style.display = puedeAgregar ? 'block':'none';
  const mapaCat = mapaCategorias();
  const avisoConfig = !sb ? `<div class="aviso"><b>Modo local:</b> guardando solo en este dispositivo. Para compartir, configura Supabase en index.html.</div>` : '';

  if(tab==='nucleos'){
    const lista = ordenar(D.nucleos.filter(coincideNucleo), {
      fecha:n=>n.fecha, alfa:n=>`${n.marca||''} ${n.modelo||''}`, correlativo:n=>numeroCorrelativo(n.id)
    });
    v.innerHTML = avisoConfig + (lista.length ? lista.map(n=>{
      const esRemfg = n.zona==='Re-manufactura';
      const btnElim = puedeElim()
        ? `<button class="peligro-sup" onclick="borrar('nucleos','${n.id}')">✕</button>`
        : '';
      const btnAccion = esRemfg
        ? `<button class="morado" onclick="verNucleoRemfg('${n.id}')">🔧 Ver Re-Mfg</button>`
        : (n.zona==='Desmontado'
            ? `<button class="warn" onclick="formParte('${n.id}')">+ Parte de este núcleo</button>`
            : `<button class="warn" onclick="desarmar('${n.id}')">Desarmar → partes</button>`);
      const btnRemfg = (!esRemfg && !SOLO_VER)
        ? `<button class="morado" onclick="enviarARemfg('${n.id}')">🔧 Re-manufactura</button>` : '';
      return `<div class="card${esRemfg?' remfg':''}">
        <div class="top">
          <span><span class="id">${esc(n.id)}</span>${edadBadge(n.fecha)}${badgeCategoria(claveCategoria(n,true),mapaCat)}</span>
          <span class="tag${esRemfg?' remfg-tag':''}">${esc(n.ubic)}</span>
        </div>
        <div class="cuerpo">${miniFoto(n)}<div class="info">
          <h3>${esc(n.marca)} ${esc(n.modelo)}</h3>
          <div class="meta">${esc(n.tipo)} · SERIE ${esc(n.serie||'—')} · ${esc(n.fecha)}</div>
          <div class="meta">${esc(n.estado||'')} ${n.resp?'· 👤 '+esc(n.resp):''}</div>
          ${esSup() && n.precio?`<div class="meta">PRECIO EST.: <b>L ${formatoMoneda(n.precio)}</b></div>`:''}
        </div></div>
        ${chips(n.cars)}
        <div class="estado ${n.zona==='Desmontado'?'desm':n.zona==='Scrap'?'scrap':esRemfg?'remfg-est':'dispo'}">● ${esc(n.zona||'Recibido')}</div>
        ${soloAccionesLimitadas() ? '' : `<div class="acciones">
          <button onclick="formNucleo('${n.id}')">✎ Editar</button>
          <button onclick="formMover('${n.id}')">Mover</button>
          <button onclick="duplicarNucleo(this,'${n.id}')" title="Crear copia con nuevo ID">⧉ Duplicar</button>
          ${btnAccion}
          ${btnRemfg}
          ${btnElim}
        </div>`}
      </div>`;
    }).join('') :
    `<div class="vacio"><b>Sin núcleos${(filtro||F.tipo||F.posicion||F.marca||F.modelo||F.edad||F.estado)?' que coincidan':''}</b>
      ${F.edad?`<div style="margin:6px 0;font-size:13px">Filtro activo: antigüedad <b>${EDAD_RANGOS.find(r=>r.key===F.edad)?.label||F.edad}</b></div>`:''}
      ${(F.tipo||F.posicion||F.marca||F.modelo||F.edad||F.estado)?`<button onclick="limpiarFiltros()" style="margin-top:10px;padding:8px 16px;background:var(--azul);color:#fff;border:none;border-radius:8px;cursor:pointer">Limpiar filtros</button>`:'Toca + para registrar la primera transmisión o diferencial.'}
    </div>`);
  }

  else if(tab==='partes'){
    const listaCompleta = ordenar(D.partes.filter(coincideParte), {
      fecha:p=>p.fecha, alfa:p=>p.tipo, correlativo:p=>numeroCorrelativo(p.id)
    });
    const lista = listaCompleta.slice(0, partesLimite);
    const masPorCargar = listaCompleta.length - lista.length;
    v.innerHTML = avisoConfig + (lista.length ? lista.map(p=>`
      <div class="card parte">
        <div class="top">
          <span><span class="id">${esc(p.id)}</span>${edadBadge(p.fecha)}${badgeCategoria(claveCategoria(p,false),mapaCat)}</span>
          <span class="tag">${esc(p.ubic)}</span>
        </div>
        <div class="cuerpo">${miniFoto(p)}<div class="info">
          <h3>${esc(p.tipo)}</h3>
          <div class="meta">ORIGEN: <b>${esc(p.origen||'—')}</b> · ${esc(p.cond||'')}</div>
          <div class="meta">${esc(p.fecha)} ${p.resp?'· 👤 '+esc(p.resp):''}</div>
          ${esSup() && p.precio?`<div class="meta">PRECIO: <b>L ${formatoMoneda(p.precio)}</b></div>`:''}
          ${p.modelos&&p.modelos.length?`<div class="meta" style="font-size:11px">MODELOS: ${esc(p.modelos.join(', '))}</div>`:''}
        </div></div>
        ${chips(p.cars)}
        ${chipsReferencias(p)}
        <div class="estado ${p.venta==='Vendido'?'scrap':'dispo'}">● ${esc(p.venta||'Disponible')}</div>
        ${soloAccionesLimitadas() ? '' : `<div class="acciones">
          <button onclick="formEditarParte('${p.id}')">✎ Editar</button>
          <button onclick="formMover('${p.id}')">Mover</button>
          <button onclick="duplicarParte(this,'${p.id}')" title="Crear copia con nuevo ID">⧉ Duplicar</button>
          <button class="warn" onclick="marcarVendido('${p.id}')">${p.venta==='Vendido'?'Disponible':'Vendido'}</button>
          ${!enConsignacion(p)?`<button class="cons" onclick="moverAConsig('parte','${p.id}')">🏪 Consig.</button>`:`<button class="cons" style="opacity:.5" onclick="quitarDeConsig('parte','${p.id}')">↩ Quitar consig.</button>`}
          ${puedeElim()?`<button class="peligro-sup" onclick="borrar('partes','${p.id}')">✕</button>`:''}
        </div>`}
      </div>`).join('') + (masPorCargar>0?`
      <button onclick="cargarMasPartes()" style="width:100%;margin-top:6px;padding:13px;background:#fff;border:1.5px dashed var(--naranja);color:var(--naranja);border-radius:10px;font-weight:600;cursor:pointer">
        ↓ Cargar más (${lista.length} de ${listaCompleta.length})
      </button>`:'') :
    `<div class="vacio"><b>Sin partes${(filtro||F.parteTipo||F.car1||F.car2||F.car3||F.edad||F.estado)?' que coincidan':''}</b>
      ${F.edad?`<div style="margin:6px 0;font-size:13px">Filtro activo: antigüedad <b>${EDAD_RANGOS.find(r=>r.key===F.edad)?.label||F.edad}</b></div>`:''}
      ${(F.parteTipo||F.car1||F.car2||F.car3||F.edad||F.estado)?`<button onclick="limpiarFiltros()" style="margin-top:10px;padding:8px 16px;background:var(--naranja);color:#fff;border:none;border-radius:8px;cursor:pointer">Limpiar filtros</button>`:'Desarma un núcleo o toca + para registrar una parte suelta.'}
    </div>`);
  }

  else if(tab==='pivot'){
    const categoria = pivotCategoria;
    const esNucleo = categoria!=='partes';
    const base = categoria==='diferencial' ? D.nucleos.filter(n=>n.tipo==='Diferencial')
               : categoria==='transmision' ? D.nucleos.filter(n=>n.tipo==='Transmisión')
               : D.partes;
    const items = base.filter(it=>coincideTexto(it)).filter(it=>{
      const vendido = esNucleo ? nucleoVendido(it) : parteVendida(it);
      if(F.estado==='disponible') return !vendido;
      if(F.estado==='vendido') return vendido;
      return true;
    });
    const campos = PIVOT_CAMPOS[categoria];
    const { nivel1, nivel2 } = pivotNivelesActuales(categoria);
    const grupos = calcularPivot(items, nivel1, nivel2, esNucleo);
    pivotUltimosGrupos = grupos;

    v.innerHTML = `
      <div class="seccion-t">📊 Pivot de inventario</div>
      <div class="fila-filtro">
        ${[['diferencial','Diferencial'],['transmision','Transmisión'],['partes','# Partes']].map(([k,l])=>`
          <button class="filtro-btn${categoria===k?' on':''}" onclick="pivotCategoria='${k}';pivotColapsados=new Set();renderVista()">${l}</button>`).join('')}
      </div>
      ${filaEstadoVenta()}
      ${esAdmin() ? `
      <div class="fila2" style="margin-top:10px">
        <div><label>Agrupar por (nivel 1)</label>
          <select onchange="pivotCambiarNivel(1,this.value)">
            ${campos.map(c=>`<option value="${c}" ${c===nivel1?'selected':''}>${PIVOT_CAMPO_LABEL[c]}</option>`).join('')}
          </select></div>
        <div><label>Luego por (nivel 2)</label>
          <select onchange="pivotCambiarNivel(2,this.value)">
            ${campos.map(c=>`<option value="${c}" ${c===nivel2?'selected':''}>${PIVOT_CAMPO_LABEL[c]}</option>`).join('')}
          </select></div>
      </div>` : `<div class="meta" style="margin:8px 0">Agrupado por <b>${PIVOT_CAMPO_LABEL[nivel1]}</b> → <b>${PIVOT_CAMPO_LABEL[nivel2]}</b>. Solo el admin puede cambiar esto.</div>`}

      <div class="meta" style="margin:10px 0 4px">${items.length} registro${items.length!==1?'s':''}${filtro?' (filtrado por la búsqueda de arriba)':''}</div>
      ${grupos.length ? `<div class="fila-filtro">
        <button class="filtro-btn" onclick="pivotColapsarTodo()">▸ Colapsar todo</button>
        <button class="filtro-btn" onclick="pivotDesplegarTodo()">▾ Desplegar todo</button>
      </div>` : ''}
      ${renderPivotTabla(grupos)}`;
  }

  else if(tab==='remfg'){
    const lista = ordenar(D.nucleos.filter(n=>n.zona==='Re-manufactura' && coincideTexto(n)), {
      fecha:n=>n.fecha, alfa:n=>`${n.marca||''} ${n.modelo||''}`, correlativo:n=>numeroCorrelativo(n.id)
    });
    v.innerHTML = `<div class="seccion-t">\u{1F527} N\u00FAcleos en Re-manufactura</div>
      <div class="aviso-morado">Precio y fechas del proceso se editan desde cada n\u00FAcleo con "\u2702 Datos Re-Mfg".</div>` +
    (lista.length ? lista.map(n=>{
      const d = n.remfgDatos || {};
      const precio = d.precio || n.precioRemfg || '';
      const fechas = [
        d.fechaIngreso     ? `\u{1F4E5} INGRESO: <b>${esc(d.fechaIngreso)}</b>`         : '',
        d.fechaDiagnostico ? `\u{1F50D} DIAGN\u00D3STICO: <b>${esc(d.fechaDiagnostico)}</b>` : '',
        d.fechaRepuestosRTD ? `\u{1F4E6} REPUESTOS RTD: <b>${esc(d.fechaRepuestosRTD)}</b>` : '',
        d.fechaRepuestosBM  ? `\u{1F4E6} REPUESTOS BM: <b>${esc(d.fechaRepuestosBM)}</b>`   : '',
        d.fechaRepuestosCL  ? `\u{1F4E6} REPUESTOS CL: <b>${esc(d.fechaRepuestosCL)}</b>`   : '',
        (!d.fechaRepuestosRTD && !d.fechaRepuestosBM && !d.fechaRepuestosCL && d.fechaRepuestos) ? `\u{1F4E6} REPUESTOS: <b>${esc(d.fechaRepuestos)}</b>` : '',
        d.fechaCompletado  ? `\u2705 COMPLETADO: <b>${esc(d.fechaCompletado)}</b>`       : ''
      ].filter(Boolean);
      return `<div class="card remfg">
        <div class="top"><span class="id">${esc(n.id)}${badgeCategoria(claveCategoria(n,true),mapaCat)}</span><span class="tag remfg-tag">${esc(n.ubic)}</span></div>
        <div class="cuerpo">${miniFoto(n)}<div class="info">
          <h3>${esc(n.marca)} ${esc(n.modelo)}</h3>
          <div class="meta">${esc(n.tipo)} \u00B7 SERIE ${esc(n.serie||'\u2014')}</div>
          <div class="meta">${esc(n.estado||'')} ${n.resp?'\u00B7 \u{1F464} '+esc(n.resp):''}</div>
          ${esSup() ? (precio
            ? `<div class="meta" style="color:var(--morado);font-weight:700">PRECIO RE-MFG: L ${formatoMoneda(precio)}</div>`
            : `<div class="meta" style="color:#9B59D0;font-style:italic">\u26A0 Precio pendiente de diagn\u00F3stico</div>`) : ''}
          ${fechas.length
            ? `<div class="meta" style="font-size:12px;margin-top:4px;line-height:1.9">${fechas.join('<br>')}</div>`
            : `<div class="meta" style="font-size:12px;color:#9B59D0">Sin fechas de proceso registradas</div>`}
          ${esSup() && d.notasDiagnostico ? `<div class="meta" style="font-size:12px;margin-top:3px">\u{1F4CB} ${esc(d.notasDiagnostico)}</div>` : ''}
        </div></div>
        ${chips(n.cars)}
        <div class="estado remfg-est">\u25CF RE-MANUFACTURA</div>
        ${SOLO_VER ? '' : `<div class="acciones">
          <button class="morado" onclick="editarRemfg('${n.id}')">\u2702 Datos Re-Mfg</button>
          ${esCCNBM() ? '' : `
          <button onclick="formMover('${n.id}')">Mover</button>
          <button class="cons" onclick="moverAConsig('nucleo','${n.id}')">🏪 Mover a Consig.</button>
          <button class="morado" onclick="devolverFlujo('${n.id}')">\u21A9 Devolver al flujo</button>
          ${puedeElim()?`<button class="peligro-sup" onclick="borrar('nucleos','${n.id}')">\u2715</button>`:''}
          `}
        </div>`}
      </div>`;
    }).join('') :
    `<div class="vacio"><b>Sin n\u00FAcleos en re-manufactura</b>Desde un n\u00FAcleo, usa el bot\u00F3n "Re-manufactura" para moverlo a este estado.</div>`);
  }


  else if(tab==='cons'){
    /* ── Recolectar todo lo que está en consignación ── */
    const coincideEstadoCons = (it, esNucleo) => {
      const vendido = esNucleo ? nucleoVendido(it) : parteVendida(it);
      if(F.estado==='disponible') return !vendido;
      if(F.estado==='vendido') return vendido;
      return true;
    };
    const nucleosCons = D.nucleos.filter(n=>enConsignacion(n) && coincideTexto(n) && coincideEstadoCons(n,true));
    const partesCons  = D.partes.filter(p=>enConsignacion(p) && coincideTexto(p) && coincideEstadoCons(p,false));
    const total = nucleosCons.length + partesCons.length;

    /* Combinar y ordenar una sola vez — la vista "Todo" y los grupos por
       semana usan este mismo orden. */
    const todosCons = ordenar(
      [...nucleosCons.map(n=>({...n, _col:'nucleo'})), ...partesCons.map(p=>({...p, _col:'parte'}))],
      { fecha:i=>i.consig?.fechaEnvio, alfa:i=>i._col==='nucleo'?`${i.marca||''} ${i.modelo||''}`:i.tipo, correlativo:i=>numeroCorrelativo(i.id) }
    );

    /* Agrupar por semana de envío (conservando el orden ya aplicado) */
    const porSemana = {};
    todosCons.forEach(item=>{
      const sk = item.consig?.semana || semanaKey(item.consig?.fechaEnvio);
      if(!porSemana[sk]) porSemana[sk]=[];
      porSemana[sk].push(item);
    });
    const semanas = Object.keys(porSemana).sort().reverse();

    /* Tarjeta individual */
    function cardCons(item){
      const esNucleo = item._col==='nucleo';
      const vendido = esNucleo ? (item.zona==='Vendido - Consignación') : (item.venta==='Vendido');
      const costoRemfg = esNucleo ? (item.precioRemfg||item.remfgDatos?.precio||0) : 0;
      const pct = esNucleo ? pctRemfg(costoRemfg, item.precio) : null;
      return `<div class="card cons" style="${vendido?'opacity:.6':''}">
        <div class="top">
          <span><span class="id">${esc(item.id)}</span>${edadBadge(item.fecha)}${badgeCategoria(claveCategoria(item,esNucleo),mapaCat)}</span>
          <span class="tag cons-tag">${esc(item.ubic)}</span>
        </div>
        <div class="cuerpo">${miniFoto(item)}<div class="info">
          <h3>${esNucleo ? esc(item.marca)+' '+esc(item.modelo) : esc(item.tipo)}</h3>
          <div class="meta">${esNucleo
            ? esc(item.tipo)+' · SERIE '+esc(item.serie||'—')
            : 'PARTE · '+esc(item.cond||'')}</div>
          <div class="meta">ENVIADO: ${esc(item.consig?.fechaEnvio||'—')} ${item.consig?.resp?'· 👤 '+esc(item.consig.resp):''}</div>
          ${esSup() && item.precio?`<div class="meta">PRECIO VENTA EST.: <b>L ${formatoMoneda(item.precio)}</b></div>`:''}
          ${esSup() && costoRemfg?`<div class="meta">COSTO RE-MFG: <b>L ${formatoMoneda(costoRemfg)}</b></div>`:''}
          ${esSup() && pct!==null?`<div class="meta">% COSTO RE-MFG: <b style="color:${pctRemfgColor(pct)}">${pct.toFixed(2)}%</b></div>`:''}
        </div></div>
        ${chips(item.cars)}
        <div class="estado ${vendido?'scrap':'cons-est'}">● ${vendido?'VENDIDO EN CONSIGNACIÓN':'EN CONSIGNACIÓN'}</div>
        ${SOLO_VER?'':`<div class="acciones">
          ${!vendido
            ? `<button class="warn" onclick="venderEnConsig('${item._col}','${item.id}')">💰 Marcar vendido</button>`
            : (esCCNBM() ? '' : `<button onclick="revertirVentaCons('${item._col}','${item.id}')">↩ Revertir venta</button>`)}
          ${esCCNBM() ? '' : `<button onclick="quitarDeConsig('${item._col}','${item.id}')">↩ Devolver a bodega</button>`}
          ${(!esCCNBM() && puedeElim())?`<button class="peligro-sup" onclick="borrar('${item._col==='nucleo'?'nucleos':'partes'}','${item.id}')">✕</button>`:''}
        </div>`}
      </div>`;
    }

    const avisoVacio = `<div class="vacio"><b>Sin ítems en consignación</b>Mueve núcleos re-manufacturados o partes a consignación usando el botón "🏪 Consig." en sus respectivas pestañas.</div>`;

    /* Contar vendidos */
    const vendidos = nucleosCons.filter(n=>n.zona==='Vendido - Consignación').length
                   + partesCons.filter(p=>p.venta==='Vendido').length;

    /* Valor estimado pendiente de venta (no cuenta lo ya vendido).
       Usa solo el precio de venta estimado — el costo de re-manufactura
       es un gasto, no debe sumarse como si fuera valor de venta. */
    const valorCons = nucleosCons.filter(n=>n.zona!=='Vendido - Consignación')
                        .reduce((s,n)=>s+(Number(n.precio)||0),0)
                     + partesCons.filter(p=>p.venta!=='Vendido')
                        .reduce((s,p)=>s+(Number(p.precio)||0),0);

    v.innerHTML = `
      <div class="seccion-t" style="display:flex;justify-content:space-between;align-items:center">
        <span>🏪 Bodega de Consignación</span>
        <span style="font-size:12px;font-weight:400;color:#565B62">${total} ítems · ${vendidos} vendidos</span>
      </div>
      <div class="cons-resumen" style="background:#E6F4EC;border:1.5px solid var(--verde-cons);border-radius:10px;padding:10px 14px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center">
        <span style="color:#0A5C2C;font-weight:600;font-size:13px">💰 Valor pendiente de venta en consignación</span>
        <span style="font-family:'IBM Plex Mono',monospace;font-size:18px;font-weight:700;color:#0A5C2C">L ${formatoMoneda(valorCons)}</span>
      </div>
      ${filaEstadoVenta()}
      <!-- Sub-tabs: Todo | Por semana -->
      <div class="cons-tabs">
        <button class="cons-tab${consVista==='todo'?' on':''}" onclick="consVista='todo';render()">Todo en consig.</button>
        <button class="cons-tab${consVista==='semanas'?' on':''}" onclick="consVista='semanas';render()">Por semana de envío</button>
      </div>
      ${total===0 ? avisoVacio :
        consVista==='todo'
        ? /* ── vista plana ── */
          todosCons.map(cardCons).join('')
        : /* ── vista por semana ── */
          semanas.map(sk=>{
            const items = porSemana[sk];
            const vend = items.filter(i=>i._col==='nucleo'?i.zona==='Vendido - Consignación':i.venta==='Vendido').length;
            return `<div class="semana-header">
              <span>📅 ${semanaLabel(sk)}</span>
              <span class="cnt">${items.length} ítems · ${vend} vendidos</span>
            </div>
            ${items.map(cardCons).join('')}`;
          }).join('')
      }`;
  }

  else if(tab==='movs'){
    /* Los IDs de movimiento (MOV-<timestamp>-<random>) no sirven para
       "correlativo" por dígitos — se usa la marca de tiempo real (ts). */
    const lista = ordenar(
      D.movs.filter(m=>!filtro||JSON.stringify(m).toUpperCase().includes(filtro)),
      { fecha:m=>m.fecha, alfa:m=>m.motivo, correlativo:m=>new Date(m.ts||m.fecha).getTime()||0 }
    );
    v.innerHTML = `<div class="seccion-t">Historial de movimientos</div>` +
    (lista.length ? lista.map(m=>`
      <div class="mov"><div class="f">${esc(m.fecha)} · ${esc(m.resp||'')}</div>
      <b class="id">${esc(m.ref)}</b> — ${esc(m.origen)} → <b>${esc(m.destino)}</b><br>${esc(m.motivo)}</div>`).join('') :
    `<div class="vacio"><b>Sin movimientos</b>Cada registro, traslado o desarme queda anotado aquí automáticamente.</div>`);
  }

  else if(tab==='resumen'){
    const nd = D.nucleos.length;
    const tr = D.nucleos.filter(n=>n.tipo==='Transmisión').length;
    const df = nd - tr;
    const remfgCnt = D.nucleos.filter(n=>n.zona==='Re-manufactura').length;

    /* "Disponible" = no vendido. Se reutiliza para el KPI y para que la
       antigüedad no cuente lo que ya se vendió (un núcleo/parte vendido
       hace tiempo no es inventario "viejo" pendiente de rotar). */
    const nucleosDisponiblesArr = D.nucleos.filter(n=>!nucleoVendido(n));
    const nucleosVendidosCount = nd - nucleosDisponiblesArr.length;
    const partesDisponiblesArr = D.partes.filter(p=>p.venta!=='Vendido');
    const dispo = partesDisponiblesArr.length;
    const partesVendidasCount = D.partes.length - dispo;
    const valor = partesDisponiblesArr.reduce((s,p)=>s+(Number(p.precio)||0),0);
    /* Valor estimado pendiente de venta en consignación (núcleos + partes, sin contar lo ya vendido).
       Solo precio de venta — el costo de re-manufactura no es valor de venta. */
    const valorConsig = D.nucleos.filter(n=>enConsignacion(n) && n.zona!=='Vendido - Consignación')
                           .reduce((s,n)=>s+(Number(n.precio)||0),0)
                       + D.partes.filter(p=>enConsignacion(p) && p.venta!=='Vendido')
                           .reduce((s,p)=>s+(Number(p.precio)||0),0);

    /* Total vendido por la bodega: partes vendidas + núcleos vendidos
       (ya sea directo de re-manufactura o desde consignación). */
    const totalVendido = D.partes.filter(p=>p.venta==='Vendido')
                            .reduce((s,p)=>s+(Number(p.precio)||0),0)
                        + D.nucleos.filter(n=>n.zona==='Vendido - Re-manufactura')
                            .reduce((s,n)=>s+(Number(n.ventaRemfg?.precio)||0),0)
                        + D.nucleos.filter(n=>n.zona==='Vendido - Consignación')
                            .reduce((s,n)=>s+(Number(n.precio)||0),0);

    /* Calcular distribución de antigüedad — solo de lo disponible, no de
       lo ya vendido */
    const edadNucleos = EDAD_RANGOS.map(r=>({
      ...r,
      cnt: nucleosDisponiblesArr.filter(n=>{ const d=diasDesde(n.fecha); return d>=r.dias[0]&&d<=r.dias[1]; }).length
    }));
    const edadPartes = EDAD_RANGOS.map(r=>({
      ...r,
      cnt: partesDisponiblesArr.filter(p=>{ const d=diasDesde(p.fecha); return d>=r.dias[0]&&d<=r.dias[1]; }).length
    }));
    /* Items con > 1 año que siguen disponibles = candidatos a limpiar */
    const obsoletosN = edadNucleos.find(r=>r.key==='>1a')?.cnt||0;
    const obsoletosP = edadPartes.find(r=>r.key==='>1a')?.cnt||0;

    v.innerHTML = `
      <div class="kpis">
        <div class="kpi"><div class="num">${nd}<span style="font-size:15px;color:#8A8F96;font-weight:600">/${nucleosVendidosCount} vendidos</span></div><div class="lbl">Núcleos totales</div></div>
        <div class="kpi"><div class="num">${tr} / ${df}</div><div class="lbl">Transm. / Difer.</div></div>
        <div class="kpi n2"><div class="num">${dispo}<span style="font-size:15px;color:#8A8F96;font-weight:600">/${partesVendidasCount} vendidas</span></div><div class="lbl">Partes disponibles</div></div>
        <div class="kpi n2"><div class="num">L ${formatoMoneda(valor)}</div><div class="lbl">Valor en partes</div></div>
        <div class="kpi" style="border-top-color:var(--ok)"><div class="num">L ${formatoMoneda(totalVendido)}</div><div class="lbl">Total vendido</div></div>
        <div class="kpi n3"><div class="num">${remfgCnt}</div><div class="lbl">En re-manufactura</div></div>
        <div class="kpi" style="border-top-color:var(--verde-cons)"><div class="num">${D.nucleos.filter(n=>enConsignacion(n)).length + D.partes.filter(p=>enConsignacion(p)).length}</div><div class="lbl">En consignación</div></div>
        <div class="kpi" style="border-top-color:var(--verde-cons)"><div class="num">L ${formatoMoneda(valorConsig)}</div><div class="lbl">Valor en consignación</div></div>
      </div>
      ${(obsoletosN+obsoletosP)>0?`
      <div style="background:#FDECEA;border:1.5px solid #E08078;border-radius:10px;padding:10px 14px;margin:12px 0;font-size:13px;color:#7A1A12">
        ⚠ <b>${obsoletosN+obsoletosP} item${obsoletosN+obsoletosP>1?'s':''} con más de 1 año</b> en inventario sin venta —
        ${obsoletosN} núcleo${obsoletosN!==1?'s':''}, ${obsoletosP} parte${obsoletosP!==1?'s':''}.
        Considera revisarlos para rotación o scrap.
      </div>`:''}

      <div class="seccion-t">Antigüedad del inventario</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:4px">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#4A4F55;text-align:center">Núcleos</div>
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:#4A4F55;text-align:center">Partes</div>
      </div>
      ${EDAD_RANGOS.map((r,i)=>{
        const cn = edadNucleos[i].cnt, cp = edadPartes[i].cnt;
        const color = r.cls==='edad-verde'?'#2E7D46':r.cls==='edad-amarillo'?'#C9B300':r.cls==='edad-naranja'?'#DE5A1E':'#B3372B';
        const bg    = r.cls==='edad-verde'?'#E8F5EC':r.cls==='edad-amarillo'?'#FFFBEA':r.cls==='edad-naranja'?'#FFF0E6':'#FDECEA';
        return `<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:6px">
          <div style="background:${bg};border-radius:8px;padding:8px 12px;display:flex;justify-content:space-between;align-items:center;cursor:pointer" onclick="tab='nucleos';marcarTab();setF('edad','${r.key}')">
            <span style="font-size:12px;color:${color};font-weight:600">${r.label}</span>
            <span style="font-family:'IBM Plex Mono',monospace;font-size:20px;font-weight:700;color:${color}">${cn}</span>
          </div>
          <div style="background:${bg};border-radius:8px;padding:8px 12px;display:flex;justify-content:space-between;align-items:center;cursor:pointer" onclick="tab='partes';marcarTab();setF('edad','${r.key}')">
            <span style="font-size:12px;color:${color};font-weight:600">${r.label}</span>
            <span style="font-family:'IBM Plex Mono',monospace;font-size:20px;font-weight:700;color:${color}">${cp}</span>
          </div>
        </div>`;
      }).join('')}
      <div class="meta" style="font-size:11px;margin-bottom:12px">Toca cualquier celda para ver esos registros filtrados por antigüedad.</div>

      <div class="seccion-t">Por marca</div>
      <div class="chips">${MARCAS_CABEZA.map(m=>{
        const c = D.nucleos.filter(n=>marcaCoincide(n.marca,m)).length;
        return `<span class="tag" style="margin:2px">${esc(m)} · ${c}</span>`;
      }).join('')}</div>
      <div class="seccion-t">Ubicaciones en uso</div>
      <div class="chips">${ubicaciones().map(u=>{
        const c = D.nucleos.filter(n=>n.ubic===u).length + D.partes.filter(p=>p.ubic===u).length;
        return c>0?`<span class="tag" style="margin:2px">${esc(u)} · ${c}</span>`:'';}).join('')}</div>
      <div class="seccion-t">Equipo</div>
      <div class="chips">${D.usuarios.map(u=>`<span class="chip">👤 ${esc(u.nombre)} <b style="color:${u.rol==='admin'?'#C9900A':u.rol==='supervisor'?'#2B5A87':u.rol==='ccn_bm'?'#1A6B6B':'#666'}">(${u.rol==='ccn_bm'?'CCN BM':(u.rol||'OP').toUpperCase()})</b></span>`).join('')||'<span class="meta">Sin usuarios aún</span>'}</div>
      ${puedeExportar() ? `<button class="exportar" onclick="exportar()">⬇ Exportar todo a Excel (.xlsx)</button>
      <div class="meta" style="margin-top:8px">Descarga un libro de Excel con una pestaña por tabla (Núcleos, Partes, Re-manufactura, Consignación, Movimientos) — sirve de respaldo semanal.</div>` : ''}`;
  }

  else if(tab==='categorias'){
    if(!puedeCategorizar()){
      v.innerHTML = `<div class="vacio"><b>Sin acceso</b>Esta sección es solo para supervisores y administradores.</div>`;
      return;
    }
    const nucleosDisp = D.nucleos.filter(n=>!nucleoVendido(n));
    const partesDisp = D.partes.filter(p=>p.venta!=='Vendido');

    function agrupar(lista, esNucleo){
      const mapa = new Map();
      lista.forEach(item=>{
        const clave = claveCategoria(item, esNucleo);
        if(!mapa.has(clave)){
          let desc;
          if(esNucleo){
            desc = `${item.marca||''} ${item.modelo||''}`.trim() || 'SIN MARCA/MODELO';
          } else {
            const codigo = codigoDeItem(item);
            desc = codigo ? `${item.tipo||'PIEZA'} · ${codigo}` : `${item.tipo||'SIN TIPO'} (agrupado por tipo)`;
          }
          mapa.set(clave, { clave, desc, cantidad:0, esNucleo });
        }
        mapa.get(clave).cantidad++;
      });
      return [...mapa.values()].sort((a,b)=>b.cantidad-a.cantidad);
    }

    function filaCategoria(fila){
      const cat = mapaCat.get(fila.clave) || '';
      const claveJs = fila.clave.replace(/\\/g,'\\\\').replace(/'/g,"\\'");
      const refsBlock = (!fila.esNucleo) ? (()=>{
        const refs = referenciasDeCodigo(fila.clave);
        const chips = refs.map(r=>{
          const rJs = r.replace(/\\/g,'\\\\').replace(/'/g,"\\'");
          return `<span class="ref-chip">${esc(mostrarCodigo(r))}${esSup()?`<button onclick="desvincularCodigo('${rJs}')" title="Quitar vínculo">✕</button>`:''}</span>`;
        }).join('');
        const addBlock = esSup() ? `<span class="ref-add">
            <input id="ref-in-${idSeguro(fila.clave)}" placeholder="# código equivalente…">
            <button onclick="vincularDesdeInput('${claveJs}','ref-in-${idSeguro(fila.clave)}')">🔗 Vincular</button>
          </span>` : '';
        return (chips || addBlock) ? `<div class="ref-bloque">${chips}${addBlock}</div>` : '';
      })() : '';
      return `<div class="cat-fila" style="flex-direction:column;align-items:stretch;gap:8px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px">
          <div style="flex:1;min-width:0">
            <div style="font-weight:600;font-size:14px">${esc(fila.desc)}</div>
            <div class="meta" style="font-size:12px">${fila.cantidad} disponible${fila.cantidad!==1?'s':''}</div>
          </div>
          <div style="display:flex;gap:6px">
            <button class="cat-btn cat-a${cat==='A'?' on':''}" onclick="guardarCategoria('${claveJs}','A')">A</button>
            <button class="cat-btn cat-b${cat==='B'?' on':''}" onclick="guardarCategoria('${claveJs}','B')">B</button>
            <button class="cat-btn cat-c${cat==='C'?' on':''}" onclick="guardarCategoria('${claveJs}','C')">C</button>
          </div>
        </div>
        ${refsBlock}
      </div>`;
    }

    /* El buscador general de arriba también encuentra un código por su
       descripción o por cualquiera de sus referencias cruzadas vinculadas. */
    function filaCoincideFiltro(fila){
      if(!filtro) return true;
      if(mayus(fila.clave).includes(filtro) || mayus(fila.desc).includes(filtro)) return true;
      if(!fila.esNucleo && referenciasDeCodigo(fila.clave).some(r=>mayus(r).includes(filtro))) return true;
      return false;
    }
    const filasPartes = agrupar(partesDisp, false).filter(filaCoincideFiltro);
    const filasNucleos = agrupar(nucleosDisp, true).filter(filaCoincideFiltro);

    v.innerHTML = `
      <div class="seccion-t">🚦 Categorización ABC</div>
      <div class="aviso-morado">Agrupa las partes por su "# parte" (o por tipo cuando no tiene uno, como Coplín y Corona-Piñón) y los núcleos por marca/modelo. Asigna A (verde), B (amarillo) o C (rojo) — se puede cambiar cuando quieras y se ve como semáforo en cada tarjeta.${esSup()?' En cada código de parte puedes vincular otros números equivalentes (referencias cruzadas): al escribir cualquiera de ellos en "# Parte", se reconocen los demás automáticamente.':''}</div>

      <div class="seccion-t">Partes (${filasPartes.length} códigos/tipos · ${partesDisp.length} disponibles)</div>
      ${filasPartes.length ? filasPartes.map(filaCategoria).join('') : `<div class="vacio">${filtro?'Sin códigos que coincidan con la búsqueda.':'Sin partes disponibles para categorizar.'}</div>`}

      <div class="seccion-t">Núcleos (${filasNucleos.length} modelos · ${nucleosDisp.length} disponibles)</div>
      ${filasNucleos.length ? filasNucleos.map(filaCategoria).join('') : `<div class="vacio">${filtro?'Sin modelos que coincidan con la búsqueda.':'Sin núcleos disponibles para categorizar.'}</div>`}
    `;
  }

  else if(tab==='ciclico'){
    if(!puedeCiclico()){
      v.innerHTML = `<div class="vacio"><b>Sin acceso</b>Esta sección es solo para operadores y administradores.</div>`;
      return;
    }

    /* ── Ver el detalle (faltantes, encontrados, etc.) de un conteo del historial ── */
    if(cicloDetalle){
      const s = D.ciclicos.find(x=>x.id===cicloDetalle);
      if(s){
        const extras = Object.keys(s.resultados).filter(id=>!s.esperados.includes(id));
        const cumpTxt = s.estado==='abierto' ? 'EN CURSO' : (s.cumplimiento!=null ? s.cumplimiento.toFixed(1)+'%' : '—');
        v.innerHTML = `
          <div class="seccion-t">📋 Detalle del conteo — ${s.tipo==='nucleo'?'Núcleos':'Partes'} · ${esc(s.ubic)}</div>
          <div class="meta">${esc(s.fecha)}${s.fechaCierre?' → '+esc(s.fechaCierre):''} · 👤 ${esc(s.resp)} · ${esc(cumpTxt)}</div>
          <div style="display:flex;gap:8px;margin:10px 0">
            <button onclick="volverDetalleCiclico()" style="flex:1;padding:10px;background:transparent;border:1.5px solid var(--azul);color:var(--azul);border-radius:8px;font-weight:700;cursor:pointer">← Volver al historial</button>
            ${esAdmin() ? `<button onclick="reabrirCiclico('${s.id}')" style="flex:1;padding:10px;background:transparent;border:1.5px solid var(--naranja);color:var(--naranja);border-radius:8px;font-weight:700;cursor:pointer">✎ Reabrir para editar</button>` : ''}
          </div>
          <div class="seccion-t">Esperados en esta ubicación (${s.esperados.length})</div>
          ${s.esperados.length ? s.esperados.map(id=>filaCiclico(id, s)).join('') : `<div class="vacio">Sin ítems esperados.</div>`}
          ${extras.length ? `<div class="seccion-t">Códigos adicionales escaneados</div>${extras.map(id=>filaCiclico(id, s)).join('')}` : ''}`;
        return;
      }
      cicloDetalle = null;
    }

    if(!cicloActivo){
      const abierto = D.ciclicos.find(s=>s.estado==='abierto' && s.resp===(USUARIO?USUARIO.nombre:''));
      if(abierto) cicloActivo = abierto.id;
    }
    const sesion = cicloActivo ? D.ciclicos.find(s=>s.id===cicloActivo) : null;

    /* ── Sin sesión activa: formulario para iniciar un conteo + historial ── */
    if(!sesion){
      const tsCiclico = s => { const m=String(s.id).match(/^CIC-(\d+)-/); return m?parseInt(m[1],10):0; };
      const sesiones = [...D.ciclicos].sort((a,b)=>tsCiclico(b)-tsCiclico(a));
      const cerradas = sesiones.filter(s=>s.estado==='cerrado' && s.cumplimiento!=null);
      const promedioGlobal = cerradas.length ? (cerradas.reduce((s,x)=>s+x.cumplimiento,0)/cerradas.length) : null;

      v.innerHTML = `
        <div class="seccion-t">🔄 Conteo cíclico</div>
        <div class="aviso-morado">Elige qué vas a contar y la ubicación. El sistema te mostrará lo que debería haber ahí; escribe o escanea cada código y te dirá si está correcto, si falta o si está en otra ubicación.</div>
        <label>¿Qué vas a contar?</label>
        <select id="cic-tipo">
          <option value="nucleo">Núcleos</option>
          <option value="parte">Partes</option>
        </select>
        <label>Ubicación</label>
        <input id="cic-ubic" list="dl-ubic" placeholder="Ej: TALLER ZAPOTAL, A20…">
        <button class="guardar" onclick="iniciarCiclico()">▶ Iniciar conteo</button>

        <div class="seccion-t">Historial de conteos${promedioGlobal!=null?` · cumplimiento promedio global: ${promedioGlobal.toFixed(1)}%`:''}</div>
        ${sesiones.length ? sesiones.map(filaHistorialCiclico).join('') : `<div class="vacio">Sin conteos todavía.</div>`}`;
      return;
    }

    /* ── Sesión activa: pantalla de escaneo ── */
    const confirmados = sesion.esperados.filter(id=>sesion.resultados[id]?.estado==='confirmado').length;
    const pendientes  = sesion.esperados.filter(id=>!sesion.resultados[id]).length;
    const extras = Object.keys(sesion.resultados).filter(id=>!sesion.esperados.includes(id));
    const irregulares = sesion.esperados.filter(id=>['reubicado','reportado'].includes(sesion.resultados[id]?.estado)).length
                       + extras.filter(id=>['reubicado','reportado','no_registrado'].includes(sesion.resultados[id].estado)).length;
    const labelTipo = sesion.tipo==='nucleo' ? 'núcleo' : 'parte';
    const prefijo = prefijoCiclico(sesion);

    v.innerHTML = `
      <div class="seccion-t">🔄 Conteo en curso — ${sesion.tipo==='nucleo'?'Núcleos':'Partes'} · ${esc(sesion.ubic)}</div>
      <div class="meta">Iniciado ${esc(sesion.fecha)} por 👤 ${esc(sesion.resp)}</div>

      <div class="kpis" style="margin:10px 0">
        <div class="kpi"><div class="num">${confirmados}</div><div class="lbl">Confirmados</div></div>
        <div class="kpi n2"><div class="num">${pendientes}</div><div class="lbl">Pendientes</div></div>
        <div class="kpi n3"><div class="num">${irregulares}</div><div class="lbl">Irregularidades</div></div>
      </div>

      ${cicloIrregularidad ? `
      <div style="background:#FFF4E2;border:1.5px solid #E8B36A;border-radius:10px;padding:14px;margin:12px 0">
        <b style="color:#6B4A12">⚠ ${esc(cicloIrregularidad.codigo)}</b> está registrado en <b>${esc(cicloIrregularidad.ubicActual)}</b>, no en <b>${esc(sesion.ubic)}</b>.
        <div style="display:flex;gap:8px;margin-top:10px">
          <button onclick="corregirIrregularidadCiclico()" style="flex:1;padding:10px;background:var(--azul);color:#fff;border:none;border-radius:8px;font-weight:700;cursor:pointer">📍 Corregir (mover aquí)</button>
          <button onclick="reportarIrregularidadCiclico()" style="flex:1;padding:10px;background:transparent;border:1.5px solid #6B4A12;color:#6B4A12;border-radius:8px;font-weight:700;cursor:pointer">📝 Solo reportar</button>
        </div>
        <button onclick="cancelarIrregularidadCiclico()" style="width:100%;margin-top:8px;padding:8px;background:transparent;border:none;color:#8A8F96;font-size:12px;cursor:pointer">✕ Cancelar (error de escaneo)</button>
      </div>` : ''}

      ${cicloUltimo && !cicloIrregularidad ? `<div class="cic-msg cic-msg-${cicloUltimo.estado}">${mensajeCicloUltimo(cicloUltimo)}</div>` : ''}

      ${sesion.tipo==='nucleo' ? `
      <div class="fila-filtro" style="margin:10px 0 0">
        <span class="filtro-label">Prefijo:</span>
        <button class="filtro-btn${cicloPrefijoNucleo==='TR'?' on':''}" onclick="cambiarPrefijoCiclico('TR')">TR- (Transmisión)</button>
        <button class="filtro-btn${cicloPrefijoNucleo==='DF'?' on':''}" onclick="cambiarPrefijoCiclico('DF')">DF- (Diferencial)</button>
      </div>` : ''}

      <label>Código de ${labelTipo}</label>
      <div style="display:flex;gap:8px">
        <input id="cic-input" value="${esc(prefijo)}" placeholder="Escribe o escanea el código…" autofocus
          onfocus="this.setSelectionRange(this.value.length,this.value.length)"
          onkeydown="if(event.key==='Enter'){event.preventDefault();escanearCiclico();}" style="flex:1">
        <button onclick="escanearCiclico()" style="padding:0 18px;background:var(--azul);color:#fff;border:none;border-radius:8px;font-weight:700;cursor:pointer">Verificar</button>
      </div>

      <div class="seccion-t">Lista esperada en esta ubicación (${sesion.esperados.length})</div>
      ${sesion.esperados.length ? sesion.esperados.map(id=>filaCiclico(id, sesion)).join('') : `<div class="vacio">No hay nada registrado en esta ubicación todavía.</div>`}

      ${extras.length ? `<div class="seccion-t">Códigos adicionales escaneados</div>${extras.map(id=>filaCiclico(id, sesion)).join('')}` : ''}

      <div style="display:flex;gap:8px;margin-top:16px">
        <button onclick="cancelarCiclico()" style="flex:1;padding:12px 6px;background:transparent;border:1.5px solid var(--gris);color:var(--gris);border-radius:8px;font-weight:700;cursor:pointer">✕ Cancelar</button>
        <button onclick="reiniciarCiclico()" style="flex:1;padding:12px 6px;background:transparent;border:1.5px solid var(--naranja);color:var(--naranja);border-radius:8px;font-weight:700;cursor:pointer">↺ Reiniciar</button>
        <button onclick="cerrarCiclico()" style="flex:1;padding:12px 6px;background:var(--rojo);color:#fff;border:none;border-radius:8px;font-weight:700;cursor:pointer">✓ Finalizar</button>
      </div>`;
  }

  else if(tab==='masiva'){
    if(!puedeEdicionMasiva()){
      v.innerHTML = `<div class="vacio"><b>Sin acceso</b>Esta sección es solo para supervisores y administradores.</div>`;
      return;
    }
    const subnav = `
      <div class="cons-tabs">
        <button class="cons-tab${masTab==='campos'?' on':''}" onclick="masTab='campos';masPreviewCampos=null;render()">Editar campos</button>
        <button class="cons-tab${masTab==='consignacion'?' on':''}" onclick="masTab='consignacion';masPreviewConsig=null;render()">Enviar a consignación</button>
      </div>`;

    if(masTab==='campos'){
      v.innerHTML = `
        <div class="seccion-t">🧰 Edición masiva</div>
        ${subnav}
        <div class="aviso-morado">Cambia ubicación, tipo y/o características a muchos registros de una vez. Deja en blanco lo que NO quieras cambiar.</div>
        <div class="fila-filtro">
          <button class="filtro-btn${masModoCampos==='filtro'?' on':''}" onclick="masModoCampos='filtro';masPreviewCampos=null;render()">Por filtro</button>
          <button class="filtro-btn${masModoCampos==='lista'?' on':''}" onclick="masModoCampos='lista';masPreviewCampos=null;render()">Pegar / subir lista</button>
        </div>
        ${masModoCampos==='filtro' ? masVistaCamposFiltro() : masVistaCamposLista()}`;
      return;
    }

    v.innerHTML = `
      <div class="seccion-t">🧰 Edición masiva</div>
      ${subnav}
      <div class="aviso-morado">Envía varios núcleos o partes a consignación de una vez — sigue el mismo proceso que hacerlo uno por uno (ubicación, fecha, semana y movimiento quedan registrados igual).</div>
      <div class="fila-filtro">
        <button class="filtro-btn${masModoConsig==='filtro'?' on':''}" onclick="masModoConsig='filtro';masPreviewConsig=null;render()">Por filtro</button>
        <button class="filtro-btn${masModoConsig==='lista'?' on':''}" onclick="masModoConsig='lista';masPreviewConsig=null;render()">Pegar / subir lista de IDs</button>
      </div>
      ${masModoConsig==='filtro' ? masVistaConsigFiltro() : masVistaConsigLista()}`;
  }
}

/* =====================================================================
   EDICIÓN MASIVA
   ===================================================================== */
function resolverItemPorId(id){
  let item = D.nucleos.find(x=>x.id===id);
  if(item) return { item, col:'nucleo' };
  item = D.partes.find(x=>x.id===id);
  if(item) return { item, col:'parte' };
  return null;
}
/* Lee texto pegado (o volcado desde un Excel) con columnas
   ID, Tipo, ubic, Car1.N, Car1.V, Car2.N, Car2.V … — separadas por
   tabulador (o coma si no hay tabuladores). Celda vacía = no cambia. */
function parsearFilasMasivas(texto){
  const lineas = String(texto||'').split(/\r?\n/).map(l=>l.trim()).filter(Boolean);
  const filas = [];
  for(const linea of lineas){
    const celdas = linea.includes('\t') ? linea.split('\t') : linea.split(',');
    const id = (celdas[0]||'').trim().toUpperCase();
    if(!id || id==='ID') continue; // salta encabezado
    const tipo = (celdas[1]||'').trim().toUpperCase();
    const ubic = (celdas[2]||'').trim().toUpperCase();
    const cars = [];
    for(let slot=0; slot<5; slot++){
      const n = (celdas[3+slot*2]||'').trim().toUpperCase();
      const v = (celdas[4+slot*2]||'').trim().toUpperCase();
      if(n||v) cars.push({slot, n, v});
    }
    filas.push({ id, tipo, ubic, cars });
  }
  return filas;
}
/* Vuelca un .xlsx subido a texto separado por tabulador, usando la misma
   librería (SheetJS) que ya carga index.html para exportar. */
function masLeerExcelGenerico(input, cb){
  if(!input.files || !input.files[0]) return;
  const reader = new FileReader();
  reader.onload = e=>{
    try{
      const wb = XLSX.read(e.target.result, {type:'array'});
      const hoja = wb.Sheets[wb.SheetNames[0]];
      const filas = XLSX.utils.sheet_to_json(hoja, {header:1, raw:false, defval:''});
      cb(filas.map(f=>f.join('\t')).join('\n'));
    }catch(err){ alert('No se pudo leer el archivo. Verifica que sea un Excel válido.'); }
  };
  reader.readAsArrayBuffer(input.files[0]);
}

/* ── Editar campos ── */
function masVistaCamposFiltro(){
  const p = masPreviewCampos;
  return `
    <label>Tipo de registro</label>
    <select id="mcf-tipo">
      <option value="parte">Partes</option>
      <option value="nucleo">Núcleos</option>
    </select>
    <label>Ubicación actual (opcional)</label>
    <input id="mcf-ubic" list="dl-ubic" placeholder="Ej: P14A">
    <label>Texto en el tipo de pieza (opcional)</label>
    <input id="mcf-texto" placeholder="Ej: ENGRANE">
    <button class="guardar" style="background:var(--azul)" onclick="masBuscarCampos()">🔍 Buscar coincidencias</button>
    ${p && p.modo==='filtro' ? `
      <div class="aviso">${p.items.length} registro${p.items.length!==1?'s':''} encontrado${p.items.length!==1?'s':''}.</div>
      ${p.items.length ? `
        <label>Nueva ubicación (vacío = no cambia)</label>
        <input id="mcn-ubic" list="dl-ubic">
        <label>Nuevo tipo (vacío = no cambia)</label>
        <input id="mcn-tipo">
        <div class="carbloque"><div class="titulo">Característica 1 (vacío = no cambia)</div>
          <div class="carfila">
            <input id="mcn-cn0" placeholder="NOMBRE">
            <input id="mcn-cv0" placeholder="VALOR">
          </div>
        </div>
        <div class="meta" style="margin-top:6px">¿Necesitas cambiar más de una característica? Usa "Pegar / subir lista".</div>
        <button class="guardar" style="background:var(--rojo)" onclick="masConfirmarCampos()">✓ Aplicar a ${p.items.length} registro${p.items.length!==1?'s':''}</button>
      ` : ''}
    ` : ''}`;
}
function masBuscarCampos(){
  const tipo = $('#mcf-tipo').value;
  const ubic = mayus($('#mcf-ubic').value.trim());
  const texto = mayus($('#mcf-texto').value.trim());
  const lista = tipo==='nucleo' ? D.nucleos : D.partes;
  const items = lista.filter(it=>{
    if(ubic && mayus(it.ubic||'')!==ubic) return false;
    if(texto && !mayus(it.tipo||'').includes(texto)) return false;
    return true;
  }).map(it=>({id:it.id, col:tipo}));
  masPreviewCampos = { modo:'filtro', items };
  render();
}
async function masConfirmarCampos(){
  const p = masPreviewCampos;
  if(!p || p.modo!=='filtro' || !p.items.length) return;
  const nuevaUbic = mayus($('#mcn-ubic').value.trim());
  const nuevoTipo = mayus($('#mcn-tipo').value.trim());
  const cn0 = mayus($('#mcn-cn0').value.trim());
  const cv0 = mayus($('#mcn-cv0').value.trim());
  if(!nuevaUbic && !nuevoTipo && !cn0 && !cv0){ alert('No escribiste ningún cambio.'); return; }
  pedirConfirm(
    `¿Aplicar a ${p.items.length} registros?`,
    'Esta acción no se puede deshacer automáticamente.',
    async ()=>{
      for(const {id, col} of p.items){
        const lista = col==='nucleo' ? D.nucleos : D.partes;
        const item = lista.find(x=>x.id===id); if(!item) continue;
        if(nuevaUbic) item.ubic = nuevaUbic;
        if(nuevoTipo) item.tipo = nuevoTipo;
        if(cn0 || cv0){
          if(!item.cars) item.cars = [];
          while(item.cars.length<1) item.cars.push({n:'',v:''});
          item.cars[0] = { n: cn0||item.cars[0]?.n||'', v: cv0||item.cars[0]?.v||'' };
        }
        await persistir(col, item);
      }
      masPreviewCampos = null;
      alert('Listo. Se actualizaron ' + p.items.length + ' registros.');
      render();
    }
  );
}
function masVistaCamposLista(){
  const p = masPreviewCampos;
  return `
    <label>Pega la lista (columnas: ID, Tipo, ubic, Car1.N, Car1.V, Car2.N, Car2.V…) — celda vacía = no cambia</label>
    <textarea id="mcl-texto" rows="8" placeholder="ID	Tipo	ubic	Car1.N	Car1.V
PRT-0001	ENGRANE USADO	P14A	# PARTE	U-1234"></textarea>
    <label>…o sube un archivo Excel (.xlsx) con esas mismas columnas</label>
    <input type="file" id="mcl-archivo" accept=".xlsx,.xls" onchange="masLeerExcelGenerico(this, t=>{$('#mcl-texto').value=t})">
    <button class="guardar" style="background:var(--azul)" onclick="masPrevisualizarListaCampos()">👁 Previsualizar</button>
    ${p && p.modo==='lista' ? `
      <div class="aviso">${p.filas.filter(f=>f.encontrado).length} de ${p.filas.length} encontrados.
        ${p.filas.some(f=>!f.encontrado) ? ' Los no encontrados se omitirán.' : ''}</div>
      <div style="max-height:260px;overflow-y:auto">
        ${p.filas.slice(0,150).map(f=>`<div class="cic-fila">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <span class="id">${esc(f.id)}</span>
            <span class="cic-pill ${f.encontrado?'cic-ok':'cic-falt'}">${f.encontrado?'✓ ENCONTRADO':'✕ NO ENCONTRADO'}</span>
          </div>
        </div>`).join('')}
      </div>
      ${p.filas.filter(f=>f.encontrado).length ? `<button class="guardar" style="background:var(--rojo)" onclick="masConfirmarLista()">✓ Aplicar a ${p.filas.filter(f=>f.encontrado).length} registros</button>` : ''}
    ` : ''}`;
}
function masPrevisualizarListaCampos(){
  const filas = parsearFilasMasivas($('#mcl-texto').value).map(f=>{
    const res = resolverItemPorId(f.id);
    return { ...f, encontrado: !!res, col: res?res.col:null };
  });
  masPreviewCampos = { modo:'lista', filas };
  render();
}
async function masConfirmarLista(){
  const p = masPreviewCampos;
  if(!p || p.modo!=='lista') return;
  const encontrados = p.filas.filter(f=>f.encontrado);
  if(!encontrados.length) return;
  pedirConfirm(
    `¿Aplicar a ${encontrados.length} registros?`,
    'Esta acción no se puede deshacer automáticamente.',
    async ()=>{
      for(const f of encontrados){
        const lista = f.col==='nucleo' ? D.nucleos : D.partes;
        const item = lista.find(x=>x.id===f.id); if(!item) continue;
        if(f.tipo) item.tipo = f.tipo;
        if(f.ubic) item.ubic = f.ubic;
        if(f.cars.length){
          if(!item.cars) item.cars = [];
          f.cars.forEach(({slot,n,v})=>{
            while(item.cars.length<=slot) item.cars.push({n:'',v:''});
            item.cars[slot] = { n, v };
          });
        }
        await persistir(f.col, item);
      }
      masPreviewCampos = null;
      alert('Listo. Se actualizaron ' + encontrados.length + ' registros.');
      render();
    }
  );
}

/* ── Enviar a consignación en lote ──
   Replica exactamente confirmarMoverAConsig() (consig, ubic, zona,
   movimiento) para cada ítem seleccionado — misma lógica, varias veces. */
function masBloqueConfirmConsig(p){
  return `
    <div class="aviso">${p.items.length} encontrado${p.items.length!==1?'s':''} para enviar.
      ${p.omitidos.length?` ${p.omitidos.length} omitido${p.omitidos.length!==1?'s':''} (ya estaban en consignación o no se encontraron).`:''}</div>
    ${p.items.length ? `
      <label>Fecha de envío (para todo el lote)</label>
      <input type="datetime-local" id="msc-fecha" value="${ahoraLocal()}">
      <label>Notas (opcional, para todo el lote)</label>
      <textarea id="msc-notas" rows="2" placeholder="LOTE, REFERENCIA DE REMISIÓN…"></textarea>
      <button class="guardar" style="background:var(--verde-cons)" onclick="masConfirmarConsig()">🏪 Enviar ${p.items.length} a consignación</button>
    ` : ''}`;
}
function masVistaConsigFiltro(){
  const p = masPreviewConsig;
  return `
    <label>Tipo de registro</label>
    <select id="mscf-tipo">
      <option value="parte">Partes</option>
      <option value="nucleo">Núcleos</option>
    </select>
    <label>Ubicación actual (opcional)</label>
    <input id="mscf-ubic" list="dl-ubic">
    <label>Texto en el tipo de pieza (opcional)</label>
    <input id="mscf-texto" placeholder="Ej: ENGRANE">
    <button class="guardar" style="background:var(--azul)" onclick="masBuscarConsig()">🔍 Buscar coincidencias</button>
    ${p && p.modo==='filtro' ? masBloqueConfirmConsig(p) : ''}`;
}
function masBuscarConsig(){
  const tipo = $('#mscf-tipo').value;
  const ubic = mayus($('#mscf-ubic').value.trim());
  const texto = mayus($('#mscf-texto').value.trim());
  const lista = tipo==='nucleo' ? D.nucleos : D.partes;
  const items = [], omitidos = [];
  lista.forEach(it=>{
    if(ubic && mayus(it.ubic||'')!==ubic) return;
    if(texto && !mayus(it.tipo||'').includes(texto)) return;
    if(enConsignacion(it)){ omitidos.push(it.id); return; }
    items.push({ id: it.id, col: tipo });
  });
  masPreviewConsig = { modo:'filtro', items, omitidos };
  render();
}
function masVistaConsigLista(){
  const p = masPreviewConsig;
  return `
    <label>Pega los IDs (uno por línea o separados por coma), o sube un Excel con una columna de IDs</label>
    <textarea id="mscl-texto" rows="6" placeholder="PRT-0001
PRT-0002
TR-2026-08-0010"></textarea>
    <label>…o sube un archivo Excel (.xlsx)</label>
    <input type="file" id="mscl-archivo" accept=".xlsx,.xls" onchange="masLeerExcelGenerico(this, t=>{$('#mscl-texto').value=t})">
    <button class="guardar" style="background:var(--azul)" onclick="masPrevisualizarListaConsig()">👁 Previsualizar</button>
    ${p && p.modo==='lista' ? masBloqueConfirmConsig(p) : ''}`;
}
function masPrevisualizarListaConsig(){
  const texto = $('#mscl-texto').value;
  const ids = [...new Set(String(texto||'').split(/[\n,\t]/).map(s=>mayus(s.trim())).filter(Boolean))].filter(id=>id!=='ID');
  const items = [], omitidos = [];
  ids.forEach(id=>{
    const res = resolverItemPorId(id);
    if(!res){ omitidos.push(id); return; }
    if(enConsignacion(res.item)){ omitidos.push(id); return; }
    items.push({ id, col: res.col });
  });
  masPreviewConsig = { modo:'lista', items, omitidos };
  render();
}
async function masConfirmarConsig(){
  const p = masPreviewConsig;
  if(!p || !p.items.length) return;
  const fechaVal = $('#msc-fecha').value || ahoraLocal();
  const fecha = fechaVal.slice(0,10);
  const notas = mayus($('#msc-notas').value.trim());
  pedirConfirm(
    `¿Enviar ${p.items.length} a consignación?`,
    'Cada uno quedará registrado con la fecha, semana y movimiento correspondientes — igual que hacerlo uno por uno.',
    async ()=>{
      for(const {id, col} of p.items){
        const lista = col==='nucleo' ? D.nucleos : D.partes;
        const item = lista.find(x=>x.id===id); if(!item || enConsignacion(item)) continue;
        const ubicAnt = item.ubic;
        item.consig = { activo:true, fechaEnvio:fecha, semana:semanaKey(fecha), notas, resp: USUARIO?USUARIO.nombre:'' };
        item.ubic = 'BODEGA CONSIGNACION';
        if(col==='nucleo') item.zona = 'Consignación';
        await persistir(col, item);
        mov(id, ubicAnt, 'BODEGA CONSIGNACION', 'ENVIADO A CONSIGNACIÓN (LOTE)'+(notas?' — '+notas:''), fecha);
      }
      masPreviewConsig = null;
      alert('Listo. Se enviaron ' + p.items.length + ' a consignación.');
      render(); pintarUbic();
    }
  );
}

/* =====================================================================
   PIVOT DE INVENTARIO
   ===================================================================== */
/* Campos disponibles para agrupar, según la categoría activa. Los
   núcleos de diferencial/transmisión no tienen "Tipo" variable (ya está
   fijo por la categoría elegida), así que no se ofrece ahí. */
const PIVOT_CAMPOS = {
  diferencial: ['modelo','marca','ubic','estado','car1','car2','car3','car4','car5'],
  transmision: ['modelo','marca','ubic','estado','car1','car2','car3','car4','car5'],
  partes:      ['tipo','ubic','estado','car1','car2','car3','car4','car5']
};
const PIVOT_CAMPO_LABEL = {
  tipo:'Tipo', modelo:'Modelo', marca:'Marca', ubic:'Ubicación', estado:'Estado / Condición',
  car1:'Característica 1', car2:'Característica 2', car3:'Característica 3', car4:'Característica 4', car5:'Característica 5'
};
const PIVOT_DEFAULT = {
  diferencial: ['modelo','car1'],
  transmision: ['modelo','car1'],
  partes:      ['car1','tipo']
};
/* Si el código de la Característica 1 tiene referencias cruzadas
   vinculadas (ver Categorización ABC), se agrupan en un solo bucket del
   Pivot en vez de contar cada número por separado — mismo criterio de
   equivalencia que ya usan la búsqueda y la tarjeta de cada parte. */
function codigoCanonicoPivot(codigoCrudo){
  const clave = 'P:' + mayus(String(codigoCrudo).trim());
  const grupo = grupoDeCodigo(clave);
  if(!grupo) return String(codigoCrudo).trim();
  return codigosDelGrupo(grupo).map(mostrarCodigo).sort().join(' / ');
}
function campoValorPivot(item, campo, esNucleo){
  if(campo==='tipo')   return item.tipo   || 'SIN TIPO';
  if(campo==='modelo') return item.modelo || 'SIN MODELO';
  if(campo==='marca')  return item.marca  || 'SIN MARCA';
  if(campo==='ubic')   return item.ubic   || 'SIN UBICACIÓN';
  if(campo==='estado') return esNucleo ? (item.estado||'SIN ESTADO') : (item.cond||'SIN CONDICIÓN');
  if(campo==='car1' && !esNucleo){
    const codigo = codigoDeItem(item);
    return codigo ? codigoCanonicoPivot(codigo) : '(SIN DATO)';
  }
  if(campo.startsWith('car')){
    const idx = parseInt(campo.slice(3),10)-1;
    const c = (item.cars||[])[idx];
    if(!c || !c.v) return '(SIN DATO)';
    return `${c.n||('CAR'+(idx+1))}: ${c.v}`;
  }
  return '(SIN DATO)';
}
function calcularPivot(items, nivel1, nivel2, esNucleo){
  const mapa = new Map();
  items.forEach(it=>{
    const c1 = campoValorPivot(it, nivel1, esNucleo);
    const c2 = campoValorPivot(it, nivel2, esNucleo);
    if(!mapa.has(c1)) mapa.set(c1, { total:0, subs:new Map() });
    const g = mapa.get(c1);
    g.total++;
    g.subs.set(c2, (g.subs.get(c2)||0)+1);
  });
  return [...mapa.entries()]
    .map(([clave,g])=>({
      clave, total:g.total,
      subs:[...g.subs.entries()].map(([c,n])=>({clave:c, total:n})).sort((a,b)=>b.total-a.total)
    }))
    .sort((a,b)=>b.total-a.total);
}
function pivotNivelesActuales(categoria){
  const cfg = (D.config.pivot && D.config.pivot[categoria]) || {};
  return {
    nivel1: cfg.nivel1 || PIVOT_DEFAULT[categoria][0],
    nivel2: cfg.nivel2 || PIVOT_DEFAULT[categoria][1]
  };
}
async function pivotCambiarNivel(nivel, valor){
  if(!esAdmin()) return;
  const actuales = pivotNivelesActuales(pivotCategoria);
  const nuevo = { nivel1: nivel===1?valor:actuales.nivel1, nivel2: nivel===2?valor:actuales.nivel2 };
  if(!D.config.pivot) D.config.pivot = { id:'pivot' };
  D.config.pivot[pivotCategoria] = nuevo;
  pivotColapsados = new Set();
  await persistir('config', D.config.pivot);
  render();
}
function pivotToggleGrupo(idx){
  if(pivotColapsados.has(idx)) pivotColapsados.delete(idx); else pivotColapsados.add(idx);
  renderVista();
}
function pivotColapsarTodo(){
  pivotColapsados = new Set(pivotUltimosGrupos.map((g,i)=>i));
  renderVista();
}
function pivotDesplegarTodo(){
  pivotColapsados = new Set();
  renderVista();
}
function renderPivotTabla(grupos){
  if(!grupos.length) return `<div class="vacio">Sin datos para esta categoría.</div>`;
  return grupos.map((g,i)=>{
    const colapsado = pivotColapsados.has(i);
    return `<div class="pivot-grupo">
      <div class="pivot-fila pivot-n1" onclick="pivotToggleGrupo(${i})">
        <span>${colapsado?'▸':'▾'} ${esc(g.clave)}</span><span class="pivot-cnt">${g.total}</span>
      </div>
      ${!colapsado ? g.subs.map(s=>`<div class="pivot-fila pivot-n2"><span>${esc(s.clave)}</span><span class="pivot-cnt">${s.total}</span></div>`).join('') : ''}
    </div>`;
  }).join('');
}

/* =====================================================================
   CONTEO CÍCLICO
   ===================================================================== */
function listaCiclico(tipo){ return tipo==='nucleo' ? D.nucleos : D.partes; }
function itemDisponibleCiclico(item, tipo){
  if(tipo==='nucleo') return !['Vendido - Re-manufactura','Vendido - Consignación'].includes(item.zona);
  return item.venta!=='Vendido';
}
function filaCiclico(id, sesion){
  const r = sesion.resultados[id];
  const estado = r ? r.estado : 'pendiente';
  const pills = {
    pendiente:     { cls:'cic-pend', txt:'PENDIENTE' },
    confirmado:    { cls:'cic-ok',   txt:'✓ CONFIRMADO' },
    faltante:      { cls:'cic-falt', txt:'✕ FALTANTE' },
    reubicado:     { cls:'cic-reub', txt:'📍 REUBICADO' },
    reportado:     { cls:'cic-rep',  txt:'⚠ REPORTADO' },
    no_registrado: { cls:'cic-norg', txt:'❌ NO REGISTRADO' }
  };
  const p = pills[estado] || pills.pendiente;
  const item = listaCiclico(sesion.tipo).find(it=>it.id===id);
  let desc = '', car1 = '';
  if(item){
    desc = sesion.tipo==='nucleo' ? `${item.marca||''} ${item.modelo||''}`.trim() : (item.tipo||'');
    const c1 = (item.cars||[])[0];
    if(c1 && c1.v) car1 = `${c1.n||'CAR1'}: ${c1.v}`;
  }
  return `<div class="cic-fila">
    <div style="display:flex;justify-content:space-between;align-items:center">
      <span class="id">${esc(id)}</span>
      <span class="cic-pill ${p.cls}">${p.txt}</span>
    </div>
    ${(desc||car1) ? `<div class="meta" style="font-size:12px;margin-top:3px">${esc(desc)}${desc&&car1?' · ':''}${esc(car1)}</div>` : ''}
  </div>`;
}
function mensajeCicloUltimo(u){
  const map = {
    confirmado:    `✓ ${esc(u.id)} confirmado en esta ubicación.`,
    no_registrado: `❌ ${esc(u.id)} no está registrado en el sistema.`,
    reubicado:     `📍 ${esc(u.id)} reubicado — estaba en ${esc(u.ubicActual)}.`,
    reportado:     `⚠ ${esc(u.id)} reportado — estaba en ${esc(u.ubicActual)}.`
  };
  return map[u.estado] || '';
}
function filaHistorialCiclico(s){
  const total = s.esperados.length;
  const todasClaves = Object.keys(s.resultados);
  const confirmados = s.esperados.filter(id=>s.resultados[id]?.estado==='confirmado').length;
  const faltantes   = s.esperados.filter(id=>s.resultados[id]?.estado==='faltante').length;
  const reubicados  = todasClaves.filter(id=>s.resultados[id].estado==='reubicado').length;
  const reportados  = todasClaves.filter(id=>s.resultados[id].estado==='reportado').length;
  const cumpTxt = s.estado==='abierto' ? 'EN CURSO' : (s.cumplimiento!=null ? s.cumplimiento.toFixed(1)+'%' : '—');
  const cumpCls = s.estado==='abierto' ? 'cic-pend' : (s.cumplimiento>=90 ? 'cic-ok' : s.cumplimiento>=70 ? 'cic-reub' : 'cic-falt');
  const btnElim = esAdmin()
    ? `<button onclick="event.stopPropagation();eliminarCiclico('${s.id}')" title="Eliminar conteo" style="border:none;background:transparent;color:var(--rojo);font-size:16px;cursor:pointer;padding:0 2px">🗑</button>`
    : '';
  return `<div class="cic-hist-fila" onclick="verDetalleCiclico('${s.id}')" style="cursor:pointer">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
      <b>${esc(s.ubic)} · ${s.tipo==='nucleo'?'Núcleos':'Partes'}</b>
      <span style="display:flex;align-items:center;gap:6px">
        <span class="cic-pill ${cumpCls}">${cumpTxt}</span>
        ${btnElim}
      </span>
    </div>
    <div class="meta">${esc(s.fecha)}${s.fechaCierre?' → '+esc(s.fechaCierre):''} · 👤 ${esc(s.resp)}</div>
    <div class="meta">${total} esperados · ${confirmados} confirmados · ${faltantes} faltantes · ${reubicados} reubicados · ${reportados} reportados</div>
    <div class="meta" style="font-size:11px;color:#9AA0A8;margin-top:4px">Toca para ver el detalle →</div>
  </div>`;
}
async function iniciarCiclico(){
  const tipo = $('#cic-tipo').value;
  const ubic = mayus($('#cic-ubic').value.trim());
  if(!ubic){ alert('Elige o escribe una ubicación.'); return; }
  const lista = listaCiclico(tipo);
  const esperados = lista.filter(it=>itemDisponibleCiclico(it,tipo) && mayus(it.ubic||'')===ubic).map(it=>it.id);
  const sesion = {
    id: 'CIC-'+Date.now()+'-'+Math.floor(Math.random()*9999),
    tipo, ubic, fecha: hoy(), resp: USUARIO ? USUARIO.nombre : '',
    estado: 'abierto', fechaCierre: '',
    esperados, resultados: {}, cumplimiento: null
  };
  D.ciclicos.unshift(sesion);
  await persistir('ciclico', sesion);
  cicloActivo = sesion.id; cicloIrregularidad = null; cicloUltimo = null; cicloPrefijoNucleo = 'TR';
  render();
}
/* Prefijo precargado en el campo de escaneo, para no tener que escribirlo
   cada vez: fijo "PRT-" para partes; para núcleos alterna TR-/DF- según
   cicloPrefijoNucleo, ya que ambos conviven en una misma ubicación. */
function prefijoCiclico(sesion){
  if(!sesion) return '';
  if(sesion.tipo==='parte') return 'PRT-';
  return (cicloPrefijoNucleo==='DF' ? 'DF-' : 'TR-') + hoy().slice(0,4) + '-';
}
function cambiarPrefijoCiclico(p){ cicloPrefijoNucleo = p; render(); }
function escanearCiclico(){
  const el = $('#cic-input'); if(!el) return;
  const sesion = D.ciclicos.find(s=>s.id===cicloActivo);
  const prefijo = sesion ? mayus(prefijoCiclico(sesion)) : '';
  let codigo = mayus(el.value.trim());
  /* Si el código ya trae el prefijo precargado duplicado al inicio (p.ej.
     un escáner o un copiar/pegar que incluye el prefijo completo sobre el
     que ya estaba precargado), se quita la repetición antes de buscarlo. */
  if(prefijo && codigo.startsWith(prefijo+prefijo)) codigo = codigo.slice(prefijo.length);
  if(!codigo || codigo===prefijo) return;
  el.value = sesion ? prefijoCiclico(sesion) : ''; el.focus();
  procesarEscaneoCiclico(codigo);
}
async function procesarEscaneoCiclico(codigo){
  const sesion = D.ciclicos.find(s=>s.id===cicloActivo);
  if(!sesion) return;
  const lista = listaCiclico(sesion.tipo);
  const item = lista.find(it=>mayus(it.id)===codigo);
  if(!item){
    sesion.resultados[codigo] = { estado:'no_registrado', ubicOriginal:'', notas:'', fecha:new Date().toISOString() };
    cicloUltimo = { id:codigo, estado:'no_registrado' };
    await persistir('ciclico', sesion);
    render();
    return;
  }
  const ubicItem = mayus(item.ubic||'');
  if(ubicItem === sesion.ubic){
    sesion.resultados[item.id] = { estado:'confirmado', ubicOriginal:ubicItem, notas:'', fecha:new Date().toISOString() };
    cicloUltimo = { id:item.id, estado:'confirmado' };
    await persistir('ciclico', sesion);
    render();
  } else {
    cicloIrregularidad = { codigo:item.id, ubicActual:ubicItem };
    render();
  }
}
async function corregirIrregularidadCiclico(){
  const sesion = D.ciclicos.find(s=>s.id===cicloActivo);
  if(!sesion || !cicloIrregularidad) return;
  const { codigo, ubicActual } = cicloIrregularidad;
  const lista = listaCiclico(sesion.tipo);
  const item = lista.find(it=>it.id===codigo);
  if(item){
    const ubicOriginal = item.ubic;
    item.ubic = sesion.ubic;
    await persistir(sesion.tipo, item);
    mov(item.id, ubicOriginal, sesion.ubic, 'Conteo cíclico — ubicación corregida');
  }
  sesion.resultados[codigo] = { estado:'reubicado', ubicOriginal:ubicActual, notas:'', fecha:new Date().toISOString() };
  cicloUltimo = { id:codigo, estado:'reubicado', ubicActual };
  await persistir('ciclico', sesion);
  cicloIrregularidad = null;
  render();
}
async function reportarIrregularidadCiclico(){
  const sesion = D.ciclicos.find(s=>s.id===cicloActivo);
  if(!sesion || !cicloIrregularidad) return;
  const { codigo, ubicActual } = cicloIrregularidad;
  const nota = prompt('Nota (opcional) sobre esta irregularidad:') || '';
  sesion.resultados[codigo] = { estado:'reportado', ubicOriginal:ubicActual, notas:nota, fecha:new Date().toISOString() };
  cicloUltimo = { id:codigo, estado:'reportado', ubicActual };
  await persistir('ciclico', sesion);
  cicloIrregularidad = null;
  render();
}
function cancelarIrregularidadCiclico(){ cicloIrregularidad = null; render(); }
async function cerrarCiclico(){
  const sesion = D.ciclicos.find(s=>s.id===cicloActivo);
  if(!sesion) return;
  pedirConfirm(
    '¿Cerrar conteo?',
    'Lo que no se haya escaneado quedará marcado como faltante. Esta acción no se puede deshacer.',
    async ()=>{
      sesion.esperados.forEach(id=>{
        if(!sesion.resultados[id]) sesion.resultados[id] = { estado:'faltante', ubicOriginal:sesion.ubic, notas:'', fecha:new Date().toISOString() };
      });
      const confirmados = sesion.esperados.filter(id=>sesion.resultados[id]?.estado==='confirmado').length;
      sesion.cumplimiento = sesion.esperados.length ? (confirmados/sesion.esperados.length*100) : 100;
      sesion.estado = 'cerrado';
      sesion.fechaCierre = hoy();
      await persistir('ciclico', sesion);
      cicloActivo = null; cicloIrregularidad = null; cicloUltimo = null;
      render();
    }
  );
}
/* Cancelar: descarta el conteo por completo, sin dejar ningún rastro
   (por si el operador se equivocó de tipo o ubicación al iniciarlo). */
function cancelarCiclico(){
  const sesion = D.ciclicos.find(s=>s.id===cicloActivo);
  if(!sesion) return;
  pedirConfirm(
    '¿Cancelar este conteo?',
    'Se eliminará por completo y no se generará ningún reporte ni registro en el historial.',
    async ()=>{
      D.ciclicos = D.ciclicos.filter(s=>s.id!==sesion.id);
      await eliminar(sesion.id);
      cicloActivo = null; cicloIrregularidad = null; cicloUltimo = null;
      render();
    }
  );
}
/* Reiniciar: borra todo lo escaneado hasta ahora, pero mantiene la misma
   sesión (tipo, ubicación y lista esperada) para volver a empezar. */
function reiniciarCiclico(){
  const sesion = D.ciclicos.find(s=>s.id===cicloActivo);
  if(!sesion) return;
  pedirConfirm(
    '¿Reiniciar el conteo?',
    'Se borrará todo lo escaneado hasta ahora en esta sesión. La ubicación y el tipo se mantienen.',
    async ()=>{
      sesion.resultados = {};
      await persistir('ciclico', sesion);
      cicloIrregularidad = null; cicloUltimo = null;
      render();
    }
  );
}
/* Eliminar un conteo ya del historial — solo admin. */
function eliminarCiclico(id){
  if(!esAdmin()) return;
  pedirConfirm(
    '¿Eliminar este conteo del historial?',
    'Esta acción no se puede deshacer.',
    async ()=>{
      D.ciclicos = D.ciclicos.filter(s=>s.id!==id);
      await eliminar(id);
      render();
    }
  );
}
function verDetalleCiclico(id){ cicloDetalle = id; render(); }
function volverDetalleCiclico(){ cicloDetalle = null; render(); }
/* Reabrir un conteo ya cerrado para corregirlo — solo admin. Lo vuelve a
   dejar "abierto" y lo retoma en la pantalla de escaneo normal; al
   Finalizar de nuevo se recalcula el % de cumplimiento. */
function reabrirCiclico(id){
  if(!esAdmin()) return;
  const sesion = D.ciclicos.find(s=>s.id===id);
  if(!sesion) return;
  pedirConfirm(
    '¿Reabrir este conteo?',
    'Podrás volver a escanear y corregir resultados. Al finalizar se recalculará el % de cumplimiento.',
    async ()=>{
      sesion.estado = 'abierto';
      sesion.fechaCierre = '';
      await persistir('ciclico', sesion);
      cicloActivo = sesion.id; cicloDetalle = null; cicloIrregularidad = null; cicloUltimo = null; cicloPrefijoNucleo = 'TR';
      render();
    }
  );
}

/* =====================================================================
   FORMULARIOS — helpers
   ===================================================================== */
function abrirHoja(html){ fotoPend=null; $('#panel').innerHTML=html; $('#hoja').classList.add('abierta'); window.scrollTo(0,0); }
function cerrarHoja(){ $('#hoja').classList.remove('abierta'); }

/* Bloque de características genérico */
function camposCars(nombres){
  return `<div class="carbloque"><div class="titulo">Características</div>
    ${[0,1,2,3,4].map(i=>`<div class="carfila">
      <input id="cn${i}" placeholder="NOMBRE" value="${esc(nombres[i]||'')}">
      <input id="cv${i}" placeholder="VALOR / MEDIDA">
    </div>`).join('')}</div>`;
}
const leerCars = () => [0,1,2,3,4].map(i=>({n:mayus($('#cn'+i).value.trim()), v:mayus($('#cv'+i).value.trim())}));
/* soloVacios=true: no pisa un nombre de característica que ya tenga
   valor (usado al editar una parte existente, para no perder nombres
   personalizados ya guardados como "# TAPA DE CILINDRO"). */
function ponSug(t, soloVacios){
  const s = SUG[t]||SUG._def;
  [0,1,2,3,4].forEach(i=>{
    const el = $('#cn'+i);
    if(!soloVacios || !el.value) el.value = s[i]||'';
  });
  /* bloque-mack solo existe en formulario de núcleo — onMarcaCambio() lo maneja */
}

/* bloqueCoplin y bloqueCorona eliminados:
   Los campos TH, Cruz, Pista, Ratio etc. se manejan mediante
   camposCars() con sugerencias precargadas vía ponSug(). */

/* Bloque de modelos compatibles */
function bloqueModelos(seleccionados){
  const sel = seleccionados||[];
  return `<div style="margin-top:10px">
    <label>Modelos compatibles</label>
    <div class="modelos-wrap" id="modelos-lista">
      ${MODELOS_LISTA.map(m=>`<label><input type="checkbox" value="${esc(m)}" ${sel.includes(m)?'checked':''}> ${esc(m)}</label>`).join('')}
    </div>
    <div class="modelos-add">
      <input id="modelo-nuevo" placeholder="AGREGAR MODELO…">
      <button type="button" onclick="agregarModelo()">+ Agregar</button>
    </div>
  </div>`;
}
function agregarModelo(){
  const v = mayus($('#modelo-nuevo').value.trim()); if(!v) return;
  if(!MODELOS_LISTA.includes(v)){ MODELOS_LISTA.push(v); guardarModelosLocal(); }
  const wrap = $('#modelos-lista'); if(!wrap) return;
  const lbl = document.createElement('label');
  lbl.innerHTML = `<input type="checkbox" value="${esc(v)}" checked> ${esc(v)}`;
  wrap.appendChild(lbl); $('#modelo-nuevo').value='';
}
function leerModelos(){
  const checks = document.querySelectorAll('#modelos-lista input[type=checkbox]:checked');
  return [...checks].map(c=>c.value);
}



/* Campos MACK Diferencial */
const bloqueMack = (esNuevo) => `
  <div class="bloque-especial" id="bloque-mack">
    <div class="titulo">Diferencial MACK — campos específicos</div>
    <label>Ratio</label><input id="mack-ratio" placeholder="Ej: 3.70">
    <div class="fila2">
      <div><label>TH flecha (dientes)</label><input id="mack-th-flecha" type="number" inputmode="numeric"></div>
      <div><label>OTH coplín (dientes)</label><input id="mack-th-coplin" type="number" inputmode="numeric"></div>
    </div>
    <div class="fila2">
      <div><label>N° parte corona</label><input id="mack-npc"></div>
      <div><label>N° parte piñón</label><input id="mack-npp"></div>
    </div>
    <div class="fila2">
      <div><label>N° atravesado</label><input id="mack-nat"></div>
      <div><label>N° bull gear</label><input id="mack-nbg"></div>
    </div>
  </div>`;

function leerMack(){
  const b = $('#bloque-mack'); if(!b) return null;
  return {
    ratio:$('#mack-ratio')?.value, thFlecha:$('#mack-th-flecha')?.value,
    thCoplin:$('#mack-th-coplin')?.value, npc:$('#mack-npc')?.value,
    npp:$('#mack-npp')?.value, nat:$('#mack-nat')?.value, nbg:$('#mack-nbg')?.value
  };
}
function cargarMack(data){
  if(!data||!$('#bloque-mack')) return;
  if($('#mack-ratio')) $('#mack-ratio').value=data.ratio||'';
  if($('#mack-th-flecha')) $('#mack-th-flecha').value=data.thFlecha||'';
  if($('#mack-th-coplin')) $('#mack-th-coplin').value=data.thCoplin||'';
  if($('#mack-npc')) $('#mack-npc').value=data.npc||'';
  if($('#mack-npp')) $('#mack-npp').value=data.npp||'';
  if($('#mack-nat')) $('#mack-nat').value=data.nat||'';
  if($('#mack-nbg')) $('#mack-nbg').value=data.nbg||'';
}

/* detectar si es marca MACK para mostrar bloque especial */
function onMarcaCambio(){
  const v = mayus($('#f-marca')?.value||'');
  const bm = $('#bloque-mack');
  const tipo = $('#f-tipo')?.value||'';
  if(bm) bm.style.display = (v.includes('MACK') && tipo==='Diferencial') ? 'block' : 'none';
}

/* =====================================================================
   FORMULARIO NÚCLEO
   ===================================================================== */
function formNucleo(editId){
  const e = editId ? D.nucleos.find(x=>x.id===editId) : null;
  abrirHoja(`
    <h2>${e ? 'EDITAR '+esc(e.id) : 'NUEVO NÚCLEO'} <button class="x" onclick="cerrarHoja()">✕</button></h2>
    ${bloqueFoto()}
    <label>Tipo</label>
    <select id="f-tipo" onchange="ponSugNucleo()">
      <option>Transmisión</option><option>Diferencial</option>
    </select>
    <!-- ponSugNucleo() llama actualizarOpcionesPosicion() al cambiar tipo -->
    <div class="fila2">
      <div><label>Marca</label><input id="f-marca" placeholder="EATON, ROCKWELL, MACK…" oninput="onMarcaCambio()"></div>
      <div><label>Modelo</label><input id="f-modelo" placeholder="FRO-15210C"></div>
    </div>
    <div class="fila2">
      <div><label>Posición</label>
        <select id="f-posicion"><option value="">— Sin especificar —</option><option>Delantero</option><option>Trasero</option></select>
        <!-- opciones se actualizan con actualizarOpcionesPosicion() -->
      </div>
      <div><label>N° serie</label><input id="f-serie"></div>
    </div>
    <label>Ubicación / estante</label><input id="f-ubic" list="dl-ubic" placeholder="A20, TRI-01…">
    <label>Fecha de ingreso</label>
    <input type="datetime-local" id="f-fecha" value="${ahoraLocal()}">
    <label>Estado visual</label><input id="f-estado" placeholder="CORROSIÓN LEVE, CARCASA ÍNTEGRA…">
    ${esSup() ? `<label>Precio estimado de venta (Lps)</label><input id="f-precio" type="number" inputmode="numeric" placeholder="0">` : ''}
    ${bloqueMack()}
    ${camposCars(SUG['Transmisión'])}
    <label>Notas</label><textarea id="f-notas" rows="2"></textarea>
    <button class="guardar" id="btn-g" onclick="guardarNucleo(this,'${editId||''}')">${e ? 'Guardar cambios' : 'Guardar núcleo'}</button>`);

  /* Ajustar opciones de posición y ocultar MACK por defecto */
  actualizarOpcionesPosicion();
  $('#bloque-mack').style.display='none';

  if(e){
    $('#f-tipo').value = e.tipo||'Transmisión';
    actualizarOpcionesPosicion();   // ajustar opciones antes de asignar valor guardado
    $('#f-marca').value = e.marca||''; $('#f-modelo').value = e.modelo||'';
    $('#f-posicion').value = e.posicion||''; $('#f-serie').value = e.serie||'';
    $('#f-ubic').value = e.ubic||''; $('#f-estado').value = e.estado||'';
    if($('#f-precio')) $('#f-precio').value = e.precio||'';
    $('#f-notas').value = e.notas||'';
    if(e.fecha) $('#f-fecha').value = e.fecha.length===10 ? e.fecha+'T00:00' : e.fecha;
    [0,1,2,3,4].forEach(i=>{ $('#cn'+i).value=''; $('#cv'+i).value=''; });
    (e.cars||[]).slice(0,5).forEach((c,i)=>{ $('#cn'+i).value=c.n||''; $('#cv'+i).value=c.v||''; });
    if(e.foto){ const p=$('#foto-prev'); p.src=e.foto; p.style.display='block'; $('#fotobtn-txt').textContent='✓ Ya tiene foto — tocar para cambiar'; }
    onMarcaCambio();
    if(e.mack) cargarMack(e.mack);
  }
}
/* Opciones de Posición según tipo:
   Diferencial  → Delantero | Trasero
   Transmisión  → Delantera | Trasera | Intermedia (posición de palanca) */
function actualizarOpcionesPosicion(){
  const sel = $('#f-posicion'); if(!sel) return;
  const tipo = $('#f-tipo')?.value||'Transmisión';
  const actual = sel.value;
  if(tipo==='Diferencial'){
    sel.innerHTML = `<option value="">— Sin especificar —</option>
      <option>Delantero</option><option>Trasero</option>`;
  } else {
    sel.innerHTML = `<option value="">— Sin especificar —</option>
      <option>Delantera</option><option>Trasera</option><option>Intermedia</option>`;
  }
  /* Restaurar valor si todavía aplica */
  if([...sel.options].some(o=>o.value===actual)) sel.value=actual;
}

function ponSugNucleo(){
  const t = $('#f-tipo')?.value||'Transmisión';
  ponSug(t);
  actualizarOpcionesPosicion();
  onMarcaCambio();
}
async function guardarNucleo(btn, editId){
  btn.disabled=true; btn.textContent='Guardando…';
  const fechaVal = $('#f-fecha').value || ahoraLocal();
  const fechaGuardar = fechaVal.slice(0,10);
  const mack = leerMack();

  if(editId){
    const n = D.nucleos.find(x=>x.id===editId); if(!n){ cerrarHoja(); return; }
    const nuevaFoto = await subirFoto(editId); if(nuevaFoto) n.foto=nuevaFoto;
    const ubicAnt = n.ubic;
    n.tipo=$('#f-tipo').value; n.marca=mayus($('#f-marca').value.trim()); n.modelo=mayus($('#f-modelo').value.trim());
    n.posicion=$('#f-posicion').value; n.serie=mayus($('#f-serie').value.trim());
    n.estado=mayus($('#f-estado').value.trim()); n.cars=leerCars();
    n.ubic=mayus($('#f-ubic').value.trim())||n.ubic; n.notas=mayus($('#f-notas').value.trim());
    if($('#f-precio')) n.precio=$('#f-precio').value; n.fecha=fechaGuardar;
    if(mack && Object.values(mack).some(v=>v)) n.mack=mack;
    await persistir('nucleo', n);
    if(n.ubic!==ubicAnt) mov(editId, ubicAnt, n.ubic, 'Cambio de ubicación (edición)', fechaGuardar);
    cerrarHoja(); render(); pintarUbic(); return;
  }
  const tipo = $('#f-tipo').value;
  const id = await generarIdNucleo(tipo);
  const foto = await subirFoto(id);
  const ubic = mayus($('#f-ubic').value.trim())||'REC-01';
  const n = {
    id, tipo, fecha:fechaGuardar,
    marca:mayus($('#f-marca').value.trim()), modelo:mayus($('#f-modelo').value.trim()),
    posicion:$('#f-posicion').value, serie:mayus($('#f-serie').value.trim()),
    estado:mayus($('#f-estado').value.trim()), cars:leerCars(), foto, precio:$('#f-precio')?.value||'',
    ubic, zona:'Recibido', resp:USUARIO?USUARIO.nombre:'', notas:mayus($('#f-notas').value.trim())
  };
  if(mack && Object.values(mack).some(v=>v)) n.mack=mack;
  await crearNuevo('nucleo', n, () => generarIdNucleo(tipo));
  D.nucleos.unshift(n);
  mov(n.id, 'INGRESO', ubic, 'REGISTRO DE NÚCLEO RECIBIDO', fechaGuardar);
  cerrarHoja(); tab='nucleos'; marcarTab(); render(); pintarUbic();
}

/* =====================================================================
   RE-MANUFACTURA
   ===================================================================== */
function enviarARemfg(id){
  const n = D.nucleos.find(x=>x.id===id); if(!n) return;
  abrirHoja(`
    <h2>🔧 ENVIAR A RE-MANUFACTURA <button class="x" onclick="cerrarHoja()">✕</button></h2>
    <div class="nota-remfg">El núcleo <b>${esc(id)}</b> será marcado como "Re-manufactura" y su ubicación cambiará a TALLER ZAPOTAL. El precio y fechas de proceso se registran después del diagnóstico.</div>
    <label>Ubicación inicial</label>
    <input id="rm-ubic" value="TALLER ZAPOTAL" list="dl-ubic">
    <label>Observaciones iniciales (opcional)</label>
    <textarea id="rm-notas" rows="2" placeholder="ESTADO AL INGRESO A TALLER…"></textarea>
    <label>Fecha de ingreso a taller</label>
    <input type="datetime-local" id="rm-fecha" value="${ahoraLocal()}">
    <button class="guardar morado" onclick="confirmarRemfg('${id}')">Confirmar envío a re-manufactura</button>`);
}
async function confirmarRemfg(id){
  const n = D.nucleos.find(x=>x.id===id); if(!n) return;
  const ubicAnt = n.ubic;
  const ubic = mayus($('#rm-ubic').value.trim())||'TALLER ZAPOTAL';
  const notas = mayus($('#rm-notas').value.trim());
  const fecha = $('#rm-fecha').value.slice(0,10)||hoy();
  n.zona='Re-manufactura'; n.ubic=ubic; n.zonaRemfg=ubic;
  /* Inicializar objeto de fechas de proceso */
  n.remfgDatos = {
    fechaIngreso: fecha,
    notasIngreso: notas,
    fechaDiagnostico: '',
    fechaRepuestosRTD: '',
    fechaRepuestosBM: '',
    fechaRepuestosCL: '',
    fechaCompletado: '',
    precio: '',
    notasDiagnostico: ''
  };
  await persistir('nucleo', n);
  mov(id, ubicAnt, ubic, 'ENVIADO A RE-MANUFACTURA' + (notas?' — '+notas:''), fecha);
  cerrarHoja(); tab='remfg'; marcarTab(); render(); pintarUbic();
}
function editarRemfg(id){
  const n = D.nucleos.find(x=>x.id===id); if(!n) return;
  const d = n.remfgDatos || {};
  abrirHoja(`
    <h2>🔧 DATOS RE-MANUFACTURA <button class="x" onclick="cerrarHoja()">✕</button></h2>
    <div class="nota-remfg"><b>${esc(n.marca)} ${esc(n.modelo)}</b> · ${esc(id)}</div>

    ${esSup() ? `<div class="carbloque" style="background:#EDE5F7;border:1.5px solid var(--morado)">
      <div class="titulo" style="color:var(--morado)">💰 Costos</div>
      <label>Precio de re-manufactura (Lps)</label>
      <input id="re-precio" type="number" inputmode="numeric" placeholder="0" value="${esc(d.precio||'')}">
      <label>Notas de cotización / diagnóstico</label>
      <textarea id="re-notas-diag" rows="3" placeholder="REPUESTOS REQUERIDOS, COSTO DE MANO DE OBRA…">${esc(d.notasDiagnostico||'')}</textarea>
    </div>` : ''}

    <div class="carbloque" style="background:#EDE5F7;border:1.5px solid var(--morado);margin-top:10px">
      <div class="titulo" style="color:var(--morado)">📅 Fechas del proceso</div>
      <div class="fila2">
        <div>
          <label>Fecha de ingreso</label>
          <input type="date" id="re-f-ingreso" value="${esc(d.fechaIngreso||'')}">
        </div>
        <div>
          <label>Fecha de diagnóstico</label>
          <input type="date" id="re-f-diagnostico" value="${esc(d.fechaDiagnostico||'')}">
        </div>
      </div>
      <div class="titulo" style="margin-top:12px">Entrega de repuestos por departamento</div>
      <div class="fila3" style="margin-top:8px">
        <div>
          <label>RTD</label>
          <input type="date" id="re-f-repuestos-rtd" value="${esc(d.fechaRepuestosRTD||'')}">
        </div>
        <div>
          <label>Bodega mayoreo (BM)</label>
          <input type="date" id="re-f-repuestos-bm" value="${esc(d.fechaRepuestosBM||'')}">
        </div>
        <div>
          <label>Compra local (CL)</label>
          <input type="date" id="re-f-repuestos-cl" value="${esc(d.fechaRepuestosCL||'')}">
        </div>
      </div>
      <div class="fila2" style="margin-top:8px">
        <div>
          <label>Fecha completado</label>
          <input type="date" id="re-f-completado" value="${esc(d.fechaCompletado||'')}">
        </div>
      </div>
    </div>

    <label style="margin-top:14px">Ubicación actual</label>
    <input id="re-ubic" value="${esc(n.ubic||'TALLER ZAPOTAL')}" list="dl-ubic">
    <button class="guardar morado" onclick="guardarDatosRemfg('${id}')">Guardar cambios</button>`);
}
async function guardarDatosRemfg(id){
  const n = D.nucleos.find(x=>x.id===id); if(!n) return;
  const ubicAnt = n.ubic;
  const ubic = mayus($('#re-ubic').value.trim())||n.ubic;
  n.ubic = ubic;
  n.remfgDatos = {
    fechaIngreso:      $('#re-f-ingreso').value     || (n.remfgDatos?.fechaIngreso||''),
    fechaDiagnostico:  $('#re-f-diagnostico').value || '',
    fechaRepuestosRTD: $('#re-f-repuestos-rtd').value || '',
    fechaRepuestosBM:  $('#re-f-repuestos-bm').value  || '',
    fechaRepuestosCL:  $('#re-f-repuestos-cl').value  || '',
    /* Registros antiguos con una sola fecha de repuestos (antes de
       separar por RTD/BM/CL) — se conserva para no perder el dato. */
    fechaRepuestos:    n.remfgDatos?.fechaRepuestos || '',
    fechaCompletado:   $('#re-f-completado').value  || '',
    /* Los campos re-precio/re-notas-diag no existen en el formulario para
       operadores (esSup()===false) — se conserva lo que ya había en vez
       de borrarlo por no estar presente. */
    precio:            $('#re-precio') ? ($('#re-precio').value||'') : (n.remfgDatos?.precio||''),
    notasDiagnostico:  $('#re-notas-diag') ? mayus($('#re-notas-diag').value.trim()) : (n.remfgDatos?.notasDiagnostico||''),
    notasIngreso:      n.remfgDatos?.notasIngreso   || ''
  };
  /* Compatibilidad hacia atrás: también actualizar campo legacy */
  n.precioRemfg = n.remfgDatos.precio;
  await persistir('nucleo', n);
  if(ubic !== ubicAnt) mov(id, ubicAnt, ubic, 'CAMBIO DE UBICACIÓN EN RE-MANUFACTURA');
  cerrarHoja(); render();
}

function devolverFlujo(id){
  const n = D.nucleos.find(x=>x.id===id); if(!n) return;
  pedirConfirm(
    '¿Devolver al flujo?',
    `El núcleo ${id} saldrá de re-manufactura. Podrás elegir: Desmontarlo en partes, o devolverlo como Recibido.`,
    ()=>{
      abrirHoja(`
        <h2>DEVOLVER AL FLUJO <button class="x" onclick="cerrarHoja()">✕</button></h2>
        <div class="nota-origen">Núcleo <b>${esc(id)}</b> — selecciona el estado al que regresa.</div>
        <label>Estado</label>
        <select id="rv-zona">
          <option value="Recibido">Recibido — volver a evaluación</option>
          <option value="Desmontado">Desmontado — proceder a extraer partes</option>
          <option value="Scrap">Scrap — chatarra</option>
        </select>
        <label>Ubicación</label>
        <input id="rv-ubic" value="${esc(n.ubic)}" list="dl-ubic">
        <label>Motivo de devolución</label>
        <textarea id="rv-notas" rows="2" placeholder="REMANUFACTURA DEMASIADO COSTOSA…"></textarea>
        <label>Fecha</label>
        <input type="datetime-local" id="rv-fecha" value="${ahoraLocal()}">
        <button class="guardar" onclick="confirmarDevolucion('${id}')">Confirmar devolución</button>`);
    }
  );
}
async function confirmarDevolucion(id){
  const n = D.nucleos.find(x=>x.id===id); if(!n) return;
  const ubicAnt = n.ubic;
  n.zona = $('#rv-zona').value;
  n.ubic = mayus($('#rv-ubic').value.trim())||ubicAnt;
  const motivo = mayus($('#rv-notas').value.trim())||'DEVUELTO DEL PROCESO DE RE-MANUFACTURA';
  const fecha = $('#rv-fecha').value.slice(0,10)||hoy();
  delete n.zonaRemfg; delete n.precioRemfg; delete n.notasRemfg;
  await persistir('nucleo', n);
  mov(id, 'TALLER ZAPOTAL', n.ubic, motivo, fecha);
  cerrarHoja(); tab='nucleos'; marcarTab(); render(); pintarUbic();
  if(n.zona==='Desmontado') formParte(id);
}
function venderNucleoRemfg(id){
  const n = D.nucleos.find(x=>x.id===id); if(!n) return;
  abrirHoja(`
    <h2>💰 VENTA DE RE-MFG <button class="x" onclick="cerrarHoja()">✕</button></h2>
    <div class="nota-remfg">Registrando venta del núcleo re-manufacturado <b>${esc(id)}</b>.</div>
    <label>Precio de venta (Lps)</label>
    <input id="vr-precio" type="number" inputmode="numeric" placeholder="0">
    <label>Cliente / Referencia</label>
    <input id="vr-cliente" placeholder="NOMBRE O REFERENCIA DEL CLIENTE">
    <label>Fecha de venta</label>
    <input type="datetime-local" id="vr-fecha" value="${ahoraLocal()}">
    <label>Notas adicionales</label>
    <textarea id="vr-notas" rows="2"></textarea>
    <button class="guardar morado" onclick="confirmarVentaRemfg('${id}')">Confirmar venta</button>`);
}
async function confirmarVentaRemfg(id){
  const n = D.nucleos.find(x=>x.id===id); if(!n) return;
  const precio = $('#vr-precio').value;
  const cliente = mayus($('#vr-cliente').value.trim());
  const notas = mayus($('#vr-notas').value.trim());
  const fecha = $('#vr-fecha').value.slice(0,10)||hoy();
  n.zona='Vendido - Re-manufactura'; n.ventaRemfg={precio,cliente,fecha,notas};
  await persistir('nucleo', n);
  mov(id, n.ubic, 'VENTA RE-MFG', `VENDIDO A ${cliente} - L ${precio}`, fecha);
  cerrarHoja(); render();
  alert(`✓ Venta registrada.\nNúcleo ${id} vendido a ${cliente} por L ${formatoMoneda(precio)}`);
}

/* =====================================================================
   FORMULARIO PARTE
   ===================================================================== */
function formParte(origen){
  abrirHoja(`
    <h2>NUEVA PARTE <button class="x" onclick="cerrarHoja()">✕</button></h2>
    ${origen?`<div class="nota-origen">ORIGEN: NÚCLEO ${esc(origen)} — trazabilidad ligada.</div>`:''}
    ${bloqueFoto()}
    <label>Tipo de pieza</label>
    <input id="p-tipo" list="dl-piezas" placeholder="CORONA-PIÑÓN, COPLÍN, EJE PRINCIPAL…" oninput="onTipoParte(this.value)">
    ${origen?'':`<label>ID núcleo de origen (opcional)</label><input id="p-origen" placeholder="TR-2026-08-0001">`}
    <div class="fila2">
      <div><label>Condición</label>
        <select id="p-cond">
          <option>USADO - BUEN ESTADO</option><option>USADO - REGULAR</option>
          <option>REPARACIÓN REQUERIDA</option><option>NUEVO</option>
        </select>
      </div>
      ${esSup() ? `<div><label>Precio sugerido (Lps)</label><input id="p-precio" type="number" inputmode="numeric"></div>` : ''}
    </div>
    <label>Ubicación / estante</label><input id="p-ubic" list="dl-ubic" placeholder="A3-02-05, E22…">
    <label>Fecha</label>
    <input type="datetime-local" id="p-fecha" value="${ahoraLocal()}">
    ${camposCars(SUG['Corona-Piñón'])}
    ${bloqueModelos()}
    <label>Notas</label><textarea id="p-notas" rows="2"></textarea>
    <button class="guardar" onclick="guardarParte(this,'${origen||''}')">Guardar parte</button>`);
}
function onTipoParte(val, soloVacios){
  /* Mapear el tipo escrito al key de SUG correspondiente */
  const t = mayus(val.trim());
  const keyMap = {
    'COPLÍN':'Coplín', 'COPLIN':'Coplín',
    'CORONA-PIÑÓN':'Corona-Piñón','CORONA PIÑÓN':'Corona-Piñón','CORONA PINON':'Corona-Piñón',
    'EJE PRINCIPAL (MAINSHAFT)':'Eje Principal (Mainshaft)',
    'EJE CONTRAMARCHA (COUNTERSHAFT)':'Eje Contramarcha (Countershaft)',
    'EJE DE ENTRADA (INPUT SHAFT)':'Eje de Entrada (Input Shaft)',
    'ENGRANE':'Engrane','PORTADIFERENCIAL':'Portadiferencial','RODAMIENTO':'Rodamiento',
    'TRANSMISIÓN':'Transmisión','TRANSMISION':'Transmisión',
    'DIFERENCIAL':'Diferencial'
  };
  const sugKey = keyMap[t] || val;
  ponSug(sugKey, soloVacios);
}
async function guardarParte(btn, origen){
  btn.disabled=true; btn.textContent='Guardando…';
  /* ID secuencial consultando Supabase para evitar colisiones */
  const id = await generarIdParte();
  const foto = await subirFoto(id);
  const ubic = mayus($('#p-ubic').value.trim())||'DSM-01';
  const orig = origen || (mayus($('#p-origen')?.value.trim()||''));
  const fechaVal = $('#p-fecha').value || ahoraLocal();
  const fechaGuardar = fechaVal.slice(0,10);
  const modelos = leerModelos();
  const p = {
    id, origen:orig, tipo:mayus($('#p-tipo').value.trim())||'PIEZA',
    cond:$('#p-cond').value, precio:$('#p-precio')?.value||'',
    cars:leerCars(), foto, ubic, fecha:fechaGuardar, venta:'Disponible',
    resp:USUARIO?USUARIO.nombre:'', notas:mayus($('#p-notas').value.trim()),
    modelos
  };
  await crearNuevo('parte', p, () => generarIdParte());
  D.partes.unshift(p);
  mov(p.id, orig?('DESARME '+orig):'INGRESO', ubic, 'PARTE CLASIFICADA Y ALMACENADA', fechaGuardar);
  cerrarHoja(); tab='partes'; marcarTab(); render(); pintarUbic();
}

function formEditarParte(id){
  const e = D.partes.find(x=>x.id===id); if(!e) return;
  abrirHoja(`
    <h2>EDITAR ${esc(e.id)} <button class="x" onclick="cerrarHoja()">✕</button></h2>
    ${bloqueFoto()}
    <label>Tipo de pieza</label>
    <input id="p-tipo" list="dl-piezas" oninput="onTipoParte(this.value)">
    <div class="fila2">
      <div><label>Condición</label>
        <select id="p-cond">
          <option>USADO - BUEN ESTADO</option><option>USADO - REGULAR</option>
          <option>REPARACIÓN REQUERIDA</option><option>NUEVO</option>
        </select>
      </div>
      ${esSup() ? `<div><label>Precio sugerido (Lps)</label><input id="p-precio" type="number" inputmode="numeric"></div>` : ''}
    </div>
    <label>Ubicación / estante</label><input id="p-ubic" list="dl-ubic">
    <label>Fecha del movimiento</label>
    <input type="datetime-local" id="p-fecha" value="${e.fecha?e.fecha+'T00:00':ahoraLocal()}">
    ${camposCars([])}
    ${bloqueModelos(e.modelos||[])}
    <label>Notas</label><textarea id="p-notas" rows="2"></textarea>
    <button class="guardar" onclick="guardarEdicionParte(this,'${id}')">Guardar cambios</button>`);

  $('#p-tipo').value=e.tipo||''; $('#p-cond').value=e.cond||'USADO - BUEN ESTADO';
  if($('#p-precio')) $('#p-precio').value=e.precio||''; $('#p-ubic').value=e.ubic||''; $('#p-notas').value=e.notas||'';
  (e.cars||[]).slice(0,5).forEach((c,i)=>{ $('#cn'+i).value=c.n||''; $('#cv'+i).value=c.v||''; });
  if(e.foto){ const p=$('#foto-prev'); p.src=e.foto; p.style.display='block'; $('#fotobtn-txt').textContent='✓ Ya tiene foto'; }

  /* Sugerir nombres de característica SOLO en los campos vacíos —
     nunca pisar un nombre que la parte ya tenía guardado. */
  onTipoParte(e.tipo||'', true);
}
async function guardarEdicionParte(btn, id){
  btn.disabled=true; btn.textContent='Guardando…';
  const p = D.partes.find(x=>x.id===id); if(!p){ cerrarHoja(); return; }
  const nuevaFoto = await subirFoto(id); if(nuevaFoto) p.foto=nuevaFoto;
  const ubicAnt = p.ubic;
  const fechaVal = $('#p-fecha').value||ahoraLocal();
  const fechaGuardar = fechaVal.slice(0,10);
  p.tipo=mayus($('#p-tipo').value.trim())||p.tipo; p.cond=$('#p-cond').value;
  if($('#p-precio')) p.precio=$('#p-precio').value; p.cars=leerCars();
  p.ubic=mayus($('#p-ubic').value.trim())||p.ubic; p.notas=mayus($('#p-notas').value.trim());
  p.fecha=fechaGuardar; p.modelos=leerModelos();
  await persistir('parte', p);
  if(p.ubic!==ubicAnt) mov(id, ubicAnt, p.ubic, 'CAMBIO DE UBICACIÓN (EDICIÓN)', fechaGuardar);
  cerrarHoja(); render(); pintarUbic();
}

/* verNucleoRemfg — alias que lleva a la pestaña de re-manufactura y hace scroll al núcleo */
function verNucleoRemfg(id){
  tab='remfg'; marcarTab(); render();
  setTimeout(()=>{
    const cards = document.querySelectorAll('#vista .card');
    for(const c of cards){ if(c.innerHTML.includes(id)){ c.scrollIntoView({behavior:'smooth',block:'center'}); break; } }
  }, 100);
}

/* =====================================================================
   ACCIONES EN NÚCLEOS
   ===================================================================== */
function desarmar(id){
  const n = D.nucleos.find(x=>x.id===id); if(!n) return;
  if(n.zona==='Re-manufactura'){
    alert('Este núcleo está en Re-manufactura. Usa "Devolver al flujo" para cambiar su estado antes de desmontarlo.');
    return;
  }
  pedirConfirm(
    '¿Desarmar núcleo?',
    `${id}: el núcleo pasará a "Desmontado" y podrás registrar sus partes. ¿Continuar?`,
    ()=>{
      n.zona='Desmontado'; persistir('nucleo', n);
      mov(id, n.ubic, n.ubic, 'INICIO DE DESARME — SE CONVIERTE EN PARTES');
      render(); formParte(id);
    }
  );
}

function formMover(id){
  const col = D.nucleos.find(x=>x.id===id)?'nucleo':'parte';
  const o = D.nucleos.find(x=>x.id===id)||D.partes.find(x=>x.id===id); if(!o) return;
  abrirHoja(`
    <h2>MOVER ${esc(id)} <button class="x" onclick="cerrarHoja()">✕</button></h2>
    <div class="meta" style="margin-bottom:8px">UBICACIÓN ACTUAL: <b>${esc(o.ubic)}</b></div>
    <label>Nueva ubicación</label>
    <input id="mv-ubic" list="dl-ubic" placeholder="A3-02, E22, TALLER ZAPOTAL…">
    <label>Motivo del traslado</label>
    <input id="mv-motivo" placeholder="TRASLADO EN BODEGA">
    <label>Fecha</label>
    <input type="datetime-local" id="mv-fecha" value="${ahoraLocal()}">
    <button class="guardar" onclick="confirmarMover('${id}','${col}')">Confirmar traslado</button>`);
}
async function confirmarMover(id, col){
  const o = col==='nucleo' ? D.nucleos.find(x=>x.id===id) : D.partes.find(x=>x.id===id);
  if(!o) return;
  const d = mayus($('#mv-ubic').value.trim()); if(!d){ alert('Escribe la ubicación destino.'); return; }
  const motivo = mayus($('#mv-motivo').value.trim())||'TRASLADO EN BODEGA';
  const fecha = $('#mv-fecha').value.slice(0,10)||hoy();
  mov(id, o.ubic, d, motivo, fecha);
  o.ubic=d; persistir(col, o); cerrarHoja(); render(); pintarUbic();
}


/* =====================================================================
   BODEGA DE CONSIGNACIÓN — funciones
   ===================================================================== */

/* Mueve una parte o núcleo a consignación */
function moverAConsig(col, id){
  const lista = col==='nucleo' ? D.nucleos : D.partes;
  const item = lista.find(x=>x.id===id); if(!item) return;
  if(enConsignacion(item)){
    alert('Este ítem ya está en consignación.'); return;
  }
  abrirHoja(`
    <h2>🏪 MOVER A CONSIGNACIÓN <button class="x" onclick="cerrarHoja()">✕</button></h2>
    <div class="nota-cons">
      <b>${esc(col==='nucleo'?item.marca+' '+item.modelo:item.tipo)}</b> — ${esc(id)}<br>
      Pasará a la Bodega de Consignación. Quedará registrado con la semana de envío actual.
    </div>
    <label>Fecha de envío</label>
    <input type="datetime-local" id="cs-fecha" value="${ahoraLocal()}">
    <label>Notas (opcional)</label>
    <textarea id="cs-notas" rows="2" placeholder="LOTE, REFERENCIA DE REMISIÓN…"></textarea>
    <button class="guardar" style="background:var(--verde-cons)" onclick="confirmarMoverAConsig('${col}','${id}')">
      Confirmar envío a consignación
    </button>`);
}

async function confirmarMoverAConsig(col, id){
  const lista = col==='nucleo' ? D.nucleos : D.partes;
  const item = lista.find(x=>x.id===id); if(!item) return;
  const fechaVal = $('#cs-fecha').value || ahoraLocal();
  const fecha = fechaVal.slice(0,10);
  const notas = mayus($('#cs-notas').value.trim());
  const ubicAnt = item.ubic;

  item.consig = {
    activo: true,
    fechaEnvio: fecha,
    semana: semanaKey(fecha),
    notas,
    resp: USUARIO ? USUARIO.nombre : ''
  };
  item.ubic = 'BODEGA CONSIGNACION';

  /* Para núcleos: actualizar zona */
  if(col==='nucleo') item.zona = 'Consignación';

  await persistir(col, item);
  mov(id, ubicAnt, 'BODEGA CONSIGNACION',
    'ENVIADO A CONSIGNACIÓN' + (notas?' — '+notas:''), fecha);
  cerrarHoja();
  tab='cons'; marcarTab(); render(); pintarUbic();
}

/* Marcar ítem como vendido DENTRO de consignación */
async function venderEnConsig(col, id){
  const lista = col==='nucleo' ? D.nucleos : D.partes;
  const item = lista.find(x=>x.id===id); if(!item) return;
  pedirConfirm(
    '¿Marcar como vendido?',
    `El ítem ${id} se marcará como vendido en consignación. Los vendedores registran el precio en su sistema.`,
    async ()=>{
      if(col==='nucleo'){
        item.zona = 'Vendido - Consignación';
      } else {
        item.venta = 'Vendido';
      }
      item.consig.fechaVenta = hoy();
      await persistir(col, item);
      mov(id, 'BODEGA CONSIGNACION', 'VENTA CONSIGNACIÓN', 'VENDIDO EN BODEGA DE CONSIGNACIÓN');
      render();
    }
  );
}

/* Revertir venta (error de registro) */
async function revertirVentaCons(col, id){
  const lista = col==='nucleo' ? D.nucleos : D.partes;
  const item = lista.find(x=>x.id===id); if(!item) return;
  pedirConfirm(
    '¿Revertir venta?',
    `El ítem ${id} volverá a estado "En consignación".`,
    async ()=>{
      if(col==='nucleo'){
        item.zona = 'Consignación';
      } else {
        item.venta = 'Disponible';
      }
      delete item.consig.fechaVenta;
      await persistir(col, item);
      render();
    }
  );
}

/* Quitar de consignación — devolver a bodega principal */
async function quitarDeConsig(col, id){
  const lista = col==='nucleo' ? D.nucleos : D.partes;
  const item = lista.find(x=>x.id===id); if(!item) return;
  if(!enConsignacion(item)){ render(); return; }
  abrirHoja(`
    <h2>↩ DEVOLVER A BODEGA <button class="x" onclick="cerrarHoja()">✕</button></h2>
    <div class="nota-cons" style="background:#FFF0E6;border-color:var(--naranja);color:#5C2A00">
      El ítem <b>${esc(id)}</b> saldrá de consignación y volverá al inventario de bodega.
    </div>
    <label>Motivo de devolución</label>
    <textarea id="qc-motivo" rows="2" placeholder="CLIENTE RECHAZÓ, EXCESO DE INVENTARIO…"></textarea>
    <label>Ubicación destino</label>
    <input id="qc-ubic" list="dl-ubic" placeholder="A20, DSM-01…">
    <label>Fecha</label>
    <input type="datetime-local" id="qc-fecha" value="${ahoraLocal()}">
    <button class="guardar" style="background:var(--naranja)" onclick="confirmarQuitarConsig('${col}','${id}')">
      Confirmar devolución a bodega
    </button>`);
}

async function confirmarQuitarConsig(col, id){
  const lista = col==='nucleo' ? D.nucleos : D.partes;
  const item = lista.find(x=>x.id===id); if(!item) return;
  const motivo = mayus($('#qc-motivo').value.trim()) || 'DEVUELTO DE CONSIGNACIÓN';
  const ubic   = mayus($('#qc-ubic').value.trim()) || 'REC-01';
  const fecha  = $('#qc-fecha').value.slice(0,10) || hoy();
  const ubicAnt = item.ubic;

  /* Guardar historial en el propio objeto */
  if(!item.consigHistorial) item.consigHistorial = [];
  item.consigHistorial.push({ ...item.consig, fechaRetiro:fecha, motivo });

  item.consig = { activo:false };
  item.ubic = ubic;
  if(col==='nucleo') item.zona = 'Recibido';
  if(col==='parte')  item.venta = 'Disponible';

  await persistir(col, item);
  mov(id, ubicAnt, ubic, 'DEVUELTO DE CONSIGNACIÓN — '+motivo, fecha);
  cerrarHoja(); tab='cons'; marcarTab(); render(); pintarUbic();
}

function marcarVendido(id){
  const p = D.partes.find(x=>x.id===id); if(!p) return;
  p.venta = p.venta==='Vendido'?'Disponible':'Vendido';
  if(p.venta==='Vendido') mov(id, p.ubic, 'VENTA', 'PARTE VENDIDA');
  persistir('parte', p); render();
}

/* =====================================================================
   DUPLICAR ÍTEMS
   Copia todos los campos excepto: id, fecha (usa hoy), zona/venta
   (vuelve a estado inicial), foto (no se copia — fotos distintas),
   consig (la copia empieza sin consignación).
   ===================================================================== */
async function duplicarNucleo(btn, id){
  /* Protege contra doble-clic: sin esto, dos taps mientras espera la red
     generaban dos duplicados. */
  if(btn){ if(btn.disabled) return; btn.disabled=true; btn.textContent='Duplicando…'; }
  const orig = D.nucleos.find(x=>x.id===id);
  if(!orig){ if(btn){ btn.disabled=false; btn.textContent='⧉ Duplicar'; } return; }
  const nuevoId = await generarIdNucleo(orig.tipo);
  const copia = {
    ...JSON.parse(JSON.stringify(orig)),   // deep clone
    id:        nuevoId,
    fecha:     hoy(),
    zona:      'Recibido',
    ubic:      orig.ubic,                 // misma ubicación
    foto:      '',                        // foto nueva vacía
    resp:      USUARIO ? USUARIO.nombre : '',
    consig:    undefined,
    consigHistorial: undefined,
    ventaRemfg: undefined,
    remfgDatos: undefined
  };
  /* Limpiar campos undefined para no guardar basura */
  Object.keys(copia).forEach(k => copia[k]===undefined && delete copia[k]);

  await crearNuevo('nucleo', copia, () => generarIdNucleo(orig.tipo));
  D.nucleos.unshift(copia);
  mov(copia.id, 'DUPLICADO DE '+id, copia.ubic, 'REGISTRO DUPLICADO DESDE '+id, hoy());
  render();
  /* Abrir inmediatamente el formulario de edición para que el usuario
     pueda ajustar lo que difiere (serie, estado, foto) */
  formNucleo(copia.id);
}

async function duplicarParte(btn, id){
  if(btn){ if(btn.disabled) return; btn.disabled=true; btn.textContent='Duplicando…'; }
  const orig = D.partes.find(x=>x.id===id);
  if(!orig){ if(btn){ btn.disabled=false; btn.textContent='⧉ Duplicar'; } return; }
  const nuevoId = await generarIdParte();
  const copia = {
    ...JSON.parse(JSON.stringify(orig)),
    id:      nuevoId,
    fecha:   hoy(),
    venta:   'Disponible',
    ubic:    orig.ubic,
    foto:    '',
    resp:    USUARIO ? USUARIO.nombre : '',
    consig:  undefined,
    consigHistorial: undefined
  };
  Object.keys(copia).forEach(k => copia[k]===undefined && delete copia[k]);

  await crearNuevo('parte', copia, () => generarIdParte());
  D.partes.unshift(copia);
  mov(copia.id, 'DUPLICADO DE '+id, copia.ubic, 'REGISTRO DUPLICADO DESDE '+id, hoy());
  render();
  formEditarParte(copia.id);
}

function borrar(col, id){
  if(!puedeElim()){
    alert('Solo un Supervisor o Administrador puede eliminar registros.');
    return;
  }
  pedirConfirm(
    `¿Eliminar ${id}?`,
    `Esta acción no se puede deshacer. El registro "${id}" será eliminado permanentemente de la base de datos.`,
    async ()=>{
      D[col] = D[col].filter(x=>x.id!==id);
      await eliminar(id);
      /* Registrar el borrado en movimientos para auditoría */
      mov('AUDIT', USUARIO?USUARIO.nombre:'?', 'ELIMINADO', `Eliminó ${col.toUpperCase()}: ${id}`);
      render();
    }
  );
}

/* =====================================================================
   EXPORTAR EXCEL (.xlsx) — un libro con una hoja por tabla
   ===================================================================== */

/* Filas de la hoja "Consignación" para un ítem dado: el período activo
   actual (si lo tiene) más cada período pasado guardado en consigHistorial.
   Un ítem que nunca estuvo en consignación no aporta ninguna fila. */
function filasConsig(item, esNucleo){
  const filas = [];
  const desc = esNucleo ? `${item.marca||''} ${item.modelo||''}`.trim() : (item.tipo||'');
  const costoRemfg = esNucleo ? (item.precioRemfg||item.remfgDatos?.precio||'') : '';
  const pct = esNucleo ? pctRemfg(costoRemfg, item.precio) : null;
  const pctStr = pct!==null ? pct.toFixed(2)+'%' : '';
  if(item.consig && item.consig.activo){
    const vendido = esNucleo ? item.zona==='Vendido - Consignación' : item.venta==='Vendido';
    filas.push([item.id, esNucleo?'NÚCLEO':'PARTE', desc, vendido?'VENDIDO EN CONSIGNACIÓN':'EN CONSIGNACIÓN',
      item.consig.fechaEnvio||'', item.consig.semana||'', item.consig.notas||'', item.consig.resp||'',
      item.consig.fechaVenta||'', '', '', item.precio||'', costoRemfg, pctStr]);
  }
  (item.consigHistorial||[]).forEach(h=>{
    filas.push([item.id, esNucleo?'NÚCLEO':'PARTE', desc, 'DEVUELTO DE CONSIGNACIÓN',
      h.fechaEnvio||'', h.semana||'', h.notas||'', h.resp||'',
      h.fechaVenta||'', h.fechaRetiro||'', h.motivo||'', item.precio||'', costoRemfg, pctStr]);
  });
  return filas;
}

function exportar(){
  const wb = XLSX.utils.book_new();

  /* ── Núcleos ── */
  const filasNucleos = [['ID','Tipo','Posición','Fecha','Marca','Modelo','Serie','Estado','Precio Venta Est. (Lps)','Costo Re-Mfg (Lps)','% Costo Re-Mfg','Car1','Car2','Car3','Car4','Car5','MACK-Ratio','MACK-TH-Flecha','MACK-TH-Coplín','Ubicación','Zona','En Consignación','Fecha Envío Consig','Semana Consig','Responsable','Foto','Notas']];
  D.nucleos.forEach(n=>{ const mk=n.mack||{};
    const costoRemfg = n.precioRemfg||n.remfgDatos?.precio||'';
    const pct = pctRemfg(costoRemfg, n.precio);
    filasNucleos.push([n.id,n.tipo,n.posicion||'',n.fecha,n.marca,n.modelo,n.serie,n.estado,n.precio||'',costoRemfg,pct!==null?pct.toFixed(2)+'%':'',
      ...(n.cars||[]).map(c=>c.v?`${c.n}: ${c.v}`:'').concat(['','','','','']).slice(0,5),
      mk.ratio||'',mk.thFlecha||'',mk.thCoplin||'',n.ubic,n.zona,enConsignacion(n)?'SÍ':'NO',n.consig?.fechaEnvio||'',n.consig?.semana||'',n.resp,(n.foto&&n.foto.startsWith('http'))?n.foto:'',n.notas]);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filasNucleos), 'Núcleos');

  /* ── Partes ── */
  const filasPartes = [['ID','Núcleo Origen','Tipo','Condición','Car1','Car2','Car3','Car4','Car5','Coplín-TH','Coplín-Cruz','Coplín-Pista','Corona-Ratio','Modelos Compatibles','Ubicación','Fecha','Precio (Lps)','Estado','En Consignación','Fecha Envío Consig','Semana Consig','Responsable','Foto','Notas']];
  D.partes.forEach(p=>{ const cp=p.coplin||{}; const cr=p.corona||{};
    filasPartes.push([p.id,p.origen,p.tipo,p.cond,
      ...(p.cars||[]).map(c=>c.v?`${c.n}: ${c.v}`:'').concat(['','','','','']).slice(0,5),
      cp.th||'',cp.cruz||'',cp.pista||'',cr.ratio||'',(p.modelos||[]).join('; '),
      p.ubic,p.fecha,p.precio,p.venta,enConsignacion(p)?'SÍ':'NO',p.consig?.fechaEnvio||'',p.consig?.semana||'',p.resp,(p.foto&&p.foto.startsWith('http'))?p.foto:'',p.notas]);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filasPartes), 'Partes');

  /* ── Re-manufactura: todo núcleo que alguna vez pasó por el proceso ── */
  const filasRemfg = [['ID','Marca','Modelo','Serie','Estado Actual','Fecha Ingreso Taller','Notas Ingreso','Fecha Diagnóstico','Fecha Entrega Repuestos RTD','Fecha Entrega Repuestos BM','Fecha Entrega Repuestos CL','Fecha Completado','Costo Re-Mfg (Lps)','Notas Diagnóstico','Precio Venta Est. (Lps)','% Costo Re-Mfg','Vendido en Re-Mfg','Fecha Venta','Cliente','Precio Venta Real (Lps)','Notas Venta']];
  D.nucleos
    .filter(n=>n.remfgDatos||n.precioRemfg||n.ventaRemfg||n.zona==='Re-manufactura'||n.zona==='Vendido - Re-manufactura')
    .forEach(n=>{
      const d = n.remfgDatos||{};
      const costo = n.precioRemfg||d.precio||'';
      const pct = pctRemfg(costo, n.precio);
      const vr = n.ventaRemfg||{};
      const vendidoRemfg = n.zona==='Vendido - Re-manufactura' ? 'SÍ' : 'NO';
      filasRemfg.push([n.id,n.marca,n.modelo,n.serie,n.zona,d.fechaIngreso||'',d.notasIngreso||'',d.fechaDiagnostico||'',
        d.fechaRepuestosRTD||d.fechaRepuestos||'',d.fechaRepuestosBM||'',d.fechaRepuestosCL||'',d.fechaCompletado||'',
        costo,d.notasDiagnostico||'',n.precio||'',pct!==null?pct.toFixed(2)+'%':'',vendidoRemfg,vr.fecha||'',vr.cliente||'',vr.precio||'',vr.notas||'']);
    });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filasRemfg), 'Re-manufactura');

  /* ── Consignación: período activo + historial de cada núcleo/parte ── */
  const filasConsignacion = [['ID','Tipo','Descripción','Estado','Fecha Envío','Semana Envío','Notas Envío','Responsable Envío','Fecha Venta','Fecha Retiro','Motivo Retiro','Precio Venta Est. (Lps)','Costo Re-Mfg (Lps)','% Costo Re-Mfg']];
  D.nucleos.forEach(n=>filasConsignacion.push(...filasConsig(n, true)));
  D.partes.forEach(p=>filasConsignacion.push(...filasConsig(p, false)));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filasConsignacion), 'Consignación');

  /* ── Movimientos ── */
  const filasMovs = [['Fecha','ID/Ref','Origen','Destino','Motivo','Responsable']];
  D.movs.forEach(m=>filasMovs.push([m.fecha,m.ref,m.origen,m.destino,m.motivo,m.resp]));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filasMovs), 'Movimientos');

  /* ── Conteos cíclicos: un resumen por sesión ── */
  const filasCiclicos = [['ID','Tipo','Ubicación','Fecha Apertura','Fecha Cierre','Estado','Responsable','% Cumplimiento','Esperados','Confirmados','Faltantes','Reubicados','Reportados','No Registrados']];
  D.ciclicos.forEach(s=>{
    const claves = Object.keys(s.resultados);
    const confirmados = s.esperados.filter(id=>s.resultados[id]?.estado==='confirmado').length;
    const faltantes   = s.esperados.filter(id=>s.resultados[id]?.estado==='faltante').length;
    const reubicados  = claves.filter(id=>s.resultados[id].estado==='reubicado').length;
    const reportados  = claves.filter(id=>s.resultados[id].estado==='reportado').length;
    const noReg       = claves.filter(id=>s.resultados[id].estado==='no_registrado').length;
    filasCiclicos.push([s.id, s.tipo==='nucleo'?'Núcleos':'Partes', s.ubic, s.fecha, s.fechaCierre||'', s.estado,
      s.resp, s.cumplimiento!=null?s.cumplimiento.toFixed(2)+'%':'', s.esperados.length, confirmados, faltantes, reubicados, reportados, noReg]);
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filasCiclicos), 'Conteos Cíclicos');

  /* ── Conteos cíclicos: detalle ítem por ítem (faltantes, encontrados, etc.) ── */
  const ESTADO_LBL = { pendiente:'PENDIENTE', confirmado:'CONFIRMADO', faltante:'FALTANTE', reubicado:'REUBICADO', reportado:'REPORTADO', no_registrado:'NO REGISTRADO' };
  const filasCiclicosDetalle = [['Sesión','Ubicación','Tipo','Fecha','Responsable','Código','Descripción','Estado','Ubicación Encontrada','Notas']];
  D.ciclicos.forEach(s=>{
    const lista = listaCiclico(s.tipo);
    const claves = [...new Set([...s.esperados, ...Object.keys(s.resultados)])];
    claves.forEach(id=>{
      const r = s.resultados[id] || { estado:'pendiente', ubicOriginal:'', notas:'' };
      const item = lista.find(it=>it.id===id);
      const desc = item ? (s.tipo==='nucleo' ? `${item.marca||''} ${item.modelo||''}`.trim() : (item.tipo||'')) : '';
      filasCiclicosDetalle.push([s.id, s.ubic, s.tipo==='nucleo'?'Núcleos':'Partes', s.fecha, s.resp, id, desc,
        ESTADO_LBL[r.estado]||r.estado, r.ubicOriginal||'', r.notas||'']);
    });
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filasCiclicosDetalle), 'Cíclicos Detalle');

  XLSX.writeFile(wb, `inventario_bodega_${hoy()}.xlsx`);
}

/* =====================================================================
   NAVEGACIÓN
   ===================================================================== */
function marcarTab(){
  const pag = paginaDeTab(tab);
  document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('on', b.dataset.pagina===pag));
}
document.querySelectorAll('nav button').forEach(b=> b.onclick=()=>{
  const visibles = PAGINAS[b.dataset.pagina].tabs.filter(tabVisible);
  if(!visibles.includes(tab)) tab = visibles[0];
  limpiarFiltrosEstructurados(); marcarTab(); render(); pintarUbic();
});
/* Cambia de pestaña DENTRO de la página activa (fila de sub-pestañas). */
function irATab(t){ tab = t; limpiarFiltrosEstructurados(); marcarTab(); render(); pintarUbic(); }
$('#fab').onclick = ()=> tab==='partes' ? formParte('') : formNucleo();
$('#search').oninput = e=>{ filtro=e.target.value.toUpperCase(); partesLimite=PARTES_POR_PAGINA; renderTrasBusquedaDebounced(); };
$('#recargar').onclick = ()=> cargar();
$('#hoja').onclick = e=>{ if(e.target.id==='hoja') cerrarHoja(); };
document.addEventListener('visibilitychange', ()=>{ if(!document.hidden && sb) cargar(false); });

cargar();
