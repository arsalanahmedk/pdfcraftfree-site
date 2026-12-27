/* ================= helpers ================= */
const $ = s => document.querySelector(s);
/* ================= lazy tool engines =================
   The 8 engine libraries (~4 MB) used to load synchronously in <head> on every
   visit. Now each loads on demand: opening a tool preloads its engine(s) in the
   background, and Run / file-add await the same cached promise before use.
   PDFLibRef is a live reference, set when pdf-lib finishes loading. */
let PDFLibRef = null;
const LIB_FILES = {
  PDFLib: 'pdf-lib.min.js', pdfjsLib: 'pdf.min.js', JSZip: 'jszip.min.js',
  Tesseract: 'tesseract.min.js', jspdf: 'jspdf.umd.min.js',
  heic2any: 'heic2any.min.js', XLSX: 'xlsx.full.min.js',
  PptxGenJS: 'pptxgen.bundle.js'
};
const LIB_LABELS = {
  PDFLib: 'PDF editor', pdfjsLib: 'PDF reader', JSZip: 'ZIP', Tesseract: 'OCR',
  jspdf: 'PDF writer', heic2any: 'HEIC', XLSX: 'spreadsheet', PptxGenJS: 'PowerPoint'
};
const libPromises = {};
function libLoaded(name){ return typeof window[name] !== 'undefined'; }
function afterLibLoad(name){
  if (name === 'PDFLib') PDFLibRef = window.PDFLib;
  if (name === 'pdfjsLib' && window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = 'assets/lib/pdf.worker.min.js';
}
function ensureLib(name){
  if (libLoaded(name)){ afterLibLoad(name); return Promise.resolve(window[name]); }
  if (libPromises[name]) return libPromises[name];
  libPromises[name] = new Promise((resolve, reject)=>{
    const s = document.createElement('script');
    s.src = 'assets/lib/' + LIB_FILES[name];
    s.async = true;
    let settled = false;
    const fail = ()=>{
      if (settled) return; settled = true;
      delete libPromises[name]; s.remove();
      reject(new Error('The ' + (LIB_LABELS[name] || name) + ' engine could not be loaded. Check your connection and try again.'));
    };
    const timer = setTimeout(fail, 90000);
    s.onload = ()=>{
      if (settled) return;
      if (!libLoaded(name)){ clearTimeout(timer); fail(); return; }
      settled = true; clearTimeout(timer);
      afterLibLoad(name); resolve(window[name]);
    };
    s.onerror = ()=>{ clearTimeout(timer); fail(); };
    document.head.appendChild(s);
  });
  return libPromises[name];
}
function ensureLibs(names){ return Promise.all((names || []).map(ensureLib)); }
/* Which engines each tool needs (globals). Image-only tools need none — they
   run on canvas alone. Universal Converter is per file + chosen format, see
   libsForUniversal(). */
const TOOL_LIBS = {
  'universal-converter': [],
  'extract-zip': ['JSZip'],
  'merge-pdf': ['PDFLib'],
  'split-pdf': ['PDFLib', 'JSZip'],
  'compress-pdf': ['pdfjsLib', 'PDFLib'],
  'rotate-pdf': ['PDFLib'],
  'delete-pages': ['pdfjsLib', 'PDFLib'],
  'organize-pdf': ['pdfjsLib', 'PDFLib'],
  'page-numbers': ['PDFLib'],
  'watermark-pdf': ['PDFLib'],
  'jpg-to-pdf': ['PDFLib'],
  'pdf-to-jpg': ['pdfjsLib', 'JSZip'],
  'pdf-to-text': ['pdfjsLib'],
  'ocr-image': ['Tesseract'],
  'ocr-pdf': ['pdfjsLib', 'Tesseract'],
  'pdf-to-word': ['pdfjsLib', 'JSZip'],
  'pdf-to-excel': ['pdfjsLib', 'XLSX'],
  'pdf-to-pptx': ['pdfjsLib', 'PptxGenJS'],
  'word-to-pdf': ['JSZip', 'jspdf'],
  'excel-to-pdf': ['XLSX', 'jspdf'],
  'compress-image': [],
  'resize-image': [],
  'convert-image': [],
  'heic-to-jpg': ['heic2any'],
  'photo-size': [],
  'text-to-pdf': ['jspdf'],
  'edit-metadata': ['PDFLib']
};
function libsForUniversal(f, target){
  if (!f || !target) return [];
  const ext = fileExt(f);
  if (ext === 'zip') return ['JSZip'];
  if (ext === 'pdf'){
    if (target === 'txt') return ['pdfjsLib'];
    if (target === 'xlsx') return ['pdfjsLib', 'XLSX'];
    if (target === 'pptx') return ['pdfjsLib', 'PptxGenJS'];
    return ['pdfjsLib', 'JSZip']; /* docx, jpgzip, pngzip */
  }
  if (ext === 'heic' || ext === 'heif') return target === 'pdf' ? ['heic2any', 'PDFLib'] : ['heic2any'];
  if ((f.type || '').indexOf('image/') === 0 || ['jpg','jpeg','png','webp','gif','bmp'].indexOf(ext) >= 0){
    if (target === 'ocr') return ['Tesseract'];
    if (target === 'pdf') return ['PDFLib'];
    return []; /* jpg / png / webp via canvas */
  }
  if (ext === 'docx') return target === 'pdf' ? ['JSZip', 'jspdf'] : ['JSZip'];
  if (['xlsx','xls','csv'].indexOf(ext) >= 0) return target === 'pdf' ? ['XLSX', 'jspdf'] : ['XLSX'];
  if (ext === 'pptx') return target === 'pdf' ? ['JSZip', 'jspdf'] : ['JSZip'];
  if (ext === 'txt' || ext === 'md') return target === 'pdf' ? ['jspdf'] : ['JSZip'];
  return [];
}
function libsForTool(slug){
  if (slug === 'universal-converter'){
    const sel = document.getElementById('uniFormat');
    return libsForUniversal(state.files[0], sel ? sel.value : '');
  }
  return (TOOL_LIBS[slug] || []).slice();
}
/* Background preload when a tool opens, so Run is instant. Run stays disabled
   with a "Loading engine…" label only while this tool's engines load; a failed
   load surfaces through showErr and can be retried by pressing Run. */
let libPreloadSeq = 0;
function preloadToolLibs(slug){
  const libs = libsForTool(slug);
  const seq = ++libPreloadSeq;
  const btn = $('#runBtn');
  if (!libs.length || libs.every(libLoaded)){
    /* Clear a "Loading engine…" state left by a previous tool/format, but
       never re-enable Run mid-processing (label is the tool label then). */
    if (btn.textContent === 'Loading engine…'){
      btn.disabled = false;
      if (currentTool && currentTool.slug === slug) btn.textContent = runLabel(currentTool);
    }
    return;
  }
  btn.disabled = true; btn.textContent = 'Loading engine…';
  ensureLibs(libs).then(()=>{
    if (seq !== libPreloadSeq || !currentTool || currentTool.slug !== slug) return;
    btn.disabled = false; btn.textContent = runLabel(currentTool);
  }).catch(e=>{
    if (seq !== libPreloadSeq || !currentTool || currentTool.slug !== slug) return;
    btn.disabled = false; btn.textContent = runLabel(currentTool);
    showErr(e.message || 'The tool engine could not be loaded. Check your connection and try again.');
  });
}
/* Tesseract OCR runs entirely from files bundled with this site — no CDN at runtime.
   Paths are resolved to absolute URLs from the page address: Tesseract runs inside a
   Web Worker created from a blob URL, and inside such a worker a relative path for the
   core script or language pack resolves against the blob address — not this page — in
   several browsers and in-app webviews, which made OCR hang or fail there even though
   the files are bundled. Absolute URLs work in every engine. */
const LIB_URL = new URL('assets/lib/', document.baseURI).href;
/* OCR in 100+ languages: English, Urdu, Arabic and Hindi packs are bundled with
   the site and run fully offline. Every other Tesseract language pack loads
   on demand from the public Tesseract language library — only the language
   data file is downloaded; the user's document is processed on-device and
   never uploaded. */
const OCR_BUNDLED = ['eng','urd','ara','hin'];
const OCR_CDN_PATH = 'https://tessdata.projectnaptha.com/4.0.0';
/* Sandboxed viewers (for example in-app preview frames) block Web Workers
   that are loaded from a page URL — the Worker constructor throws
   "cannot be accessed from origin 'null'" — which used to leave OCR
   hanging forever with no error. The fallback below loads the exact same
   Tesseract 5.0.5 worker code from the public jsDelivr CDN (it serves
   Access-Control-Allow-Origin: *, so it also works from a blocked frame)
   and starts it from a Blob URL, which sandboxed frames do allow. The OCR
   core and language packs then come from the same public libraries. Only
   engine files are downloaded — the user's document is still processed
   entirely on-device and is never uploaded. */
const TESS_CDN_WORKER = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.0.5/dist/worker.min.js';
/* The downloaded worker code is only run after its SHA-256 matches this pin
   (the hash of the official tesseract.js 5.0.5 worker.min.js on jsDelivr,
   verified at build time) — a changed or tampered file fails closed. */
const TESS_CDN_WORKER_SHA256 = 'a7a50df6eaa18e11e57f9e70b197e4ca14f856b18b078ed930e504abdee7dea8';
const TESS_CDN_CORE = 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.0.5';
let ocrBlobWorkerURL = null;
let ocrModePromise = null;
function probeUrlWorker(){
  return new Promise(res=>{
    let w;
    try { w = new Worker(LIB_URL + 'worker.min.js'); }
    catch(e){ res(false); return; }
    let done = false;
    const finish = ok => { if (done) return; done = true; try { w.terminate(); } catch(e){} res(ok); };
    w.onerror = ()=>finish(false);
    setTimeout(()=>finish(true), 900);
  });
}
function ocrMode(){
  if (ocrModePromise) return ocrModePromise;
  ocrModePromise = (async ()=>{
    if (await probeUrlWorker()) return 'local';
    try {
      const resp = await fetch(TESS_CDN_WORKER);
      if (!resp.ok) throw new Error('worker download failed');
      const buf = await resp.arrayBuffer();
      if (!buf || buf.byteLength < 10000) throw new Error('worker download failed');
      const digest = await crypto.subtle.digest('SHA-256', buf);
      const hex = Array.from(new Uint8Array(digest)).map(b=>b.toString(16).padStart(2,'0')).join('');
      if (hex !== TESS_CDN_WORKER_SHA256) throw new Error('worker integrity check failed');
      ocrBlobWorkerURL = URL.createObjectURL(new Blob([buf], {type:'text/javascript'}));
      return 'cdn';
    } catch(e){ return 'blocked'; }
  })();
  return ocrModePromise;
}
async function tessOptsFor(lang){
  const mode = await ocrMode();
  if (mode === 'cdn'){
    return { workerPath: ocrBlobWorkerURL, corePath: TESS_CDN_CORE, langPath: OCR_CDN_PATH, cacheMethod: 'none' };
  }
  if (mode === 'blocked'){
    throw new Error('OCR could not start in this viewer: it blocks the on-device OCR worker, and the backup engine could not be downloaded either. Check your connection, or open this page in a full browser (Chrome, Edge, Firefox or Safari) — OCR works there. Your file was not uploaded anywhere.');
  }
  const parts = String(lang || 'eng').split('+').map(s=>s.trim());
  const allLocal = parts.every(p=>OCR_BUNDLED.indexOf(p) >= 0);
  return { workerPath: LIB_URL + 'worker.min.js', corePath: LIB_URL, langPath: allLocal ? LIB_URL + 'tessdata' : OCR_CDN_PATH, cacheMethod: 'none' };
}
/* One OCR entry point for every tool: same engine options everywhere, plus a hard
   timeout so a worker that cannot start surfaces a clear error instead of
   leaving the button spinning forever. */
async function ocrRecognize(image, lang){
  needLib('Tesseract', 'OCR');
  const mode = await ocrMode();
  const local = mode !== 'cdn' && String(lang).split('+').every(p=>OCR_BUNDLED.indexOf(p.trim()) >= 0);
  setProgress(2, mode === 'cdn'
    ? 'Loading the OCR engine from the public Tesseract library (one-time download — your file stays on this device)…'
    : local ? 'Loading OCR engine & language pack…' : 'Downloading the language pack (one-time, data only — your file stays on this device)…');
  const opts = await tessOptsFor(lang);
  const res = await withTimeout(
    Tesseract.recognize(image, lang, Object.assign({}, opts, { logger: m => { if (m.status === 'recognizing text') setProgress(Math.round(m.progress*100), 'Reading text… '+Math.round(m.progress*100)+'%'); } })),
    240000, 'OCR did not finish within 4 minutes. The first run loads the OCR engine on your device and can be slow on older phones — reload the page and try again, ideally with a smaller or sharper image.');
  return (res.data.text || '').trim();
}
/* Shared worker factory for OCR PDF: same resilient options as ocrRecognize. */
async function createOcrWorker(lang){
  needLib('Tesseract', 'OCR');
  const opts = await tessOptsFor(lang);
  return withTimeout(Tesseract.createWorker(lang, 1, opts), 180000,
    'The OCR engine did not start within 3 minutes. Reload the page and try again — if it keeps failing, this browser or viewer may be blocking the on-device OCR worker; opening the page in a full browser (Chrome, Edge, Firefox or Safari) fixes that.');
}
/* HEIC decoding with a fallback: the bundled heic2any decoder handles most iPhone
   photos, but some HEIC variants (10-bit, multi-image, some iOS exports) fail in it.
   Safari and macOS webviews can decode HEIC natively, so try the platform decoder
   before giving up — and only then show an honest error. */
async function heicToJpegBlob(f){
  if (typeof heic2any !== 'undefined'){
    try {
      const out = await heic2any({ blob: f, toType: 'image/jpeg', quality: 0.92 });
      const blob = Array.isArray(out) ? out[0] : out;
      if (blob && blob.size) return blob;
    } catch(e){ /* fall through to the native decoder */ }
  }
  try {
    const bmp = await createImageBitmap(f);
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    if (bmp.close) bmp.close();
    const blob = await canvasToBlob(c, 'image/jpeg', 0.92);
    if (blob && blob.size) return blob;
  } catch(e){ /* neither decoder worked */ }
  throw new Error('This HEIC photo could not be decoded in this browser. Try the latest Chrome, Edge or Safari — or export the photo as JPG on the phone that took it, then convert that file.');
}
/* Clear, honest failure if an engine file is missing, instead of a silent dead button. */
function needLib(globalName, label){
  if (typeof window[globalName] === 'undefined') throw new Error('The '+label+' engine could not be loaded. Reload the page and try again — if it keeps failing, check your connection.');
}
function fmtBytes(b){ if(b==null) return '—'; if(b<1024) return b+' B'; if(b<1048576) return (b/1024).toFixed(1)+' KB'; return (b/1048576).toFixed(2)+' MB'; }
function safeName(n){ return n.replace(/[^A-Za-z0-9._-]+/g,'_'); }
function downloadBlob(blob, name){
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = safeName(name);
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url), 4000);
}
function setProgress(pct, label){
  const w = $('#progressWrap'); w.classList.add('on');
  $('#progressFill').style.width = Math.max(0,Math.min(100,pct)) + '%';
  if (label) $('#progressLabel').textContent = label;
}
function hideProgress(){ $('#progressWrap').classList.remove('on'); $('#progressFill').style.width='0%'; }
function showErr(msg){ const e=$('#errBox'); e.textContent=msg; e.classList.add('on'); $('#okBox').classList.remove('on'); }
function showOk(msg){ const e=$('#okBox'); e.textContent=msg; e.classList.add('on'); $('#errBox').classList.remove('on'); }
function clearAlerts(){ $('#errBox').classList.remove('on'); $('#okBox').classList.remove('on'); }
function addResult(blob, name, note){
  const row = document.createElement('div'); row.className='result-row';
  const n = document.createElement('span'); n.className='rname'; n.textContent = name;
  const s = document.createElement('span'); s.className='rsize'; s.textContent = fmtBytes(blob.size) + (note ? ' · '+note : '');
  const b = document.createElement('button'); b.className='btn btn-brand'; b.textContent='Download';
  b.addEventListener('click', ()=>downloadBlob(blob, name));
  row.appendChild(n); row.appendChild(s); row.appendChild(b);
  $('#results').appendChild(row);
}
function newZip(){ needLib('JSZip', 'ZIP'); return new JSZip(); }
/* Unpack a ZIP in the browser and offer every file inside as a download.
   Shared by the Extract ZIP tool and the Universal Converter. */
async function extractZipContents(f){
  needLib('JSZip', 'ZIP');
  let zip;
  try { zip = await new JSZip().loadAsync(await f.arrayBuffer()); }
  catch(e){ throw new Error('“'+f.name+'” could not be opened as a ZIP file. If it is password-protected, extract it with your device’s file manager first — protected ZIPs are not supported.'); }
  const entries = Object.keys(zip.files).map(n=>zip.files[n]).filter(en=>!en.dir && !/(^|\/)__MACOSX\//.test(en.name));
  if (!entries.length) throw new Error('This ZIP contains no files — only empty folders.');
  let done = 0;
  for (const en of entries){
    setProgress(Math.round(done/entries.length*100), 'Extracting file '+(done+1)+' of '+entries.length+'…');
    const blob = await en.async('blob');
    const parts = en.name.split('/').filter(Boolean);
    const base = parts.length ? parts[parts.length-1] : en.name;
    addResult(blob, base, parts.length>1 ? 'from folder '+parts.slice(0,-1).join('/') : undefined);
    done++;
  }
  return entries.length;
}
async function fileToPdfDoc(file){
  if (!PDFLibRef) throw new Error('The PDF editor engine could not be loaded. Reload the page and try again — if it keeps failing, check your connection.');
  const buf = await file.arrayBuffer();
  try { return await PDFLibRef.PDFDocument.load(buf, {ignoreEncryption:false}); }
  catch(e){ throw new Error('“'+file.name+'” could not be opened. If it is password-protected, remove the password first — protected files are not supported.'); }
}
function withTimeout(promise, ms, msg){
  return Promise.race([promise, new Promise((_, rej)=>setTimeout(()=>rej(new Error(msg)), ms))]);
}
let pdfWorkerScriptPromise = null;
function loadPdfWorkerScript(){
  /* Fallback for environments where a Web Worker cannot start (some in-app
     browsers / sandboxed frames): loading the pdf.js worker bundle as a
     normal page script makes pdf.js run on the main thread instead, so the
     PDF tools still work instead of hanging forever. */
  if (window.pdfjsWorker && window.pdfjsWorker.WorkerMessageHandler) return Promise.resolve();
  if (!pdfWorkerScriptPromise){
    pdfWorkerScriptPromise = new Promise((res, rej)=>{
      const s = document.createElement('script');
      s.src = 'assets/lib/pdf.worker.min.js';
      s.onload = ()=>res();
      s.onerror = ()=>{ pdfWorkerScriptPromise = null; rej(new Error('The PDF reader engine could not be loaded.')); };
      document.head.appendChild(s);
    });
  }
  return pdfWorkerScriptPromise;
}
async function pdfJsDoc(file){
  needLib('pdfjsLib', 'PDF reader');
  const buf = await file.arrayBuffer();
  try {
    /* .slice(0): pdf.js takes ownership of the buffer it is given, so the
       first attempt gets a copy and the original stays usable for a retry. */
    return await withTimeout(pdfjsLib.getDocument({data: buf.slice(0)}).promise, 30000,
      'The PDF reader did not start in time.');
  } catch(e) {
    await loadPdfWorkerScript();
    return await pdfjsLib.getDocument({data: buf}).promise;
  }
}
function parseRanges(str, max){
  const out = new Set();
  (str||'').split(',').map(s=>s.trim()).filter(Boolean).forEach(part=>{
    const m = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (m){ let a=+m[1], b=+m[2]; if(a>b)[a,b]=[b,a]; for(let i=a;i<=b && i<=max;i++) if(i>=1) out.add(i-1); }
    else if (/^\d+$/.test(part)){ const v=+part; if(v>=1 && v<=max) out.add(v-1); }
  });
  return [...out].sort((a,b)=>a-b);
}
function loadImageEl(file){
  return new Promise((res, rej)=>{
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = ()=>{ res({img, url}); };
    img.onerror = ()=>{ URL.revokeObjectURL(url); rej(new Error('That image could not be read. Try JPG, PNG or WebP.')); };
    img.src = url;
  });
}
async function canvasToBlob(canvas, type, q){ return new Promise(r=>canvas.toBlob(r, type, q)); }

/* ================= tool catalogue ================= */
const ICONS = {
  merge:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M16 3h3a2 2 0 0 1 2 2v3"/><path d="M8 21H5a2 2 0 0 1-2-2v-3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/><path d="M12 8v8M8 12h8"/></svg>',
  split:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.5 15.5M14.5 14.5 20 20M8.5 8.5 12 12"/></svg>',
  compress:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v3"/><path d="M3 16v3a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3"/><path d="M8 12h8"/></svg>',
  rotate:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-2.6-6.3"/><path d="M21 3v6h-6"/></svg>',
  trash:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>',
  organize:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>',
  numbers:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 9V6l-2 1M10 5v14M10 5l4 14 4-14"/></svg>',
  watermark:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3s6 6.3 6 11a6 6 0 0 1-12 0c0-4.7 6-11 6-11z"/></svg>',
  imgpdf:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-4.5-4.5L6 21"/></svg>',
  pdfimg:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><circle cx="12" cy="14" r="2"/><path d="M9.5 19.5 12 17l2.5 2.5"/></svg>',
  text:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7V5h16v2M12 5v14M9 19h6"/></svg>',
  ocr:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3"/><path d="M7 12h10"/></svg>',
  image:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-4.5-4.5L6 21"/></svg>',
  resize:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>',
  convert:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M17 3l4 4-4 4M21 7H9M7 13l-4 4 4 4M3 17h12"/></svg>',
  meta:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  word:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8.5 12.5 10 19l2-5 2 5 1.5-6.5"/></svg>',
  sheet:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/></svg>',
  slides:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="13" rx="2"/><path d="M12 16v3M8.5 21 12 19l3.5 2"/></svg>',
  zip:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 8v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8"/><path d="M1 3h22v5H1z"/><path d="M10 12h4"/></svg>'
};
const TOOLS = [
 {slug:'universal-converter', name:'Universal Converter', cat:'convert', icon:'convert', hot:true, desc:'One converter for documents, spreadsheets, slides, images & text — every listed conversion really works. Free, no limits.', accept:'.pdf,.docx,.xlsx,.xls,.csv,.pptx,.txt,.md,.heic,.heif,.zip,image/*', multi:false, about:'One converter for the formats people actually swap every day: add a file and it offers every format that file can genuinely become in a browser. PDFs convert to Word, Excel, PowerPoint, images or text; images convert to PDF, JPG, PNG, WebP or text (OCR); Word documents convert to PDF or text; spreadsheets convert to PDF, Excel, CSV or text; PowerPoint presentations convert to PDF or text (slide text); text files convert to PDF or Word; ZIP archives are unpacked so you can download every file inside. Formats a browser cannot honestly produce (for example turning a presentation back into an editable deck from a PDF) are simply not listed — no fake conversions. Like every tool here it is completely free with no file-count or size caps, and the conversion happens in your browser — the file is held only in temporary memory and is never uploaded or stored.'},
 {slug:'extract-zip', name:'Extract ZIP', cat:'convert', icon:'zip', hot:true, desc:'Unpack a ZIP archive and download everything inside it — no software to install.', accept:'.zip', multi:false, about:'Documents, photos and whole folders often arrive packed in a single ZIP file, and many phones have no built-in way to open one. Add your ZIP here and every file inside it is unpacked in your browser, listed with its size, ready to download one by one — folders inside the ZIP are shown in each file’s note so you know where it came from. The ZIP is opened locally on your device: nothing is uploaded or stored anywhere. Password-protected ZIPs cannot be opened in a browser — extract those with your device’s own file manager first.'},
 {slug:'merge-pdf', name:'Merge PDF', cat:'pdf', icon:'merge', desc:'Combine several documents into one, in the order you choose.', accept:'.pdf', multi:true, about:'Merging is the most common PDF task in job applications and admissions: degrees, transcripts, CNIC copies and experience letters often have to be submitted as a single PDF. Add your files, drag or use the arrows to set the order, and merge — the combined file keeps the original page quality because pages are copied, not re-rendered.'},
 {slug:'split-pdf', name:'Split PDF', cat:'pdf', icon:'split', desc:'Extract page ranges or divide a document into separate parts (ZIP).', accept:'.pdf', multi:false, about:'Split a long PDF into the parts you actually need: extract pages 1–3 for an application, pull one chapter out of an ebook, or split every page into its own file. Ranges like “1-3, 5, 8-10” are supported, and multiple outputs are packed into one ZIP.'},
 {slug:'compress-pdf', name:'Compress PDF', cat:'pdf', icon:'compress', desc:'Shrink a document for portal upload limits — quality vs size slider.', accept:'.pdf', multi:false, about:'Government and job portals often reject PDFs above 200 KB or 2 MB. This tool re-renders pages as optimised JPEG images inside a new PDF. Stronger compression means a much smaller file, but text becomes part of the image (no longer selectable). Choose “Balanced” for everyday use and “Strong” only when a strict size limit forces it.'},
 {slug:'rotate-pdf', name:'Rotate PDF', cat:'pdf', icon:'rotate', desc:'Fix sideways or upside-down scanned pages permanently.', accept:'.pdf', multi:false, about:'Scanners and phone cameras often save pages sideways. Rotating here changes the actual page rotation stored in the PDF, so the file opens the right way up in every reader — not just in your current viewer.'},
 {slug:'delete-pages', name:'Delete Pages', cat:'pdf', icon:'trash', desc:'See every page as a thumbnail and remove the ones you don’t need.', accept:'.pdf', multi:false, about:'Blank pages, duplicate scans and the scanner’s test page sneak into PDFs all the time. This tool shows a thumbnail of every page — tap the pages you want to remove (they turn red), then build a clean copy without them. Your original file is never changed.'},
 {slug:'organize-pdf', name:'Organize Pages', cat:'pdf', icon:'organize', desc:'Reorder pages with thumbnails and arrow controls.', accept:'.pdf', multi:false, about:'Pages scanned in the wrong order? Preview every page as a thumbnail and move pages left or right until the document reads correctly, then save the reordered copy.'},
 {slug:'page-numbers', name:'Add Page Numbers', cat:'pdf', icon:'numbers', desc:'Stamp page numbers — position, format and starting number.', accept:'.pdf', multi:false, about:'Reports, assignments and legal bundles often need visible page numbers. Choose the position (bottom centre, corners), the format (“3” or “Page 3 of 12”) and the starting number — useful when your PDF is a chapter of a larger document.'},
 {slug:'watermark-pdf', name:'Add Watermark', cat:'pdf', icon:'watermark', desc:'Stamp text like “CONFIDENTIAL” or “DRAFT” across every page.', accept:'.pdf', multi:false, about:'A watermark marks a document’s status and discourages misuse. Type your text, set its size and transparency, and it is stamped diagonally across every page. Common uses: CONFIDENTIAL, DRAFT, COPY, or your organisation’s name on shared documents.'},
 {slug:'jpg-to-pdf', name:'JPG to PDF', cat:'convert', icon:'imgpdf', desc:'Turn photos and scans (JPG, PNG, WebP) into a single document.', accept:'image/*', multi:true, about:'Phone photos of documents are awkward to submit — portals want one PDF. Add your images in order, choose A4 or fit-to-image page size, and get a clean PDF. Perfect for photographed forms, receipts, ID cards and whiteboard notes.'},
 {slug:'pdf-to-jpg', name:'PDF to JPG', cat:'convert', icon:'pdfimg', desc:'Turn each page into a JPG or PNG image (ZIP download).', accept:'.pdf', multi:false, about:'Some portals, forms and social platforms only accept images. This tool renders every page of your PDF at your chosen resolution and packs the images into a ZIP. Higher DPI means sharper images and bigger files — 150 DPI suits screens, 300 DPI suits printing.'},
 {slug:'pdf-to-text', name:'PDF to Text', cat:'convert', icon:'text', desc:'Extract the text layer into an editable .txt document.', accept:'.pdf', multi:false, about:'If your PDF was created digitally (from Word, a website, or a form), its text can be copied out exactly. This tool extracts that text layer page by page. If the result comes out empty, your PDF is a scan — pictures of pages — and you need the OCR PDF tool instead.'},
 {slug:'ocr-image', name:'OCR Image to Text', cat:'ocr', icon:'ocr', hot:true, desc:'Extract text from a photo or scan — 100+ languages: Urdu, Arabic, Hindi, Persian & more.', accept:'image/*', multi:false, about:'OCR (optical character recognition) reads the words inside a picture. Photograph a notice, scan a letter, or screenshot a document and get editable text you can copy, edit and download. More than 100 languages are supported: English, Urdu, Arabic and Hindi are built into the site and work offline; every other language pack (Persian, Pashto, Sindhi, Punjabi, Bengali, Spanish, French, Russian, Chinese and many more) downloads once from the public Tesseract library — only the language data is fetched, your image is never uploaded. Accuracy is best on clean, straight, high-resolution images of printed text.'},
 {slug:'ocr-pdf', name:'OCR PDF to Text', cat:'ocr', icon:'ocr', hot:true, desc:'Read text from a scanned document, page by page — 100+ languages.', accept:'.pdf', multi:false, about:'A scanned PDF contains pictures, not text — you cannot search or copy from it. This tool renders each page and runs OCR on it, then combines everything into one text file. It works in 100+ languages (English, Urdu, Arabic and Hindi are built in; other language packs download once from the public Tesseract library — your PDF itself never leaves your device). It works page by page with a progress bar; large scans on phones take a while, so keep the tab open while it works.'},
 {slug:'pdf-to-word', name:'PDF to Word', cat:'convert', icon:'word', hot:true, desc:'Make an editable Word (.docx) document — free, no 15 MB cap.', accept:'.pdf', multi:false, about:'Turn a PDF into an editable Word document you can change, re-use and re-format. On iLovePDF this converter is limited to 1 file up to 15 MB on the free plan; here it is free with no file cap. Honest note: because the conversion runs in your browser (so your file is never uploaded), it is text-focused — paragraphs and page breaks carry over, but complex layouts, tables and embedded images may not reproduce exactly. For a scanned PDF, run OCR PDF first.'},
 {slug:'pdf-to-excel', name:'PDF to Excel', cat:'convert', icon:'sheet', desc:'Pull tables into an Excel spreadsheet (.xlsx), one sheet per page.', accept:'.pdf', multi:false, about:'Bank statements, fee challans, result sheets and price lists often arrive as PDFs when you really need the numbers in a spreadsheet. This tool extracts the text line by line into Excel rows — one worksheet per PDF page, or all pages in a single sheet. It works best on digitally created PDFs with a real text layer; scanned PDFs need OCR first, and complex merged-cell tables may need tidying after conversion.'},
 {slug:'pdf-to-pptx', name:'PDF to PowerPoint', cat:'convert', icon:'slides', desc:'Turn each page into a full-slide image in a .pptx presentation.', accept:'.pdf', multi:false, about:'Need to present a PDF or reuse its pages in a deck? Each page is rendered as a high-resolution image and placed on its own slide, so the presentation looks exactly like the original document. Slides are images — present them as-is, or annotate on top. Free with no file-count or size cap, converted entirely in your browser.'},
 {slug:'word-to-pdf', name:'Word to PDF', cat:'convert', icon:'word', desc:'Build a clean, paginated document from Word (.docx) text.', accept:'.docx', multi:false, about:'Portals and offices ask for PDFs, but your document is in Word. This tool reads the .docx in your browser and builds a clean, paginated PDF from its text — headings and paragraphs are preserved as flowing text. Complex Word layouts (text boxes, columns, embedded images) are simplified, which is the trade-off for a free conversion that never uploads your document.'},
 {slug:'excel-to-pdf', name:'Excel to PDF', cat:'convert', icon:'sheet', desc:'Turn an Excel or CSV spreadsheet into a readable, printable document.', accept:'.xlsx,.xls,.csv', multi:false, about:'Share a spreadsheet as a fixed, printable document: this tool reads your .xlsx, .xls or .csv file in the browser and lays its rows out as a clean PDF table, one section per sheet. Nothing is uploaded — useful for statements, lists and records you would rather keep off a stranger’s server.'},
 {slug:'compress-image', name:'Compress Image', cat:'image', icon:'compress', desc:'Reduce a JPG, PNG or WebP photo size with a quality slider.', accept:'image/*', multi:false, about:'Big phone photos are slow to upload and often exceed portal limits. This tool re-encodes your image at the quality you choose and can cap its width, showing you the before/after size so you can find the smallest file that still looks good.'},
 {slug:'resize-image', name:'Resize Image', cat:'image', icon:'resize', desc:'Resize by pixels or percent — with passport-size presets.', accept:'image/*', multi:false, about:'Forms demand exact photo sizes. Built-in presets cover the common ones in Pakistan: passport-portal size (350×467 px), passport 35×45 mm at 300 DPI (413×531 px), and 2×2 inch (600×600 px) — or set any custom width and height.'},
 {slug:'convert-image', name:'Convert Image', cat:'image', icon:'convert', desc:'Switch between JPG, PNG and WebP formats.', accept:'image/*', multi:false, about:'Different systems want different formats: JPG for photos and portals, PNG for transparency and crisp graphics, WebP for the smallest web files. Convert in one step, with a quality setting for JPG and WebP output.'},
 {slug:'heic-to-jpg', name:'HEIC to JPG', cat:'convert', icon:'image', desc:'Turn iPhone HEIC photos into JPG for any device.', accept:'.heic,.heif,image/heic,image/heif', multi:false, about:'iPhones save photos as HEIC, which many Windows PCs, portals and printers cannot open. This tool converts HEIC to standard JPG entirely in your browser — your photos are not uploaded to any server, which matters for personal pictures.'},
 {slug:'photo-size', name:'Photo / Signature Size Reducer', cat:'image', icon:'resize', hot:true, desc:'Shrink a photo or signature to an exact KB target (e.g. under 50 KB).', accept:'image/*', multi:false, about:'“Photo must be under 50 KB” is the most frustrating line on Pakistani job and admission forms. Enter your target size and this tool automatically adjusts quality and dimensions until the JPG fits — no guessing, no repeated trial and error. Works for signatures too.'},
 {slug:'text-to-pdf', name:'Text to PDF', cat:'convert', icon:'text', desc:'Type or paste text and download it as a clean document.', accept:null, multi:false, about:'Need a quick PDF of a letter, statement or notes? Paste your text, give it a title, and download a tidy multi-page PDF generated on the spot. Handy for undertakings, applications and plain-text drafts that a portal insists on receiving as PDF.'},
 {slug:'edit-metadata', name:'Edit PDF Metadata', cat:'pdf', icon:'meta', desc:'View and change title, author, subject and keywords.', accept:'.pdf', multi:false, about:'Every PDF carries hidden metadata — the title shown in tabs and search results, author, subject and keywords. Old metadata often leaks the wrong name or software. View what your file currently says and replace it with clean, correct values before sharing.'}
];
const toolBySlug = {}; TOOLS.forEach(t=>toolBySlug[t.slug]=t);

const CTA_LABELS = {'universal-converter':'Change format','extract-zip':'Unpack archive','merge-pdf':'Merge now','split-pdf':'Split pages','compress-pdf':'Shrink size','rotate-pdf':'Rotate pages','delete-pages':'Remove pages','organize-pdf':'Reorder pages','page-numbers':'Number pages','watermark-pdf':'Stamp pages','jpg-to-pdf':'Make document','pdf-to-jpg':'Save as images','pdf-to-text':'Copy the text','ocr-image':'Read the photo','ocr-pdf':'Read the scan','pdf-to-word':'Make it editable','pdf-to-excel':'Get spreadsheet','pdf-to-pptx':'Build slides','word-to-pdf':'Build document','excel-to-pdf':'Make printable','compress-image':'Shrink photo','resize-image':'Resize photo','convert-image':'Switch format','heic-to-jpg':'Save as JPG','photo-size':'Hit exact KB','text-to-pdf':'Create document','edit-metadata':'Edit details'};
/* ================= home grid ================= */
let activeCat = 'all';
function renderGrid(){
  const q = ($('#searchInput').value||'').toLowerCase().trim();
  const grid = $('#toolGrid'); grid.innerHTML='';
  let count = 0;
  TOOLS.forEach(t=>{
    if (activeCat!=='all' && t.cat!==activeCat) return;
    if (q && !(t.name.toLowerCase().includes(q) || t.desc.toLowerCase().includes(q) || t.slug.includes(q))) return;
    count++;
    const card = document.createElement('button'); card.className='card glass tool-card'; card.dataset.cat=t.cat;
    card.style.setProperty('--d', (Math.min(count-1, 14) * 0.045) + 's');
    card.setAttribute('aria-label', t.name + '. ' + t.desc);
    card.innerHTML = '<span class="card-top"><span class="tile tool-ic" aria-hidden="true">'+ICONS[t.icon]+'</span>' + (t.hot ? '<span class="cat tool-tag hot">Popular</span>' : '<span class="cat tool-tag">'+({pdf:'Documents',ocr:'OCR',image:'Photos',convert:'Formats'})[t.cat]+'</span>') + '</span><h3></h3><p></p><span class="open">'+(CTA_LABELS[t.slug]||'Start now')+' <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></span>';
    const cardH = card.querySelector('h3'); cardH.textContent = t.name; cardH.id = 'tool-' + t.slug;
    card.querySelector('p').textContent = t.desc;
    card.addEventListener('click', ()=>{ location.hash = '#/tool/'+t.slug; });
    grid.appendChild(card);
  });
  $('#noResults').style.display = count ? 'none' : 'block';
}
$('#searchInput').addEventListener('input', renderGrid);
$('#catBar').addEventListener('click', e=>{
  const b = e.target.closest('.cat-btn'); if(!b) return;
  document.querySelectorAll('.cat-btn').forEach(x=>x.classList.remove('active'));
  b.classList.add('active'); activeCat = b.dataset.cat; renderGrid();
});
renderGrid();

/* ================= legal dialogs ================= */
const LEGAL = {
  about:{title:'About PDFCraftFree', body:'<p>PDFCraftFree is a collection of free document tools — PDF editing, image tools and OCR — designed around one idea: your files should never have to leave your device to be processed.</p><p>The tools are built for students, job applicants, office staff, freelancers and small businesses, with special attention to needs in Pakistan and South Asia: CNIC and passport photo sizes, strict portal file-size limits, and OCR in 100+ languages, including Urdu, Arabic, Hindi, Persian and Pashto.</p><p>Every tool is free, with no signup, no watermark and no daily limit.</p>'},
  contact:{title:'Contact PDFCraftFree', body:'<p>Questions, feedback or a tool that is not working as expected? Email us at <a href="mailto:contact@pdfcraftfree.online">contact@pdfcraftfree.online</a> and we will get back to you.</p><p>Please do not attach private documents to your email — every tool runs in your browser, so we never need your files to help. A short description of the tool you used and what happened is enough.</p>'},
  privacy:{title:'Privacy Policy', body:'<p><b>Your files:</b> all processing happens locally in your browser. Files you open with our tools are never uploaded, transmitted, stored or logged by us — we operate no file-processing server.</p><p><b>What we can see:</b> like any website, our hosting may record standard technical logs (such as page URLs and browser type) for security and reliability. These logs never contain your file names, contents or OCR results.</p><p><b>Advertising:</b> this site may show advertisements, including ads served by Google AdSense when ads are enabled. Google and other third-party vendors use cookies to serve ads based on your prior visits to this website and other websites. You can opt out of personalised advertising in <a href=\"https://adssettings.google.com\">Google Ads Settings</a>, and opt out of some third-party vendors using cookies for personalised advertising at <a href=\"https://www.aboutads.info/choices/\">aboutads.info</a>. See our <a href=\"/cookies/\">Cookie Policy</a> for details; tool functionality never depends on advertising cookies.</p><p><b>Third-party libraries</b> used by the tools are bundled with this website and served from the same host as the page; they receive no data about your files.</p><p>Questions: contact us by email via the link in the footer.</p>'},
  terms:{title:'Terms of Use', body:'<p>By using PDFCraftFree you agree to these terms.</p><ul><li>The tools are provided free of charge, “as is”, without warranties of any kind.</li><li>Only process files you own or have the right to modify.</li><li>Do not use the tools for unlawful purposes.</li><li>Because processing happens on your device, we are not responsible for data loss — always keep your original file until you have checked the result.</li><li>We may add, change or remove tools at any time.</li></ul>'},
  cookies:{title:'Cookie Policy', body:'<p>The tools on this site work without cookies. No cookie is used to track you across the tools, and no file data is ever placed in a cookie.</p><p>This site may show advertisements, including ads served by Google AdSense when ads are enabled. Google and other third-party vendors use cookies to serve and measure ads, including ads based on your prior visits to this website and other websites. You can opt out of personalised advertising in <a href=\"https://adssettings.google.com\">Google Ads Settings</a> and at <a href=\"https://www.aboutads.info/choices/\">aboutads.info</a>. You can also block or clear cookies in your browser at any time; the tools will keep working.</p>'},
  disclaimer:{title:'Disclaimer', body:'<p>Results produced by these tools — including OCR text and compressed PDFs — should be checked before official use. OCR accuracy depends on scan quality, and strong PDF compression converts pages to images. PDFCraftFree is not affiliated with any government body, university or the makers of the open-source libraries it uses.</p>'},
  credits:{title:'Open-source credits', body:'<p>PDFCraftFree is built on permissively-licensed open-source libraries:</p><ul><li><b>pdf-lib</b> (MIT) — PDF creation and editing</li><li><b>PDF.js</b> by Mozilla (Apache-2.0) — PDF rendering and text extraction</li><li><b>Tesseract.js</b> (Apache-2.0) — OCR engine (Tesseract, via WebAssembly)</li><li><b>JSZip</b> (MIT) — ZIP downloads</li><li><b>jsPDF</b> (MIT) — text-to-PDF generation</li><li><b>heic2any</b> — HEIC decoding in the browser</li><li>Word .docx and PowerPoint .pptx files are read with JSZip plus the browser’s built-in XML parser — no extra library needed</li><li><b>SheetJS (xlsx)</b> (Apache-2.0) — Excel/CSV reading and writing</li><li><b>PptxGenJS</b> (MIT) — PowerPoint generation</li><li>Word .docx files are written directly as Office Open XML with JSZip — no extra library needed</li></ul><p>We thank their maintainers and contributors.</p>'}
};
document.querySelectorAll('[data-legal]').forEach(btn=>{
  btn.addEventListener('click', ()=>{ location.hash = '#/legal/' + btn.dataset.legal; });
});

/* ================= routing ================= */
let currentTool = null;
const PAGE_NAMES = ['compare','faq','guides','how'];
function hideAll(){
  $('#homeView').classList.add('off'); $('#toolView').classList.remove('on');
  PAGE_NAMES.forEach(p=>{ const el = document.getElementById('page-'+p); if (el) el.classList.remove('on'); });
  ['page-legal','page-details'].forEach(id=>{ const el = document.getElementById(id); if (el) el.classList.remove('on'); });
}
function goHome(e){
  if (e) e.preventDefault();
  if (location.hash && location.hash !== '#/') { history.pushState(null, '', '#/'); }
  showHome();
}
function showHome(){
  hideAll(); $('#homeView').classList.remove('off');
  currentTool = null;
  window.scrollTo({top:0});
}
function showPage(name){
  hideAll();
  const el = document.getElementById('page-'+name);
  if (el) el.classList.add('on');
  currentTool = null;
  window.scrollTo({top:0});
}
function showLegal(key){
  const item = LEGAL[key];
  if (!item){ showHome(); return; }
  hideAll();
  $('#legalPageTitle').textContent = item.title;
  $('#legalPageBody').innerHTML = item.body;
  $('#page-legal').classList.add('on');
  currentTool = null;
  window.scrollTo({top:0});
}
function showDetails(slug){
  const t = toolBySlug[slug];
  if (!t){ showHome(); return; }
  hideAll();
  $('#detailsCrumb').textContent = ' / ' + t.name + ' guide';
  $('#detailsTitle').textContent = t.name + ' — guide & details';
  const rel = TOOLS.filter(x=>x.cat===t.cat && x.slug!==t.slug).slice(0,4);
  $('#detailsBody').innerHTML =
    '<p><strong>What is ' + t.name + '?</strong> ' + t.desc + ' On PDFCraftFree it is completely free — no signup, no watermark — and it runs in your browser, so your file is never uploaded.</p>'
    + '<p>' + t.about + '</p>'
    + '<div class="details-open"><a class="btn btn-brand" href="#/tool/' + t.slug + '">Open ' + t.name + '</a></div>'
    + '<h2 id="details-how-to-use-it">How to use it</h2><ol><li>Add your file using the tool\u2019s drop area.</li><li>Choose your options, if the tool has any.</li><li>Press the process button and download the result — the file never leaves your device.</li></ol>'
    + '<h2 id="details-good-to-know">Good to know</h2><ul><li>Processing runs 100% in your browser — no upload, no server queue, no database. Files are held only in this tab\u2019s temporary memory.</li><li>Your original file is never modified; results are new files you download.</li><li>No artificial limits: no file-size cap, no files-per-task cap, no daily cap. The only limit is your device\u2019s memory — very large files may be slow on low-memory phones.</li></ul>'
    + '<h2 id="details-related-tools">Related tools</h2><div class="related">' + rel.map(r=>'<button data-rel="' + r.slug + '">' + r.name + '</button>').join('') + '</div>';
  document.querySelectorAll('#detailsBody [data-rel]').forEach(b=>b.addEventListener('click', ()=>{ location.hash = '#/tool/' + b.dataset.rel; }));
  $('#page-details').classList.add('on');
  currentTool = null;
  window.scrollTo({top:0});
}
function route(){
  const h = location.hash;
  let m = h.match(/^#\/tool\/([\w-]+)/);
  if (m && toolBySlug[m[1]]){ openTool(m[1]); return; }
  m = h.match(/^#\/details\/([\w-]+)/);
  if (m && toolBySlug[m[1]]){ showDetails(m[1]); return; }
  m = h.match(/^#\/legal\/([\w-]+)/);
  if (m){ showLegal(m[1]); return; }
  m = h.match(/^#\/([\w-]+)/);
  if (m && PAGE_NAMES.indexOf(m[1]) >= 0){ showPage(m[1]); return; }
  showHome();
}
window.addEventListener('hashchange', route);

/* Skip link + breadcrumb "Tools": go home, then scroll to the tools grid
   (a plain #tools hash would be swallowed by the router). */
document.querySelectorAll('[data-scroll-tools]').forEach(a=>{
  a.addEventListener('click', e=>{
    e.preventDefault();
    if (location.hash && location.hash !== '#/') { history.pushState(null, '', '#/'); }
    showHome();
    applySeo();
    const t = document.getElementById('tools');
    if (t){
      const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      t.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
      t.focus({ preventScroll: true });
    }
  });
});

/* ================= per-route SEO (title, description, canonical, social) =================
   Each hash route gets its own document title and meta description so the
   page a visitor (or a search / AI engine) lands on describes itself. */
const SEO_HOME = {
  title: 'Free PDF File Tools — Merge Pages, Convert to Text',
  desc: 'Merge PDF pages, compress a document file, convert PDF to Word or extract text free online — 27 browser tools. No upload, signup, watermark or daily limit.'
};
const SEO_PAGES = {
  how:     { title: 'How PDFCraftFree Works — PDF Tools That Run in Your Browser | PDFCraftFree',
             desc: 'PDFCraftFree downloads the tool to your browser and processes your file on your own device — no upload, no server queue, no database. Here is how it works, step by step.' },
  compare: { title: 'PDFCraftFree vs iLovePDF — Free Plan Limits Compared | PDFCraftFree',
             desc: 'iLovePDF free caps files per task, limits PDF to Word to 1 file / 15 MB and keeps OCR behind Premium. PDFCraftFree: the same style of tools, free, uncapped, and never uploaded.' },
  guides:  { title: 'Guides & How-Tos — Merge, Compress, OCR & Form Photos | PDFCraftFree',
             desc: 'Practical walkthroughs: merge degree and transcript PDFs, shrink a PDF under 2 MB or 200 KB, Urdu OCR tips, CNIC and passport photo sizes, HEIC to JPG, and more.' },
  faq:     { title: 'FAQ — Is PDFCraftFree Free? Are Files Uploaded? | PDFCraftFree',
             desc: 'Direct answers: PDFCraftFree is completely free, files are never uploaded or stored, there is no database, no signup, no watermark and no file limit. OCR works in 100+ languages.' }
};
function seoClamp(s, n){
  s = String(s || '').replace(/\s+/g, ' ').trim();
  if (s.length <= n) return s;
  const cut = s.slice(0, n - 1);
  return cut.slice(0, Math.max(40, cut.lastIndexOf(' '))) + '…';
}
function seoSet(title, desc, hash){
  document.title = title;
  /* Canonical + og:url ALWAYS stay on the clean homepage URL. Hash routes are
     app states, not indexable pages — the indexable version of each tool is
     its clean landing page (e.g. /merge-pdf/). Title/description still update
     per route for the visitor. */
  const url = 'https://pdfcraftfree.online/';
  const set = (id, val) => { const el = document.getElementById(id); if (el) el.setAttribute('content', val); };
  set('seoDesc', desc); set('ogTitle', title); set('ogDesc', desc); set('twTitle', title); set('twDesc', desc);
  set('ogUrl', url);
  const can = document.getElementById('seoCanonical'); if (can) can.setAttribute('href', url);
}
function applySeo(){
  const h = location.hash || '';
  let m = h.match(/^#\/tool\/([\w-]+)/);
  if (m && toolBySlug[m[1]]){ const t = toolBySlug[m[1]];
    seoSet(t.name + ' — Free Online, No Upload | PDFCraftFree', seoClamp(t.desc, 160), h); return; }
  m = h.match(/^#\/details\/([\w-]+)/);
  if (m && toolBySlug[m[1]]){ const t = toolBySlug[m[1]];
    seoSet(t.name + ' — Guide & Details | PDFCraftFree', seoClamp(t.about, 160), h); return; }
  m = h.match(/^#\/legal\/([\w-]+)/);
  if (m && LEGAL[m[1]]){
    seoSet(LEGAL[m[1]].title + ' | PDFCraftFree', SEO_HOME.desc, h); return; }
  m = h.match(/^#\/([\w-]+)/);
  if (m && SEO_PAGES[m[1]]){ seoSet(SEO_PAGES[m[1]].title, SEO_PAGES[m[1]].desc, h); return; }
  seoSet(SEO_HOME.title, SEO_HOME.desc, '');
}
window.addEventListener('hashchange', applySeo);
applySeo();

/* ================= workspace state ================= */
let state = { files: [], thumbs: [], marked: new Set(), order: [] };
function resetState(){ state = { files: [], thumbs: [], marked: new Set(), order: [] }; }

function openTool(slug){
  const t = toolBySlug[slug]; currentTool = t; resetState();
  hideAll(); $('#toolView').classList.add('on');
  $('#crumbName').textContent = t.name;
  $('#toolTitle').textContent = t.name;
  $('#toolDesc').textContent = t.desc;
  if ($('#runBtn').textContent === 'Loading engine…') $('#runBtn').disabled = false;
  $('#runBtn').textContent = runLabel(t);
  $('#results').innerHTML=''; $('#extraArea').innerHTML=''; clearAlerts(); hideProgress();
  buildInput(t); buildOpts(t); buildContent(t);
  window.scrollTo({top:0});
  preloadToolLibs(t.slug);
}
function runLabel(t){
  return { 'universal-converter':'Convert file','extract-zip':'Extract files','merge-pdf':'Merge PDFs','split-pdf':'Split PDF','compress-pdf':'Compress PDF','rotate-pdf':'Rotate & save','delete-pages':'Delete marked pages','organize-pdf':'Save new order','page-numbers':'Add page numbers','watermark-pdf':'Add watermark','jpg-to-pdf':'Create PDF','pdf-to-jpg':'Convert to images','pdf-to-text':'Extract text','ocr-image':'Run OCR','ocr-pdf':'Run OCR on PDF','pdf-to-word':'Convert to Word','pdf-to-excel':'Convert to Excel','pdf-to-pptx':'Convert to PowerPoint','word-to-pdf':'Convert to PDF','excel-to-pdf':'Convert to PDF','compress-image':'Compress image','resize-image':'Resize image','convert-image':'Convert image','heic-to-jpg':'Convert to JPG','photo-size':'Reduce to target size','text-to-pdf':'Create PDF','edit-metadata':'Save metadata' }[t.slug] || 'Process';
}

function buildInput(t){
  const area = $('#inputArea'); area.innerHTML='';
  if (!t.accept){
    const ta = document.createElement('div'); ta.className='field';
    ta.innerHTML = '<label for="textInput">Your text</label><textarea id="textInput" placeholder="Type or paste your text here…"></textarea>';
    area.appendChild(ta); return;
  }
  const dz = document.createElement('div'); dz.className='dropzone'; dz.setAttribute('role','button'); dz.setAttribute('tabindex','0'); dz.setAttribute('aria-label','Add files for ' + t.name + ' — drop files here or press Enter to browse');
  dz.innerHTML = '<div class="big">Drop your file'+(t.multi?'s':'')+' here, or tap to browse</div><p>'+(t.accept==='image/*' ? 'JPG, PNG or WebP' : t.accept==='.pdf' ? 'PDF files' : t.accept) + ' · no size or count limit · held in memory only, never stored</p>';
  const input = document.createElement('input'); input.type='file'; input.accept=t.accept; if(t.multi) input.multiple=true; input.className='file-input-hidden'; input.tabIndex=-1; input.setAttribute('aria-hidden','true');
  dz.appendChild(input);
  dz.addEventListener('click', ()=>input.click());
  dz.addEventListener('keydown', e=>{ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); input.click(); }});
  ['dragover','dragenter'].forEach(ev=>dz.addEventListener(ev, e=>{ e.preventDefault(); dz.classList.add('drag'); }));
  ['dragleave','drop'].forEach(ev=>dz.addEventListener(ev, e=>{ e.preventDefault(); dz.classList.remove('drag'); }));
  dz.addEventListener('drop', e=>{ addFiles([...e.dataTransfer.files]); });
  input.addEventListener('change', ()=>{ addFiles([...input.files]); input.value=''; });
  if (t.slug==='universal-converter'){
    /* Prominent upload button at the very top of the converter workspace:
       one tap opens the device file picker (phone or computer), and the
       chosen file loads straight into the tool, ready to convert. */
    const bar = document.createElement('div'); bar.className='upload-bar';
    bar.innerHTML = '<button type="button" class="btn btn-brand upload-btn" id="bigUploadBtn"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/></svg> Upload File</button>'
      + '<div class="upload-status" id="uploadStatus" aria-live="polite">Select a file from your phone or computer — it loads right away, ready to convert. You can also drag &amp; drop a file into the box below.</div>';
    bar.querySelector('#bigUploadBtn').addEventListener('click', ()=>input.click());
    area.appendChild(bar);
  }
  area.appendChild(dz);
  const list = document.createElement('div'); list.className='filelist'; list.id='fileList'; area.appendChild(list);
}

async function addFiles(files){
  clearAlerts();
  const t = currentTool;
  /* No artificial size cap: files are processed in the browser's memory, so the
     only limit is the device itself. Nothing is uploaded or stored anywhere. */
  for (const f of files){
    if (!t.multi) state.files = [f]; else state.files.push(f);
  }
  renderFileList();
  if (['delete-pages','organize-pdf'].includes(t.slug) && state.files.length) await buildThumbs();
  if (t.slug==='edit-metadata' && state.files.length) await loadMetadata();
  if (t.slug==='universal-converter' && state.files.length){
    populateUniFormats();
    const us = document.getElementById('uploadStatus');
    if (us){ us.textContent = 'File ready: '+state.files[0].name+' ('+fmtBytes(state.files[0].size)+') — now choose a format below and press “Convert file”.'; us.classList.add('ready'); }
  }
}

function renderFileList(){
  const list = $('#fileList'); if(!list) return; list.innerHTML='';
  state.files.forEach((f, i)=>{
    const row = document.createElement('div'); row.className='filerow';
    const name = document.createElement('span'); name.className='fname'; name.textContent=f.name;
    const size = document.createElement('span'); size.className='fsize'; size.textContent=fmtBytes(f.size);
    row.appendChild(name); row.appendChild(size);
    if (currentTool.multi && state.files.length>1){
      const up = document.createElement('button'); up.className='icon-btn'; up.textContent='↑'; up.title='Move up'; up.setAttribute('aria-label','Move ' + f.name + ' up');
      up.addEventListener('click', ()=>{ if(i>0){ [state.files[i-1],state.files[i]]=[state.files[i],state.files[i-1]]; renderFileList(); }});
      const dn = document.createElement('button'); dn.className='icon-btn'; dn.textContent='↓'; dn.title='Move down'; dn.setAttribute('aria-label','Move ' + f.name + ' down');
      dn.addEventListener('click', ()=>{ if(i<state.files.length-1){ [state.files[i+1],state.files[i]]=[state.files[i],state.files[i+1]]; renderFileList(); }});
      row.appendChild(up); row.appendChild(dn);
    }
    const del = document.createElement('button'); del.className='icon-btn'; del.textContent='✕'; del.title='Remove file'; del.setAttribute('aria-label','Remove ' + f.name);
    del.addEventListener('click', ()=>{ state.files.splice(i,1); renderFileList(); });
    row.appendChild(del);
    list.appendChild(row);
  });
  if (currentTool && currentTool.slug==='universal-converter' && !state.files.length){
    const us = document.getElementById('uploadStatus');
    if (us){ us.textContent = 'Select a file from your phone or computer — it loads right away, ready to convert. You can also drag & drop a file into the box below.'; us.classList.remove('ready'); }
  }
}

async function buildThumbs(){
  const extra = $('#extraArea'); extra.innerHTML = '<p style="color:var(--muted)">Rendering page previews…</p>';
  try {
    await ensureLibs(['pdfjsLib']);
    const pdf = await pdfJsDoc(state.files[0]);
    state.thumbs = []; state.marked = new Set(); state.order = [];
    const wrap = document.createElement('div'); wrap.className='thumbs'; wrap.id='thumbGrid';
    for (let p=1; p<=pdf.numPages; p++){
      const page = await pdf.getPage(p);
      const vp = page.getViewport({scale: 0.35});
      const c = document.createElement('canvas'); c.width=vp.width; c.height=vp.height;
      await page.render({canvasContext: c.getContext('2d'), viewport: vp}).promise;
      state.thumbs.push(c.toDataURL('image/jpeg', 0.7)); state.order.push(p-1);
    }
    extra.innerHTML='';
    const hint = document.createElement('p'); hint.style.color='var(--muted)'; hint.style.fontSize='.92rem';
    hint.textContent = currentTool.slug==='delete-pages' ? 'Tap pages to mark them for deletion (marked pages turn red), then press “Delete marked pages”.' : 'Use the ← → buttons under each page to change the order, then press “Save new order”.';
    extra.appendChild(hint); extra.appendChild(wrap);
    renderThumbs();
  } catch(e){ extra.innerHTML=''; showErr(e.message || 'Could not render page previews for this PDF.'); }
}
function renderThumbs(){
  const wrap = $('#thumbGrid'); if(!wrap) return; wrap.innerHTML='';
  const seq = currentTool.slug==='organize-pdf' ? state.order : state.thumbs.map((_,i)=>i);
  seq.forEach((pageIdx, pos)=>{
    const b = document.createElement('div'); b.className='thumb' + (state.marked.has(pageIdx) ? ' marked' : '');
    const img = document.createElement('img'); img.src = state.thumbs[pageIdx]; img.alt = 'Page '+(pageIdx+1);
    const no = document.createElement('span'); no.className='pno'; no.textContent='Page '+(pageIdx+1);
    b.appendChild(img); b.appendChild(no);
    if (currentTool.slug==='delete-pages'){
      b.setAttribute('role','button'); b.style.cursor='pointer'; b.tabIndex=0; b.dataset.page=pageIdx;
      b.setAttribute('aria-pressed', state.marked.has(pageIdx) ? 'true' : 'false');
      b.setAttribute('aria-label','Page ' + (pageIdx+1) + (state.marked.has(pageIdx) ? ' — marked for deletion' : ' — press to mark for deletion'));
      const toggleThumb = ()=>{ state.marked.has(pageIdx) ? state.marked.delete(pageIdx) : state.marked.add(pageIdx); renderThumbs(); const nb=document.querySelector('.thumb[data-page="'+pageIdx+'"]'); if(nb) nb.focus(); };
      b.addEventListener('click', toggleThumb);
      b.addEventListener('keydown', e=>{ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); toggleThumb(); } });
    } else {
      const btns = document.createElement('div'); btns.className='order-btns';
      const l = document.createElement('button'); l.textContent='←'; l.title='Move earlier'; l.setAttribute('aria-label','Move page ' + (pageIdx+1) + ' earlier');
      l.addEventListener('click', ()=>{ if(pos>0){ [state.order[pos-1],state.order[pos]]=[state.order[pos],state.order[pos-1]]; renderThumbs(); }});
      const r = document.createElement('button'); r.textContent='→'; r.title='Move later'; r.setAttribute('aria-label','Move page ' + (pageIdx+1) + ' later');
      r.addEventListener('click', ()=>{ if(pos<state.order.length-1){ [state.order[pos+1],state.order[pos]]=[state.order[pos],state.order[pos+1]]; renderThumbs(); }});
      btns.appendChild(l); btns.appendChild(r); b.appendChild(btns);
    }
    wrap.appendChild(b);
  });
}

function fieldHTML(id, label, inner, hint){
  const ctrl = hint ? inner.replace(/<(input|select|textarea)/, '<$1 aria-describedby="'+id+'-hint"') : inner;
  return '<div class="field"><label for="'+id+'">'+label+'</label>'+ctrl+(hint?'<div class="hint" id="'+id+'-hint">'+hint+'</div>':'')+'</div>';
}
/* Full Tesseract language list. The first group is bundled with the site
   (works offline); every other pack downloads once from the public
   Tesseract language library when selected — the document never uploads. */
const OCR_LANGS = [
 ['eng','English'],['urd','Urdu — اردو'],['ara','Arabic — العربية'],['hin','Hindi — हिन्दी'],['eng+urd','English + Urdu'],['eng+ara','English + Arabic'],['eng+hin','English + Hindi'],
 ['fas','Persian — فارسی'],['pus','Pashto — پښتو'],['snd','Sindhi — سنڌي'],['pan','Punjabi — ਪੰਜਾਬੀ'],['ben','Bengali — বাংলা'],['tam','Tamil — தமிழ்'],['tel','Telugu — తెలుగు'],['mar','Marathi — मराठी'],['guj','Gujarati — ગુજરાતી'],['kan','Kannada — ಕನ್ನಡ'],['mal','Malayalam — മലയാളം'],['nep','Nepali — नेपाली'],['sin','Sinhala — සිංහල'],['asm','Assamese — অসমীয়া'],['ori','Odia — ଓଡ଼ିଆ'],['san','Sanskrit — संस्कृतम्'],
 ['spa','Spanish — Español'],['fra','French — Français'],['deu','German — Deutsch'],['ita','Italian — Italiano'],['por','Portuguese — Português'],['nld','Dutch — Nederlands'],['cat','Catalan — Català'],['glg','Galician — Galego'],['eus','Basque — Euskara'],['oci','Occitan — Provençal'],['cos','Corsican — Corsu'],['epo','Esperanto'],['lat','Latin — Latina'],
 ['rus','Russian — Русский'],['ukr','Ukrainian — Українська'],['bel','Belarusian — Беларуская'],['bul','Bulgarian — Български'],['srp','Serbian — Српски'],['srp_latn','Serbian (Latin) — Srpski'],['mkd','Macedonian — Македонски'],['bos','Bosnian — Bosanski'],['hrv','Croatian — Hrvatski'],['slv','Slovenian — Slovenščina'],['ces','Czech — Čeština'],['slk','Slovak — Slovenčina'],['pol','Polish — Polski'],['hun','Hungarian — Magyar'],['ron','Romanian — Română'],['sqi','Albanian — Shqip'],['ell','Greek — Ελληνικά'],['grc','Greek (Ancient) — Ἀρχαία'],['tur','Turkish — Türkçe'],['tat','Tatar — Татарча'],['aze','Azerbaijani — Azərbaycan'],['aze_cyrl','Azerbaijani (Cyrillic)'],['kat','Georgian — ქართული'],['kat_old','Georgian (Old)'],['kaz','Kazakh — Қазақша'],['kir','Kyrgyz — Кыргызча'],['uzb','Uzbek — O‘zbek'],['uzb_cyrl','Uzbek (Cyrillic)'],['tgk','Tajik — Тоҷикӣ'],['uig','Uyghur — ئۇيغۇرچە'],['mon','Mongolian — Монгол'],['heb','Hebrew — עברית'],['yid','Yiddish — ייִדיש'],['syr','Syriac — ܣܘܪܝܝܐ'],['kmr','Kurdish (Kurmanji)'],
 ['chi_sim','Chinese Simplified — 简体中文'],['chi_tra','Chinese Traditional — 繁體中文'],['jpn','Japanese — 日本語'],['kor','Korean — 한국어'],['vie','Vietnamese — Tiếng Việt'],['tha','Thai — ไทย'],['khm','Khmer — ខ្មែរ'],['lao','Lao — ລາວ'],['mya','Burmese — မြန်မာ'],['dzo','Dzongkha — རྫོང་ཁ'],
 ['ind','Indonesian — Bahasa Indonesia'],['msa','Malay — Bahasa Melayu'],['fil','Filipino — Tagalog'],['ceb','Cebuano'],['jav','Javanese — Basa Jawa'],['sun','Sundanese — Basa Sunda'],
 ['dan','Danish — Dansk'],['nor','Norwegian — Norsk'],['swe','Swedish — Svenska'],['fin','Finnish — Suomi'],['isl','Icelandic — Íslenska'],['est','Estonian — Eesti'],['lav','Latvian — Latviešu'],['lit','Lithuanian — Lietuvių'],['gle','Irish — Gaeilge'],['cym','Welsh — Cymraeg'],['ltz','Luxembourgish — Lëtzebuergesch'],['mlt','Maltese — Malti'],['afr','Afrikaans'],['amh','Amharic — አማርኛ'],['tir','Tigrinya — ትግርኛ'],['swa','Swahili — Kiswahili'],['yor','Yoruba — Yorùbá'],['hat','Haitian Creole — Kreyòl Ayisyen'],['chr','Cherokee — ᏣᎳᎩ'],['iku','Inuktitut — ᐃᓄᒃᑎᑐᑦ'],['mri','Maori — Te Reo'],['que','Quechua — Runasimi'],['ton','Tongan — Lea Faka-Tonga'],['enm','English (Middle)'],['frm','French (Middle)'],['ita_old','Italian (Old)'],['spa_old','Spanish (Old)'],['frk','Frankish']
];
function ocrLangSelectHTML(id){
  const opt = p=>'<option value="'+p[0]+'">'+p[1]+'</option>';
  return '<select id="'+id+'"><optgroup label="Built into the site — work offline">'+OCR_LANGS.slice(0,7).map(opt).join('')+'</optgroup><optgroup label="All other languages — pack downloads once, your file never uploads">'+OCR_LANGS.slice(7).map(opt).join('')+'</optgroup></select>';
}
const OCR_LANG_HINT = 'English, Urdu, Arabic and Hindi are built into the site and work offline. Any other language pack downloads once from the public Tesseract library — only the language data is fetched; your document is never uploaded.';

function buildOpts(t){
  const o = $('#optsArea'); o.innerHTML='';
  const S = (id, opts)=> '<select id="'+id+'" name="'+id+'">'+opts.map(x=>'<option value="'+x[0]+'">'+x[1]+'</option>').join('')+'</select>';
  const N = (id, val, extra)=> '<input type="number" id="'+id+'" name="'+id+'" value="'+val+'" '+(extra||'')+'>';
  const T = (id, val, ph)=> '<input type="text" id="'+id+'" name="'+id+'" value="'+val+'" placeholder="'+(ph||'')+'">';
  const R = (id, min, max, val)=> '<input type="range" id="'+id+'" name="'+id+'" min="'+min+'" max="'+max+'" value="'+val+'" step="1">';
  switch(t.slug){
    case 'split-pdf':
      o.innerHTML = fieldHTML('splitMode','Mode', S('splitMode',[['ranges','Extract page ranges'],['every','Split every N pages'],['each','Every page as its own PDF']]))
        + fieldHTML('splitRanges','Page ranges', T('splitRanges','1-3','e.g. 1-3, 5, 8-10'), 'Used in “Extract page ranges” mode.')
        + fieldHTML('splitEvery','Pages per file', N('splitEvery',3,'min="1"'), 'Used in “Split every N pages” mode.');
      break;
    case 'compress-pdf':
      o.innerHTML = fieldHTML('compQuality','Compression level', S('compQuality',[['balanced','Balanced — good quality, much smaller'],['strong','Strong — smallest file (for strict KB limits)'],['light','Light — near-original quality']]), 'Strong mode re-renders pages as images; text will no longer be selectable.');
      break;
    case 'rotate-pdf':
      o.innerHTML = fieldHTML('rotDeg','Rotate by', S('rotDeg',[['90','90° clockwise'],['180','180°'],['270','90° counter-clockwise']]))
        + fieldHTML('rotPages','Pages', T('rotPages','','Leave empty for all pages, or e.g. 1-3, 5'));
      break;
    case 'page-numbers':
      o.innerHTML = fieldHTML('pnPos','Position', S('pnPos',[['bc','Bottom centre'],['bl','Bottom left'],['br','Bottom right'],['tc','Top centre'],['tr','Top right']]))
        + fieldHTML('pnFmt','Format', S('pnFmt',[['plain','Just the number (3)'],['of','Number of total (3 of 12)'],['page','“Page 3” / “Page 3 of 12”']]))
        + fieldHTML('pnStart','Start numbering at', N('pnStart',1,'min="0"'));
      break;
    case 'watermark-pdf':
      o.innerHTML = fieldHTML('wmText','Watermark text', T('wmText','CONFIDENTIAL'))
        + fieldHTML('wmSize','Text size', N('wmSize',42,'min="10" max="120"'))
        + fieldHTML('wmOpacity','Opacity', R('wmOpacity',5,60,22), 'Lower = more subtle. Shown as a percentage.');
      break;
    case 'jpg-to-pdf':
      o.innerHTML = fieldHTML('j2pSize','Page size', S('j2pSize',[['a4','A4 (fit image on page)'],['fit','Fit page to each image']]))
        + fieldHTML('j2pMargin','Margin (points)', N('j2pMargin',24,'min="0" max="100"'));
      break;
    case 'pdf-to-jpg':
      o.innerHTML = fieldHTML('p2jDpi','Resolution', S('p2jDpi',[['1','Screen — 72 DPI'],['2','Sharp — 144 DPI'],['3','Print — 216 DPI']]))
        + fieldHTML('p2jFmt','Format', S('p2jFmt',[['jpeg','JPG (smaller)'],['png','PNG (lossless)']]));
      break;
    case 'ocr-image': case 'ocr-pdf':
      o.innerHTML = fieldHTML('ocrLang','Document language', ocrLangSelectHTML('ocrLang'), OCR_LANG_HINT);
      break;
    case 'compress-image':
      o.innerHTML = fieldHTML('ciQuality','Quality', R('ciQuality',10,95,70), 'Lower quality = smaller file. Watch the before/after sizes.')
        + fieldHTML('ciMaxW','Max width (px, optional)', N('ciMaxW','','min="50" placeholder="Original width"'));
      break;
    case 'resize-image':
      o.innerHTML = fieldHTML('riPreset','Preset', S('riPreset',[['custom','Custom size'],['cnic','Passport portal — 350×467 px'],['passport','Passport 35×45 mm — 413×531 px'],['2x2','2×2 inch — 600×600 px'],['half','50% of original'],['quarter','25% of original']]))
        + fieldHTML('riW','Width (px)', N('riW',800,'min="1"'))
        + fieldHTML('riH','Height (px)', N('riH',1000,'min="1"'), 'Used by the “Custom size” preset.');
      break;
    case 'convert-image':
      o.innerHTML = fieldHTML('cvFmt','Convert to', S('cvFmt',[['jpeg','JPG'],['png','PNG'],['webp','WebP']]))
        + fieldHTML('cvQuality','Quality (JPG/WebP)', R('cvQuality',10,100,88));
      break;
    case 'photo-size':
      o.innerHTML = fieldHTML('psTarget','Target size (KB)', N('psTarget',50,'min="5" max="5000"'), 'Common portal limits: 20 KB, 50 KB, 100 KB, 200 KB.')
        + fieldHTML('psFmtNote','Output','<input type="text" id="psFmtNote" name="psFmtNote" value="JPG — the format portals accept" disabled>');
      break;
    case 'text-to-pdf':
      o.innerHTML = fieldHTML('t2pTitle','Document title (optional)', T('t2pTitle','','Shown at the top of the first page'))
        + fieldHTML('t2pSize','Text size', S('t2pSize',[['11','Normal (11 pt)'],['13','Large (13 pt)'],['15','Extra large (15 pt)']]));
      break;
    case 'universal-converter': {
      o.innerHTML = fieldHTML('uniFormat','Convert to', '<select id="uniFormat"><option value="">— add a file first, formats appear here —</option></select>', 'The list depends on your file type. Every conversion listed is free, with no size or count limit.')
        + fieldHTML('ocrLang','OCR language (only used for image → text)', ocrLangSelectHTML('ocrLang'), OCR_LANG_HINT);
      break;
    }
    case 'pdf-to-excel':
      o.innerHTML = fieldHTML('p2eMode','Spreadsheet layout', S('p2eMode',[['pages','One worksheet per PDF page'],['single','All pages in one worksheet']]), 'Each text item becomes a cell; rows follow the PDF’s lines.');
      break;
    case 'word-to-pdf':
      o.innerHTML = fieldHTML('w2pSize','Text size', S('w2pSize',[['11','Normal (11 pt)'],['13','Large (13 pt)'],['15','Extra large (15 pt)']]));
      break;
    case 'edit-metadata':
      o.innerHTML = '<div class="field"><label>Current metadata</label><div class="hint" id="metaCurrent">Add a PDF to see its current title, author, subject and keywords.</div></div>'
        + fieldHTML('mdTitle','New title', T('mdTitle',''))
        + fieldHTML('mdAuthor','New author', T('mdAuthor',''))
        + fieldHTML('mdSubject','New subject', T('mdSubject',''))
        + fieldHTML('mdKeywords','New keywords (comma separated)', T('mdKeywords',''));
      break;
  }
}
async function loadMetadata(){
  try {
    await ensureLibs(['PDFLib']);
    const doc = await fileToPdfDoc(state.files[0]);
    const cur = { Title: doc.getTitle()||'', Author: doc.getAuthor()||'', Subject: doc.getSubject()||'', Keywords: doc.getKeywords()||'' };
    const el = $('#metaCurrent');
    if (el) el.textContent = 'Title: '+(cur.Title||'—')+' · Author: '+(cur.Author||'—')+' · Subject: '+(cur.Subject||'—')+' · Keywords: '+(cur.Keywords||'—');
    const set = (id,v)=>{ const i=document.getElementById(id); if(i && !i.value) i.value=v; };
    set('mdTitle',cur.Title); set('mdAuthor',cur.Author); set('mdSubject',cur.Subject); set('mdKeywords',cur.Keywords);
  } catch(e){ showErr(e.message); }
}

function buildContent(t){
  const rel = TOOLS.filter(x=>x.cat===t.cat && x.slug!==t.slug).slice(0,4);
  const intro = (t.about || '').split('. ')[0] + '.';
  $('#toolContent').innerHTML =
    '<p class="tool-intro">' + intro + '</p>'
    + '<p><a class="btn btn-ghost" href="#/details/' + t.slug + '">Full guide &amp; details for ' + t.name + '</a></p>'
    + '<h2 id="related-tools">Related tools</h2><div class="related">' + rel.map(r=>'<button data-rel="' + r.slug + '">' + r.name + '</button>').join('') + '</div>';
  document.querySelectorAll('[data-rel]').forEach(b=>b.addEventListener('click', ()=>{ location.hash = '#/tool/' + b.dataset.rel; }));
}

$('#resetBtn').addEventListener('click', ()=>{ if(currentTool) openTool(currentTool.slug); });
$('#runBtn').addEventListener('click', async ()=>{
  if (!currentTool) return;
  clearAlerts(); $('#results').innerHTML=''; hideProgress();
  const btn = $('#runBtn'); btn.disabled = true;
  try {
    const libs = libsForTool(currentTool.slug);
    if (libs.length && !libs.every(libLoaded)){ btn.textContent = 'Loading engine…'; setProgress(1, 'Loading engine…'); }
    await ensureLibs(libs);
    btn.textContent = runLabel(currentTool);
    setProgress(1, 'Working…');
    await runTool(currentTool);
  }
  catch(e){ console.error(e); showErr(e.message || 'Something went wrong while processing. Try a smaller file or a different format.'); }
  finally { btn.disabled = false; if (currentTool) btn.textContent = runLabel(currentTool); hideProgress(); }
});

function needFile(){ if(!state.files.length) throw new Error('Please add a file first — drop it in the box above or tap to browse.'); return state.files[0]; }
function outputName(file, suffix, ext){ const base = file.name.replace(/\.[^.]+$/,''); return base + suffix + '.' + ext; }

/* ================= conversion helpers (Office + Universal Converter) ================= */
function fileExt(f){ const p=(f.name||'').split('.'); return p.length>1 ? p.pop().toLowerCase() : ''; }

async function pdfPageRows(f){
  const pdf = await pdfJsDoc(f); const pages = [];
  for (let p=1;p<=pdf.numPages;p++){
    setProgress((p-1)/pdf.numPages*100, 'Reading page '+p+' of '+pdf.numPages+'…');
    const page = await pdf.getPage(p); const tc = await page.getTextContent();
    const items = tc.items.map(it=>({s:it.str, x:it.transform[4], y:it.transform[5]})).filter(it=>it.s && it.s.trim());
    items.sort((a,b)=> (b.y-a.y) || (a.x-b.x));
    const lines = []; let cur = null;
    items.forEach(it=>{ if (!cur || Math.abs(cur.y-it.y)>4){ cur={y:it.y, cells:[]}; lines.push(cur); } cur.cells.push(it.s); });
    pages.push(lines.map(l=>l.cells));
  }
  return pages;
}
function pagesToPlainText(pages){
  return pages.map((lines,i)=> '\n\n----- Page '+(i+1)+' -----\n' + lines.map(c=>c.join('  ')).join('\n')).join('').trim();
}
async function buildDocxBlob(pages){
  /* A real .docx is a ZIP of Office Open XML — written directly with JSZip,
     so Word, Google Docs and LibreOffice all open it natively. */
  const esc = s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  let body = '';
  pages.forEach((lines, pi)=>{
    lines.forEach(cells=>{ body += '<w:p><w:r><w:t xml:space="preserve">'+esc(cells.join('   '))+'</w:t></w:r></w:p>'; });
    if (pi < pages.length-1) body += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
  });
  if (!body) body = '<w:p/>';
  const documentXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + body
    + '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>';
  const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
  const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
  const zip = newZip();
  zip.file('[Content_Types].xml', contentTypes);
  zip.folder('_rels').file('.rels', rels);
  zip.file('word/document.xml', documentXml);
  const blob = await zip.generateAsync({type:'blob', mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
  return { blob, ext:'docx' };
}
function textToPdfBlob(text, title, sizePt){
  needLib('jspdf', 'PDF writer');
  const { jsPDF } = window.jspdf;
  const size = sizePt || 11;
  const doc = new jsPDF({unit:'pt', format:'a4'});
  const pageW = doc.internal.pageSize.getWidth(), pageH = doc.internal.pageSize.getHeight();
  let y = 56;
  if (title){ doc.setFont('helvetica','bold'); doc.setFontSize(15); doc.splitTextToSize(title, pageW-96).forEach(l=>{ doc.text(l, 48, y); y += 22; }); y += 8; }
  doc.setFont('helvetica','normal'); doc.setFontSize(size);
  const lineH = size*1.5;
  (text||'').split('\n').forEach(raw=>{
    doc.splitTextToSize(raw.length ? raw : ' ', pageW-96).forEach(line=>{
      if (y > pageH-56){ doc.addPage(); y = 56; }
      doc.text(line, 48, y); y += lineH;
    });
  });
  return doc.output('blob');
}
async function buildExcelBlob(pages, mode){
  if (typeof XLSX === 'undefined') return null;
  const wb = XLSX.utils.book_new();
  if (mode === 'single'){
    const rows = []; pages.forEach(lines=>lines.forEach(c=>rows.push(c)));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows.length ? rows : [['']]), 'Converted');
  } else {
    pages.forEach((lines,i)=> XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(lines.length ? lines : [['']]), 'Page '+(i+1)));
  }
  const arr = XLSX.write(wb, {bookType:'xlsx', type:'array'});
  return new Blob([arr], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
function rowsToCsv(rows){
  return rows.map(r=>r.map(c=>{ const s=String(c==null?'':c); return /[",\n]/.test(s) ? '"'+s.replace(/"/g,'""')+'"' : s; }).join(',')).join('\n');
}
async function buildPptxBlob(f, outName){
  if (typeof PptxGenJS === 'undefined') throw new Error('The PowerPoint library failed to load. Check your connection and reload the page.');
  const pdf = await pdfJsDoc(f);
  const first = await pdf.getPage(1); const vp1 = first.getViewport({scale:1});
  const W = Math.max(4, vp1.width/72), H = Math.max(3, vp1.height/72);
  const pres = new PptxGenJS();
  pres.defineLayout({name:'PAGE', width:W, height:H}); pres.layout = 'PAGE';
  for (let p=1;p<=pdf.numPages;p++){
    setProgress((p-1)/pdf.numPages*100, 'Building slide '+p+' of '+pdf.numPages+'…');
    const page = await pdf.getPage(p); const vp = page.getViewport({scale:2});
    const c = document.createElement('canvas'); c.width=vp.width; c.height=vp.height;
    const ctx = c.getContext('2d'); ctx.fillStyle='#ffffff'; ctx.fillRect(0,0,c.width,c.height);
    await page.render({canvasContext:ctx, viewport:vp}).promise;
    pres.addSlide().addImage({data:c.toDataURL('image/jpeg',0.85), x:0, y:0, w:W, h:H});
    c.width = 0;
  }
  try { const blob = await pres.write({outputType:'blob'}); if (blob) return blob; } catch(e){}
  await pres.writeFile({fileName: outName});
  return null;
}
async function pdfToImagesZipBlob(f, fmt){
  const pdf = await pdfJsDoc(f); const zip = newZip();
  for (let p=1;p<=pdf.numPages;p++){
    setProgress((p-1)/pdf.numPages*100, 'Converting page '+p+' of '+pdf.numPages+'…');
    const page = await pdf.getPage(p); const vp = page.getViewport({scale:2});
    const c = document.createElement('canvas'); c.width=vp.width; c.height=vp.height;
    const ctx = c.getContext('2d'); ctx.fillStyle='#ffffff'; ctx.fillRect(0,0,c.width,c.height);
    await page.render({canvasContext:ctx, viewport:vp}).promise;
    zip.file('page-'+String(p).padStart(2,'0')+'.'+(fmt==='jpeg'?'jpg':'png'), await canvasToBlob(c,'image/'+fmt,0.92));
    c.width = 0;
  }
  return await zip.generateAsync({type:'blob'});
}
async function sheetFileToRows(f){
  if (typeof XLSX === 'undefined') throw new Error('The spreadsheet library failed to load. Check your connection and reload the page.');
  const wb = XLSX.read(await f.arrayBuffer());
  const sheets = [];
  wb.SheetNames.forEach(name=>{
    sheets.push({ name, rows: XLSX.utils.sheet_to_json(wb.Sheets[name], {header:1, raw:false, defval:''}) });
  });
  return sheets;
}
async function docxFileToText(f){
  /* A .docx is a ZIP of XML — read each paragraph's text runs from word/document.xml. */
  const zip = await newZip().loadAsync(await f.arrayBuffer());
  const entry = zip.file('word/document.xml');
  if (!entry) throw new Error('This does not look like a valid .docx file.');
  const xml = await entry.async('text');
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const paras = [...doc.getElementsByTagName('w:p')].map(p => [...p.getElementsByTagName('w:t')].map(t => t.textContent).join(''));
  return paras.join('\n');
}
async function pptxSlideTexts(f){
  /* A .pptx is a ZIP of XML slides — read each slide's text runs in slide order. */
  const zip = await newZip().loadAsync(await f.arrayBuffer());
  const names = Object.keys(zip.files).filter(n=>/^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a,b)=> (parseInt(a.match(/slide(\d+)\.xml/)[1]) - parseInt(b.match(/slide(\d+)\.xml/)[1])));
  if (!names.length) throw new Error('No slides were found in this PowerPoint file.');
  const slides = [];
  for (const n of names){
    const xml = await zip.files[n].async('text');
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    const runs = [...doc.getElementsByTagName('a:t')].map(el=>el.textContent);
    slides.push(runs.join(' ').replace(/\s+/g,' ').trim());
  }
  return slides;
}
/* ================= Universal Converter (in-browser only) =================
   Every conversion runs in the visitor's browser — there is no server
   engine and no upload path, exactly as the site promises. */
function uniTargetsFor(f){
  const ext = fileExt(f); const type = f.type || '';
  if (ext==='pdf') return [['docx','Word (.docx)'],['xlsx','Excel (.xlsx)'],['pptx','PowerPoint (.pptx)'],['txt','Text (.txt)'],['jpgzip','Page images — JPG (ZIP)'],['pngzip','Page images — PNG (ZIP)']];
  if (ext==='heic' || ext==='heif') return [['jpg','JPG'],['png','PNG'],['pdf','PDF']];
  if (type.indexOf('image/')===0 || ['jpg','jpeg','png','webp','gif','bmp'].indexOf(ext)>=0) return [['pdf','PDF'],['jpg','JPG'],['png','PNG'],['webp','WebP'],['ocr','Text via OCR (.txt)']];
  if (ext==='docx') return [['pdf','PDF'],['txt','Text (.txt)']];
  if (ext==='pptx') return [['pdf','PDF'],['txt','Text (.txt)']];
  if (['xlsx','xls','csv'].indexOf(ext)>=0) return [['pdf','PDF'],['xlsx','Excel (.xlsx)'],['csv','CSV (.csv)'],['txt','Text (.txt)']];
  if (['txt','md'].indexOf(ext)>=0) return [['pdf','PDF'],['docx','Word (.docx)']];
  if (ext==='zip') return [['extract','Extract all files from ZIP']];
  return [];
}
function populateUniFormats(){
  const sel = document.getElementById('uniFormat'); if (!sel || !state.files.length) return;
  const f = state.files[0];
  const targets = uniTargetsFor(f);
  sel.innerHTML = '';
  if (!targets.length){
    sel.innerHTML = '<option value="">Unsupported file type</option>';
    showErr('“'+f.name+'” — this file type is not supported yet. Supported: PDF, Word (.docx), Excel/CSV, PowerPoint (.pptx), images, HEIC, ZIP archives and plain text files.');
    return;
  }
  targets.forEach(pair=>{ const op = document.createElement('option'); op.value = pair[0]; op.textContent = pair[1]; sel.appendChild(op); });
  sel.onchange = ()=>preloadToolLibs('universal-converter');
  preloadToolLibs('universal-converter');
  showOk('“'+f.name+'” can become: '+targets.map(p=>p[1]).join(', ')+'. Pick a format and press “Convert file”.');
}
async function convertUniversal(f, target){
  const ext = fileExt(f); const base = f.name.replace(/\.[^.]+$/,'');
  if (ext === 'zip'){
    if (target === 'extract'){ const n = await extractZipContents(f); showOk('Extracted '+n+' file'+(n===1?'':'s')+' from “'+f.name+'” — download each one below.'); return; }
  }
  if (ext === 'pdf'){
    if (target === 'txt'){ const pages = await pdfPageRows(f); showTextOutput(pagesToPlainText(pages), base+'.txt'); showOk('Text extracted from your PDF.'); return; }
    if (target === 'docx'){ const pages = await pdfPageRows(f); if (!pagesToPlainText(pages)) throw new Error('No text layer found — this looks like a scanned PDF. Use the OCR PDF tool first.'); const r = await buildDocxBlob(pages); addResult(r.blob, base+'.'+r.ext); showOk('Converted to Word — text-focused layout, so check tables and images after opening.'); return; }
    if (target === 'xlsx'){ const pages = await pdfPageRows(f); const blob = await buildExcelBlob(pages, 'pages'); if (!blob) throw new Error('The spreadsheet library failed to load. Reload the page and try again.'); addResult(blob, base+'.xlsx'); showOk('Converted to Excel — one worksheet per page.'); return; }
    if (target === 'pptx'){ const blob = await buildPptxBlob(f, base+'.pptx'); if (blob){ addResult(blob, base+'.pptx'); showOk('Converted to PowerPoint — one slide per page.'); } else showOk('Your PowerPoint download has started.'); return; }
    if (target === 'jpgzip' || target === 'pngzip'){ const blob = await pdfToImagesZipBlob(f, target==='jpgzip' ? 'jpeg' : 'png'); addResult(blob, base+'-images.zip'); showOk('Pages converted to images, packed in a ZIP.'); return; }
  }
  if (ext === 'heic' || ext === 'heif'){
    setProgress(30, 'Decoding HEIC photo…');
    const jpgBlob = await heicToJpegBlob(f);
    if (target === 'jpg'){ addResult(jpgBlob, base+'.jpg'); showOk('Converted HEIC to JPG.'); return; }
    const jf = new File([jpgBlob], base+'.jpg', {type:'image/jpeg'});
    const loaded = await loadImageEl(jf); const img = loaded.img;
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0); URL.revokeObjectURL(loaded.url);
    if (target === 'png'){ addResult(await canvasToBlob(c, 'image/png'), base+'.png'); showOk('Converted HEIC to PNG.'); return; }
    if (target === 'pdf'){ const blob = await canvasToBlob(c, 'image/jpeg', 0.92); const doc = await PDFLibRef.PDFDocument.create(); const im = await doc.embedJpg(await blob.arrayBuffer()); const pg = doc.addPage([im.width, im.height]); pg.drawImage(im, {x:0, y:0, width:im.width, height:im.height}); addResult(new Blob([await doc.save()], {type:'application/pdf'}), base+'.pdf'); showOk('Converted HEIC photo to PDF.'); return; }
  }
  if ((f.type || '').indexOf('image/') === 0 || ['jpg','jpeg','png','webp','gif','bmp'].indexOf(ext) >= 0){
    if (target === 'ocr'){
      const langEl = document.getElementById('ocrLang'); const lang = langEl ? langEl.value : 'eng';
      const text = await ocrRecognize(f, lang);
      if (!text) throw new Error('No text was found in this image. Try a sharper, straight photo of printed text.');
      showTextOutput(text, base+'-ocr.txt'); showOk('OCR complete — proofread before official use.'); return;
    }
    const loaded = await loadImageEl(f); const img = loaded.img;
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    if (target === 'jpg'){ ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height); }
    ctx.drawImage(img, 0, 0); URL.revokeObjectURL(loaded.url);
    if (target === 'pdf'){ const blob = await canvasToBlob(c, 'image/jpeg', 0.92); const doc = await PDFLibRef.PDFDocument.create(); const im = await doc.embedJpg(await blob.arrayBuffer()); const pg = doc.addPage([im.width, im.height]); pg.drawImage(im, {x:0, y:0, width:im.width, height:im.height}); addResult(new Blob([await doc.save()], {type:'application/pdf'}), base+'.pdf'); showOk('Image converted to PDF.'); return; }
    const mime = target === 'jpg' ? 'image/jpeg' : target === 'png' ? 'image/png' : 'image/webp';
    addResult(await canvasToBlob(c, mime, 0.92), base+'.'+target);
    showOk('Image converted to '+target.toUpperCase()+'.'); return;
  }
  if (ext === 'docx'){
    setProgress(20, 'Reading Word document…');
    const text = (await docxFileToText(f)).trim();
    if (!text) throw new Error('No readable text was found in this Word document.');
    if (target === 'txt'){ showTextOutput(text, base+'.txt'); showOk('Extracted the document text.'); return; }
    if (target === 'pdf'){ addResult(textToPdfBlob(text, base, 11), base+'.pdf'); showOk('Converted to PDF — clean text layout; complex Word formatting is simplified.'); return; }
  }
  if (['xlsx','xls','csv'].indexOf(ext) >= 0){
    const sheets = await sheetFileToRows(f);
    if (target === 'pdf' || target === 'txt'){
      const text = sheets.map(s => (sheets.length > 1 ? '--- '+s.name+' ---\n' : '') + s.rows.map(r => r.join('  |  ')).join('\n')).join('\n\n');
      if (!text.trim()) throw new Error('No data was found in this spreadsheet.');
      if (target === 'txt'){ showTextOutput(text, base+'.txt'); showOk('Spreadsheet saved as text.'); }
      else { addResult(textToPdfBlob(text, base, 10), base+'.pdf'); showOk('Spreadsheet converted to PDF.'); }
      return;
    }
    if (target === 'csv'){ addResult(new Blob([rowsToCsv(sheets[0].rows)], {type:'text/csv'}), base+'.csv'); showOk('First sheet saved as CSV.'); return; }
    if (target === 'xlsx'){ needLib('XLSX', 'spreadsheet'); const wb = XLSX.utils.book_new(); sheets.forEach(s => XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(s.rows.length ? s.rows : [['']]), (s.name || 'Sheet').slice(0, 31))); const arr = XLSX.write(wb, {bookType:'xlsx', type:'array'}); addResult(new Blob([arr], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}), base+'.xlsx'); showOk('Converted to Excel (.xlsx).'); return; }
  }
  if (ext === 'pptx'){
    setProgress(20, 'Reading presentation…');
    const slides = await pptxSlideTexts(f);
    const text = slides.map((s,i)=>'--- Slide '+(i+1)+' ---\n'+(s || '(no text on this slide)')).join('\n\n');
    if (!slides.some(s=>s)) throw new Error('No readable text was found on any slide of this presentation.');
    if (target === 'txt'){ showTextOutput(text, base+'.txt'); showOk('Extracted the text of '+slides.length+' slide(s).'); return; }
    if (target === 'pdf'){ addResult(textToPdfBlob(text, base, 11), base+'.pdf'); showOk('Presentation converted to PDF — one section per slide, using the slides’ text. Slide images and layouts are not reproduced.'); return; }
  }
  if (['txt','md'].indexOf(ext) >= 0){
    const text = (await f.text()).trim();
    if (!text) throw new Error('This text file appears to be empty.');
    if (target === 'pdf'){ addResult(textToPdfBlob(text, base, 11), base+'.pdf'); showOk('Text converted to PDF.'); return; }
    if (target === 'docx'){ const pages = [ text.split('\n').map(line => [line]) ]; const r = await buildDocxBlob(pages); addResult(r.blob, base+'.'+r.ext); showOk('Text converted to a Word document.'); return; }
  }
  throw new Error('That conversion is not supported for this file type.');
}

async function runTool(t){
  switch(t.slug){

    case 'merge-pdf': {
      if (state.files.length < 2) throw new Error('Add at least two PDF files to merge.');
      const out = await PDFLibRef.PDFDocument.create();
      for (let i=0;i<state.files.length;i++){
        setProgress((i/state.files.length)*100, 'Merging file '+(i+1)+' of '+state.files.length+'…');
        const src = await fileToPdfDoc(state.files[i]);
        const pages = await out.copyPages(src, src.getPageIndices());
        pages.forEach(p=>out.addPage(p));
      }
      const bytes = await out.save();
      addResult(new Blob([bytes],{type:'application/pdf'}), 'merged.pdf', out.getPageCount()+' pages');
      showOk('Done — '+state.files.length+' PDFs merged into one file.'); break;
    }

    case 'split-pdf': {
      const f = needFile(); const src = await fileToPdfDoc(f); const total = src.getPageCount();
      const mode = $('#splitMode').value; const zip = newZip(); let made = 0;
      const makePdf = async (idxs, name)=>{
        const d = await PDFLibRef.PDFDocument.create();
        const ps = await d.copyPages(src, idxs); ps.forEach(p=>d.addPage(p));
        zip.file(name, await d.save()); made++;
      };
      if (mode==='ranges'){
        const idxs = parseRanges($('#splitRanges').value, total);
        if (!idxs.length) throw new Error('Enter a valid page range, e.g. 1-3, 5, 8-10.');
        const d = await PDFLibRef.PDFDocument.create();
        const ps = await d.copyPages(src, idxs); ps.forEach(p=>d.addPage(p));
        addResult(new Blob([await d.save()],{type:'application/pdf'}), outputName(f,'-pages-'+idxs.map(i=>i+1).join('-'),'pdf'));
        showOk('Extracted '+idxs.length+' page(s) into a new PDF.'); break;
      }
      if (mode==='each'){ for (let i=0;i<total;i++){ setProgress(i/total*100,'Splitting page '+(i+1)+' of '+total+'…'); await makePdf([i], 'page-'+(i+1)+'.pdf'); } }
      else { const n = Math.max(1, parseInt($('#splitEvery').value)||3); let part=1;
        for (let i=0;i<total;i+=n){ setProgress(i/total*100,'Creating part '+part+'…'); await makePdf(src.getPageIndices().slice(i,i+n), 'part-'+(part++)+'.pdf'); } }
      const blob = await zip.generateAsync({type:'blob'});
      addResult(blob, outputName(f,'-split','zip'), made+' PDFs inside');
      showOk('Done — '+made+' PDF files packed in one ZIP.'); break;
    }

    case 'compress-pdf': {
      const f = needFile(); const level = $('#compQuality').value;
      const cfg = { light:{scale:2, q:0.82}, balanced:{scale:1.5, q:0.62}, strong:{scale:1, q:0.42} }[level];
      const pdf = await pdfJsDoc(f); const out = await PDFLibRef.PDFDocument.create();
      for (let p=1;p<=pdf.numPages;p++){
        setProgress((p-1)/pdf.numPages*100, 'Compressing page '+p+' of '+pdf.numPages+'…');
        const page = await pdf.getPage(p); const vp = page.getViewport({scale: cfg.scale});
        const c = document.createElement('canvas'); c.width=vp.width; c.height=vp.height;
        const ctx = c.getContext('2d'); ctx.fillStyle='#ffffff'; ctx.fillRect(0,0,c.width,c.height);
        await page.render({canvasContext: ctx, viewport: vp}).promise;
        const blob = await canvasToBlob(c, 'image/jpeg', cfg.q);
        const img = await out.embedJpg(await blob.arrayBuffer());
        const pg = out.addPage([img.width, img.height]); pg.drawImage(img, {x:0, y:0, width:img.width, height:img.height});
        c.width=0;
      }
      const bytes = await out.save();
      const blob = new Blob([bytes],{type:'application/pdf'});
      addResult(blob, outputName(f,'-compressed','pdf'));
      const saved = Math.max(0, Math.round((1 - blob.size/f.size)*100));
      showOk('Done. '+fmtBytes(f.size)+' → '+fmtBytes(blob.size)+' ('+saved+'% smaller). Note: pages are now images, so text is not selectable in the compressed file.');
      break;
    }

    case 'rotate-pdf': {
      const f = needFile(); const doc = await fileToPdfDoc(f); const deg = parseInt($('#rotDeg').value);
      const rangeStr = $('#rotPages').value.trim();
      const idxs = rangeStr ? parseRanges(rangeStr, doc.getPageCount()) : doc.getPageIndices();
      if (!idxs.length) throw new Error('That page range did not match any pages.');
      idxs.forEach(i=>{ const pg = doc.getPage(i); pg.setRotation(PDFLibRef.degrees((pg.getRotation().angle + deg) % 360)); });
      addResult(new Blob([await doc.save()],{type:'application/pdf'}), outputName(f,'-rotated','pdf'));
      showOk('Rotated '+idxs.length+' page(s) by '+deg+'°.'); break;
    }

    case 'delete-pages': {
      const f = needFile();
      if (!state.marked.size) throw new Error('Tap at least one page thumbnail above to mark it for deletion.');
      const doc = await fileToPdfDoc(f);
      if (state.marked.size >= doc.getPageCount()) throw new Error('You cannot delete every page of the PDF.');
      [...state.marked].sort((a,b)=>b-a).forEach(i=>doc.removePage(i));
      addResult(new Blob([await doc.save()],{type:'application/pdf'}), outputName(f,'-pages-removed','pdf'));
      showOk('Removed '+state.marked.size+' page(s). '+doc.getPageCount()+' pages remain.'); break;
    }

    case 'organize-pdf': {
      const f = needFile(); const src = await fileToPdfDoc(f);
      if (!state.order.length) throw new Error('Page previews are still loading — try again in a moment.');
      const out = await PDFLibRef.PDFDocument.create();
      const ps = await out.copyPages(src, state.order); ps.forEach(p=>out.addPage(p));
      addResult(new Blob([await out.save()],{type:'application/pdf'}), outputName(f,'-reordered','pdf'));
      showOk('Saved the PDF in the new page order.'); break;
    }

    case 'page-numbers': {
      const f = needFile(); const doc = await fileToPdfDoc(f);
      const font = await doc.embedFont(PDFLibRef.StandardFonts.Helvetica);
      const pos = $('#pnPos').value, fmt = $('#pnFmt').value, start = parseInt($('#pnStart').value)||1;
      const total = doc.getPageCount();
      doc.getPages().forEach((pg, i)=>{
        const n = start + i;
        const label = fmt==='plain' ? ''+n : fmt==='of' ? n+' of '+(start+total-1) : 'Page '+n+' of '+(start+total-1);
        const {width, height} = pg.getSize(); const size = 10;
        const tw = font.widthOfTextAtSize(label, size);
        let x = (width-tw)/2, y = 22;
        if (pos==='bl'){ x=28; } if (pos==='br'){ x=width-tw-28; }
        if (pos==='tc'){ x=(width-tw)/2; y=height-26; } if (pos==='tr'){ x=width-tw-28; y=height-26; }
        pg.drawText(label, {x, y, size, font, color: PDFLibRef.rgb(0.25,0.25,0.25)});
      });
      addResult(new Blob([await doc.save()],{type:'application/pdf'}), outputName(f,'-numbered','pdf'));
      showOk('Page numbers added to '+total+' pages.'); break;
    }

    case 'watermark-pdf': {
      const f = needFile(); const doc = await fileToPdfDoc(f);
      const text = ($('#wmText').value||'CONFIDENTIAL').trim() || 'CONFIDENTIAL';
      const size = Math.min(120, Math.max(10, parseInt($('#wmSize').value)||42));
      const opacity = (parseInt($('#wmOpacity').value)||22)/100;
      const font = await doc.embedFont(PDFLibRef.StandardFonts.HelveticaBold);
      doc.getPages().forEach(pg=>{
        const {width, height} = pg.getSize();
        const tw = font.widthOfTextAtSize(text, size);
        pg.drawText(text, {x:(width-tw)/2, y:height/2, size, font, color: PDFLibRef.rgb(0.55,0.55,0.55), opacity, rotate: PDFLibRef.degrees(35)});
      });
      addResult(new Blob([await doc.save()],{type:'application/pdf'}), outputName(f,'-watermarked','pdf'));
      showOk('Watermark “'+text+'” stamped on every page.'); break;
    }

    case 'jpg-to-pdf': {
      if (!state.files.length) throw new Error('Add at least one image first.');
      const mode = $('#j2pSize').value; const margin = parseInt($('#j2pMargin').value)||0;
      const doc = await PDFLibRef.PDFDocument.create();
      for (let i=0;i<state.files.length;i++){
        setProgress(i/state.files.length*100, 'Adding image '+(i+1)+' of '+state.files.length+'…');
        const f = state.files[i]; const buf = await f.arrayBuffer();
        let img;
        try { img = /png/i.test(f.type) ? await doc.embedPng(buf) : await doc.embedJpg(buf); }
        catch(e){ const {img: el, url} = await loadImageEl(f); const c=document.createElement('canvas'); c.width=el.naturalWidth; c.height=el.naturalHeight; c.getContext('2d').drawImage(el,0,0); const b=await canvasToBlob(c,'image/jpeg',0.9); URL.revokeObjectURL(url); img = await doc.embedJpg(await b.arrayBuffer()); }
        if (mode==='fit'){ const pg = doc.addPage([img.width, img.height]); pg.drawImage(img, {x:0,y:0,width:img.width,height:img.height}); }
        else { const A4 = [595.28, 841.89]; const pg = doc.addPage(A4);
          const availW = A4[0]-margin*2, availH = A4[1]-margin*2;
          const s = Math.min(availW/img.width, availH/img.height);
          const w = img.width*s, h = img.height*s;
          pg.drawImage(img, {x:(A4[0]-w)/2, y:(A4[1]-h)/2, width:w, height:h}); }
      }
      addResult(new Blob([await doc.save()],{type:'application/pdf'}), 'images-to-pdf.pdf', state.files.length+' images');
      showOk('Created a PDF from '+state.files.length+' image(s).'); break;
    }

    case 'pdf-to-jpg': {
      const f = needFile(); const scale = parseFloat($('#p2jDpi').value); const fmt = $('#p2jFmt').value;
      const pdf = await pdfJsDoc(f); const zip = newZip();
      for (let p=1;p<=pdf.numPages;p++){
        setProgress((p-1)/pdf.numPages*100, 'Converting page '+p+' of '+pdf.numPages+'…');
        const page = await pdf.getPage(p); const vp = page.getViewport({scale});
        const c = document.createElement('canvas'); c.width=vp.width; c.height=vp.height;
        const ctx = c.getContext('2d'); ctx.fillStyle='#ffffff'; ctx.fillRect(0,0,c.width,c.height);
        await page.render({canvasContext: ctx, viewport: vp}).promise;
        const blob = await canvasToBlob(c, 'image/'+fmt, 0.92);
        zip.file('page-'+String(p).padStart(2,'0')+'.'+(fmt==='jpeg'?'jpg':'png'), blob); c.width=0;
      }
      addResult(await zip.generateAsync({type:'blob'}), outputName(f,'-images','zip'), pdf.numPages+' images inside');
      showOk('Converted '+pdf.numPages+' pages to images (ZIP).'); break;
    }

    case 'pdf-to-text': {
      const f = needFile(); const pdf = await pdfJsDoc(f); let all = '';
      for (let p=1;p<=pdf.numPages;p++){
        setProgress((p-1)/pdf.numPages*100, 'Reading page '+p+' of '+pdf.numPages+'…');
        const page = await pdf.getPage(p); const tc = await page.getTextContent();
        all += '\n\n----- Page '+p+' -----\n' + tc.items.map(it=>it.str).join(' ');
      }
      const hasText = all.replace(/-----\s*Page\s*\d+\s*-----/g,'').trim().length >= 10;
      showTextOutput(all.trim(), outputName(f,'','txt'));
      if (hasText) showOk('Extracted text from '+pdf.numPages+' pages.');
      else showErr('This PDF has little or no selectable text — it is probably a scan (pictures of pages). Use the “OCR PDF to Text” tool instead — it reads the pages and pulls the text out for you.');
      break;
    }

    case 'ocr-image': {
      const f = needFile(); const lang = $('#ocrLang').value;
      const text = await ocrRecognize(f, lang);
      if (!text) throw new Error('No text was found in this image. Try a sharper, straight, higher-resolution photo of printed text.');
      showTextOutput(text, outputName(f,'-ocr','txt'));
      showOk('OCR complete — copy the text or download it as a .txt file. Always proofread OCR output before official use.'); break;
    }

    case 'ocr-pdf': {
      const f = needFile(); needLib('Tesseract', 'OCR'); const lang = $('#ocrLang').value;
      const pdf = await pdfJsDoc(f);
      setProgress(1, 'Loading OCR engine & language pack…');
      const worker = await createOcrWorker(lang);
      let all = '';
      try {
        for (let p=1;p<=pdf.numPages;p++){
          setProgress((p-1)/pdf.numPages*100, 'OCR — page '+p+' of '+pdf.numPages+'…');
          const page = await pdf.getPage(p); const vp = page.getViewport({scale: 2});
          const c = document.createElement('canvas'); c.width=vp.width; c.height=vp.height;
          const ctx = c.getContext('2d'); ctx.fillStyle='#ffffff'; ctx.fillRect(0,0,c.width,c.height);
          await page.render({canvasContext: ctx, viewport: vp}).promise;
          const blob = await canvasToBlob(c, 'image/png');
          const { data } = await withTimeout(worker.recognize(blob), 180000, 'OCR stalled on page '+p+' of '+pdf.numPages+'. The scan may be very large, or the device is low on memory — try a smaller or sharper scan.');
          all += '\n\n----- Page '+p+' -----\n' + (data.text||'');
          c.width=0;
        }
      } finally {
        try { await worker.terminate(); } catch(e){}
      }
      const text = all.trim();
      if (!text.replace(/[-\s\dPage]/g,'')) throw new Error('OCR found no readable text. Check the scan quality and language selection.');
      showTextOutput(text, outputName(f,'-ocr','txt'));
      showOk('OCR finished for '+pdf.numPages+' pages. Proofread before official use — accuracy depends on scan quality.'); break;
    }

    case 'compress-image': {
      const f = needFile(); const {img, url} = await loadImageEl(f);
      const q = (parseInt($('#ciQuality').value)||70)/100;
      const maxW = parseInt($('#ciMaxW').value)||0;
      let w = img.naturalWidth, h = img.naturalHeight;
      if (maxW && w>maxW){ h = Math.round(h*maxW/w); w = maxW; }
      const c = document.createElement('canvas'); c.width=w; c.height=h;
      const ctx = c.getContext('2d'); ctx.fillStyle='#ffffff'; ctx.fillRect(0,0,w,h); ctx.drawImage(img,0,0,w,h);
      URL.revokeObjectURL(url);
      const type = f.type==='image/png' ? 'image/png' : 'image/jpeg';
      const blob = await canvasToBlob(c, type, q);
      addResult(blob, outputName(f,'-compressed', type==='image/png'?'png':'jpg'));
      showCompare(f.size, blob.size); break;
    }

    case 'resize-image': {
      const f = needFile(); const {img, url} = await loadImageEl(f);
      const preset = $('#riPreset').value; let w, h;
      if (preset==='cnic'){ w=350; h=467; } else if (preset==='passport'){ w=413; h=531; }
      else if (preset==='2x2'){ w=600; h=600; }
      else if (preset==='half'){ w=Math.round(img.naturalWidth/2); h=Math.round(img.naturalHeight/2); }
      else if (preset==='quarter'){ w=Math.round(img.naturalWidth/4); h=Math.round(img.naturalHeight/4); }
      else { w=Math.max(1,parseInt($('#riW').value)||img.naturalWidth); h=Math.max(1,parseInt($('#riH').value)||img.naturalHeight); }
      const c = document.createElement('canvas'); c.width=w; c.height=h;
      c.getContext('2d').drawImage(img,0,0,w,h); URL.revokeObjectURL(url);
      const blob = await canvasToBlob(c, 'image/jpeg', 0.92);
      addResult(blob, outputName(f,'-'+w+'x'+h,'jpg'), w+'×'+h+' px');
      showOk('Resized to '+w+' × '+h+' pixels.'); break;
    }

    case 'convert-image': {
      const f = needFile(); const {img, url} = await loadImageEl(f);
      const fmt = $('#cvFmt').value; const q = (parseInt($('#cvQuality').value)||88)/100;
      const c = document.createElement('canvas'); c.width=img.naturalWidth; c.height=img.naturalHeight;
      const ctx = c.getContext('2d');
      if (fmt==='jpeg'){ ctx.fillStyle='#ffffff'; ctx.fillRect(0,0,c.width,c.height); }
      ctx.drawImage(img,0,0); URL.revokeObjectURL(url);
      const blob = await canvasToBlob(c, 'image/'+fmt, q);
      addResult(blob, outputName(f,'-converted', fmt==='jpeg'?'jpg':fmt));
      showCompare(f.size, blob.size); break;
    }

    case 'heic-to-jpg': {
      const f = needFile();
      setProgress(30, 'Decoding HEIC photo…');
      const blob = await heicToJpegBlob(f);
      addResult(blob, outputName(f,'','jpg'));
      showOk('Converted to JPG — this format opens on Windows, Android and every portal.'); break;
    }

    case 'photo-size': {
      const f = needFile(); const targetKB = Math.max(5, parseInt($('#psTarget').value)||50);
      const target = targetKB*1024;
      const {img, url} = await loadImageEl(f);
      let w = img.naturalWidth, h = img.naturalHeight, blob = null, tries = 0;
      setProgress(20, 'Shrinking photo to fit '+targetKB+' KB…');
      while (tries < 14){
        tries++;
        const c = document.createElement('canvas'); c.width=w; c.height=h;
        const ctx = c.getContext('2d'); ctx.fillStyle='#ffffff'; ctx.fillRect(0,0,w,h); ctx.drawImage(img,0,0,w,h);
        let q = 0.92;
        blob = await canvasToBlob(c, 'image/jpeg', q);
        while (blob.size > target && q > 0.3){ q -= 0.12; blob = await canvasToBlob(c, 'image/jpeg', Math.max(0.3,q)); }
        if (blob.size <= target) break;
        w = Math.round(w*0.8); h = Math.round(h*0.8);
        if (w < 60) break;
      }
      URL.revokeObjectURL(url);
      addResult(blob, outputName(f,'-'+targetKB+'kb','jpg'), w+'×'+h+' px');
      if (blob.size <= target) showOk('Done — your photo is now '+fmtBytes(blob.size)+', under the '+targetKB+' KB limit.');
      else showOk('Closest result: '+fmtBytes(blob.size)+' at '+w+'×'+h+' px. The image could not be squeezed under '+targetKB+' KB without becoming unusably small.');
      break;
    }

    case 'text-to-pdf': {
      const ta = document.getElementById('textInput');
      const text = (ta.value||'').trim();
      if (!text) throw new Error('Type or paste some text first.');
      needLib('jspdf', 'PDF writer');
      const { jsPDF } = window.jspdf;
      const size = parseInt($('#t2pSize').value)||11;
      const doc = new jsPDF({unit:'pt', format:'a4'});
      const title = ($('#t2pTitle').value||'').trim();
      const pageW = doc.internal.pageSize.getWidth(), pageH = doc.internal.pageSize.getHeight();
      let y = 56;
      if (title){ doc.setFont('helvetica','bold'); doc.setFontSize(17); doc.text(title, 48, y); y += 30; }
      doc.setFont('helvetica','normal'); doc.setFontSize(size);
      const lines = doc.splitTextToSize(text, pageW-96);
      const lineH = size*1.5;
      lines.forEach(line=>{ if (y > pageH-56){ doc.addPage(); y = 56; } doc.text(line, 48, y); y += lineH; });
      addResult(doc.output('blob'), (title ? safeName(title).replace(/_/g,'-') : 'document')+'.pdf');
      showOk('Your text is now a clean, multi-page PDF.'); break;
    }

    case 'edit-metadata': {
      const f = needFile(); const doc = await fileToPdfDoc(f);
      doc.setTitle($('#mdTitle').value||''); doc.setAuthor($('#mdAuthor').value||'');
      doc.setSubject($('#mdSubject').value||'');
      const kw = ($('#mdKeywords').value||'').split(',').map(s=>s.trim()).filter(Boolean);
      doc.setKeywords(kw); doc.setProducer('PDFCraftFree'); doc.setCreator('PDFCraftFree');
      addResult(new Blob([await doc.save()],{type:'application/pdf'}), outputName(f,'-metadata','pdf'));
      showOk('Metadata updated and saved into a new copy of your PDF.'); break;
    }

    case 'pdf-to-word': {
      const f = needFile(); const pages = await pdfPageRows(f);
      if (!pagesToPlainText(pages)) throw new Error('This PDF has no selectable text — it is probably a scan. Use the “OCR PDF to Text” tool first, then convert the result.');
      const r = await buildDocxBlob(pages);
      addResult(r.blob, outputName(f, '', r.ext));
      showOk('Converted to an editable Word document. The layout is text-focused: paragraphs and page breaks are preserved; complex tables and images may differ from the original.');
      break;
    }

    case 'pdf-to-excel': {
      const f = needFile(); const pages = await pdfPageRows(f);
      if (!pagesToPlainText(pages)) throw new Error('This PDF has no selectable text — it is probably a scan. Use the “OCR PDF to Text” tool first.');
      const mode = $('#p2eMode').value;
      const blob = await buildExcelBlob(pages, mode);
      if (blob){ addResult(blob, outputName(f, '', 'xlsx')); showOk('Converted to Excel — ' + (mode === 'single' ? 'all pages combined in one worksheet.' : 'one worksheet per PDF page.')); }
      else { const rows = []; pages.forEach(lines => lines.forEach(c => rows.push(c))); addResult(new Blob([rowsToCsv(rows)], {type:'text/csv'}), outputName(f, '', 'csv')); showOk('The Excel library could not be loaded, so your data was saved as CSV instead — Excel opens CSV files directly.'); }
      break;
    }

    case 'pdf-to-pptx': {
      const f = needFile();
      const blob = await buildPptxBlob(f, outputName(f, '', 'pptx'));
      if (blob){ addResult(blob, outputName(f, '', 'pptx')); showOk('Converted to PowerPoint — each PDF page is a full-slide image, so the deck looks exactly like the document.'); }
      else showOk('Your PowerPoint file download has started.');
      break;
    }

    case 'word-to-pdf': {
      const f = needFile();
      setProgress(20, 'Reading Word document…');
      const text = (await docxFileToText(f)).trim();
      if (!text) throw new Error('No readable text was found in this .docx file.');
      const size = parseInt($('#w2pSize').value) || 11;
      addResult(textToPdfBlob(text, f.name.replace(/\.[^.]+$/, ''), size), outputName(f, '', 'pdf'));
      showOk('Converted to PDF. The result is clean flowing text — complex Word formatting (columns, text boxes, embedded images) is simplified.');
      break;
    }

    case 'excel-to-pdf': {
      const f = needFile(); const sheets = await sheetFileToRows(f);
      const text = sheets.map(s => (sheets.length > 1 ? '--- Sheet: '+s.name+' ---\n' : '') + s.rows.map(r => r.join('   |   ')).join('\n')).join('\n\n');
      if (!text.trim()) throw new Error('No data was found in this spreadsheet.');
      addResult(textToPdfBlob(text, f.name.replace(/\.[^.]+$/, ''), 10), outputName(f, '', 'pdf'));
      showOk('Converted ' + sheets.length + ' sheet(s) to a readable PDF.');
      break;
    }

    case 'universal-converter': {
      const f = needFile(); const sel = document.getElementById('uniFormat');
      const target = sel ? sel.value : '';
      if (!target) throw new Error('Choose an output format first — the list of formats appears after you add a file.');
      await convertUniversal(f, target);
      break;
    }

    case 'extract-zip': {
      const f = needFile();
      const n = await extractZipContents(f);
      showOk('Done — '+n+' file'+(n===1?'':'s')+' extracted from “'+f.name+'”. Download each one below.'); break;
    }

    default: throw new Error('This tool is not available yet.');
  }
}

function showTextOutput(text, dlName){
  const extra = $('#results');
  const ta = document.createElement('textarea'); ta.className='output'; ta.value = text; ta.setAttribute('aria-label','Extracted text');
  extra.appendChild(ta);
  const row = document.createElement('div'); row.className='actions'; row.style.marginTop='10px';
  const copy = document.createElement('button'); copy.className='btn btn-ghost'; copy.textContent='Copy text';
  copy.addEventListener('click', async ()=>{ try{ await navigator.clipboard.writeText(ta.value); copy.textContent='Copied'; setTimeout(()=>copy.textContent='Copy text',1800);}catch(e){ ta.select(); document.execCommand('copy'); } });
  const dl = document.createElement('button'); dl.className='btn btn-brand'; dl.textContent='Download .txt';
  dl.addEventListener('click', ()=>downloadBlob(new Blob([ta.value],{type:'text/plain'}), dlName));
  row.appendChild(copy); row.appendChild(dl); extra.appendChild(row);
}
function showCompare(before, after){
  const pct = Math.max(0, Math.round((1-after/before)*100));
  showOk('Done. Before: '+fmtBytes(before)+' → After: '+fmtBytes(after)+' ('+pct+'% smaller).');
}

/* ================= motion prefs ================= */
if (window.matchMedia('(prefers-reduced-motion: reduce)').matches){
  const svg = document.getElementById('flowSvg');
  if (svg && svg.pauseAnimations) svg.pauseAnimations();
}

route();
/* Idle-prefetch the two most-used engines (pdf-lib + pdf.js) on the homepage
   only, after first paint — initial load ships no library bytes, but the first
   PDF tool then opens instantly. Skipped on Save-Data / 2G connections. */
(function idlePrefetch(){
  const h = location.hash;
  if (h && h !== '#/' && h !== '#') return;
  const c = navigator.connection;
  if (c && (c.saveData || /(^|-)2g$/.test(c.effectiveType || ''))) return;
  const go = ()=>{
    const hh = location.hash;
    if (hh && hh !== '#/' && hh !== '#') return;
    if (document.visibilityState === 'hidden') return;
    ensureLibs(['PDFLib', 'pdfjsLib']).catch(()=>{});
  };
  if ('requestIdleCallback' in window) requestIdleCallback(go, {timeout: 4000});
  else setTimeout(go, 2500);
})();
