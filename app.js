const sb=supabase.createClient(CFG.SUPABASE_URL,CFG.SUPABASE_KEY);
const $=s=>document.querySelector(s),app=$('#app'),tm=$('#timer');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const toEmail=v=>v.includes('@')?v.trim():v.trim()+'@mhs.pemakamigas.ac.id';
const fmtD=d=>d?new Date(d).toLocaleString('id-ID'):'-';
let me=null,S=null,T1,T2,gb=false;

(async()=>{const{data:{session}}=await sb.auth.getSession();session?boot():loginView();})();

async function boot(){
  const{data:{user}}=await sb.auth.getUser();
  const{data}=await sb.from('profiles').select('*').eq('id',user.id).single();
  me=data;if(!me){await sb.auth.signOut();return loginView();}
  $('#bar').innerHTML=`<span>${esc(me.nama||me.nim)} (${me.role})</span><button onclick="logout()">Keluar</button>`;
  me.role==='admin'?adminView():homeView();
}
async function logout(){if(S&&!S.done&&!confirm('Ujian sedang berjalan. Tetap keluar?'))return;await sb.auth.signOut();location.reload();}

function loginView(reg=false){
  app.innerHTML=`<div class="card narrow"><h2>${reg?'Daftar Akun':'Masuk Ujian'}</h2>
  ${reg?'<input id=nama placeholder="Nama lengkap">':''}
  <input id=uid placeholder="NIM / email"><input id=pw type=password placeholder="Password (min. 6 karakter)">
  <button id=go>${reg?'Daftar':'Masuk'}</button>
  <p><a href=# id=sw>${reg?'Sudah punya akun? Masuk':'Belum punya akun? Daftar'}</a></p></div>`;
  $('#sw').onclick=e=>{e.preventDefault();loginView(!reg)};
  $('#go').onclick=async()=>{
    const email=toEmail($('#uid').value),password=$('#pw').value;let r;
    if(reg)r=await sb.auth.signUp({email,password,options:{data:{nama:$('#nama').value,nim:$('#uid').value.trim()}}});
    else r=await sb.auth.signInWithPassword({email,password});
    if(r.error)return alert(r.error.message);
    if(!r.data.session)return alert('Pendaftaran berhasil. Silakan masuk.');
    boot();
  };
}

/* ================= PESERTA ================= */
async function homeView(){
  const{data,error}=await sb.rpc('my_exams');if(error)return alert(error.message);
  app.innerHTML='<h2>Ujian Saya</h2>'+(data.length?data.map(e=>`<div class="card"><b>${esc(e.title)}</b><br>
  Durasi ${e.duration_min} menit · Jadwal: ${fmtD(e.start_at)} – ${fmtD(e.end_at)}<br>
  Status: ${e.status||'belum dimulai'}${e.score!=null?` · Nilai: ${e.score}`:''}<br>
  ${(!e.status||e.status==='berjalan')?`<button onclick="startExam('${e.id}')">${e.status?'Lanjutkan':'Mulai'} Ujian</button>`:''}</div>`).join(''):'<p>Belum ada ujian yang ditugaskan.</p>');
}

async function startExam(id){
  if(!confirm('Timer akan berjalan dan tidak bisa dihentikan. Ujian akan dibuka dalam mode layar penuh. Mulai sekarang?'))return;
  const{data:a,error}=await sb.rpc('start_attempt',{p_exam:id});if(error)return alert(error.message);
  if(a.status!=='berjalan'){alert('Ujian ini sudah selesai.');return homeView();}
  const{data:d,error:e2}=await sb.rpc('get_attempt_questions',{p_attempt:a.attempt_id});if(e2)return alert(e2.message);
  const remain=new Date(a.deadline)-new Date(a.now); // waktu server, bukan jam perangkat
  S={id:a.attempt_id,qs:d.questions||[],ans:d.answers||{},i:0,end:performance.now()+remain,pend:{},done:false,lastLog:0};
  try{await document.documentElement.requestFullscreen()}catch{}
  bindGuards();T1=setInterval(tickFn,500);T2=setInterval(flush,5000);renderQ();tickFn();
}

function rng(seed){let h=2166136261;for(const c of seed){h^=c.charCodeAt(0);h=Math.imul(h,16777619)}
  return()=>{h+=0x6D2B79F5;let t=Math.imul(h^h>>>15,1|h);t^=t+Math.imul(t^t>>>7,61|t);return((t^t>>>14)>>>0)/4294967296}}
function shuffled(a,seed){const r=rng(seed),b=[...a];for(let i=b.length-1;i>0;i--){const j=Math.floor(r()*(i+1));[b[i],b[j]]=[b[j],b[i]]}return b}

function renderQ(){
  const q=S.qs[S.i],a=S.ans[q.id]??'';
  const opts=q.type==='pg'?shuffled(q.options||[],S.id+q.id):q.type==='bs'?['Benar','Salah']:[];
  app.innerHTML=`<div class="exam"><div class="nav">${S.qs.map((x,k)=>`<button class="${k===S.i?'cur':''} ${S.ans[x.id]?'ans':''}" onclick="go(${k})">${k+1}</button>`).join('')}</div>
  <div class="card"><div class="muted">Soal ${S.i+1} dari ${S.qs.length} · ${q.points} poin</div><p class="qt">${esc(q.text)}</p>
  ${opts.map(o=>`<label class="opt"><input type=radio name=o ${o===a?'checked':''} value="${esc(o)}">${esc(o)}</label>`).join('')}
  ${q.type==='esai'?`<textarea id=es rows=8 placeholder="Tulis jawaban...">${esc(a)}</textarea>`:''}
  <div class="row"><button ${S.i?'':'disabled'} onclick="go(${S.i-1})">Sebelumnya</button>
  <button ${S.i<S.qs.length-1?'':'disabled'} onclick="go(${S.i+1})">Berikutnya</button>
  <button class="danger" onclick="finish()">Selesai &amp; Kumpulkan</button></div></div></div>`;
  app.querySelectorAll('input[name=o]').forEach(r=>r.onchange=()=>setAns(q.id,r.value));
  const es=$('#es');if(es)es.oninput=()=>setAns(q.id,es.value);
}
function setAns(qid,v){
  if(S.done)return;S.ans[qid]=v;S.pend[qid]=v;
  const k=S.qs.findIndex(x=>x.id===qid),b=document.querySelectorAll('.nav button')[k];
  if(b)b.classList.toggle('ans',!!v.trim());
  clearTimeout(S.t);S.t=setTimeout(flush,600); // autosave
}
async function flush(){
  if(!S)return;const p=S.pend;S.pend={};
  for(const[k,v]of Object.entries(p)){
    const{error}=await sb.rpc('save_answer',{p_attempt:S.id,p_question:k,p_answer:v});
    if(error&&S&&!(k in S.pend))S.pend[k]=v; // coba lagi 5 detik kemudian
  }
}
function go(i){flush();S.i=i;renderQ();}

function tickFn(){
  if(!S||S.done)return;
  const ms=Math.max(0,S.end-performance.now()),s=Math.ceil(ms/1000);
  tm.hidden=false;tm.textContent='⏱ '+String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');
  tm.classList.toggle('low',s<=300);
  if(ms<=0)finish(true);
}
async function finish(auto){
  if(!S||S.done)return;
  if(!auto&&!confirm('Kumpulkan jawaban sekarang? Anda tidak dapat mengubahnya lagi.'))return;
  S.done=true;clearInterval(T1);clearInterval(T2);clearTimeout(S.t);
  await flush();
  const{error}=await sb.rpc('submit_attempt',{p_attempt:S.id});
  tm.hidden=true;$('#warn').hidden=true;
  if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});
  S=null;
  app.innerHTML=`<div class="card narrow"><h2>${auto?'Waktu habis':'Ujian selesai'}</h2>
  <p>${error?'Jawaban tersimpan; penilaian akan diproses otomatis oleh server.':'Jawaban Anda telah tersimpan dan dinilai otomatis (esai dinilai dosen).'}</p>
  <button onclick="homeView()">Kembali</button></div>`;
}

function viol(ev){
  if(!S||S.done)return;const n=Date.now();if(n-S.lastLog<1500)return;S.lastLog=n;
  sb.rpc('log_event',{p_attempt:S.id,p_event:ev});
  const b=$('#warn');b.textContent=`Peringatan: ${ev}. Aktivitas dicatat. (klik untuk layar penuh)`;b.hidden=false;
  b.onclick=()=>document.documentElement.requestFullscreen?.().catch(()=>{});setTimeout(()=>b.hidden=true,6000);
}
function bindGuards(){
  if(gb)return;gb=true;
  document.addEventListener('visibilitychange',()=>document.hidden&&viol('pindah tab'));
  window.addEventListener('blur',()=>viol('jendela kehilangan fokus'));
  document.addEventListener('fullscreenchange',()=>{if(S&&!S.done&&!document.fullscreenElement)viol('keluar fullscreen')});
  ['copy','paste','cut','contextmenu'].forEach(e=>document.addEventListener(e,ev=>{
    if(S&&!S.done){ev.preventDefault();viol(e==='contextmenu'?'klik kanan':e)}}));
  window.addEventListener('beforeunload',ev=>{if(S&&!S.done){ev.preventDefault();ev.returnValue=''}});
}

/* ================= ADMIN ================= */
function adminView(t='soal'){
  app.innerHTML=`<div class="tabs">${['soal','ujian','hasil'].map(x=>`<button class="${x===t?'cur':''}" onclick="adminView('${x}')">${x.toUpperCase()}</button>`).join('')}</div><div id=pane></div>`;
  ({soal:tabSoal,ujian:tabUjian,hasil:tabHasil})[t]();
}
async function tabSoal(){
  const{data}=await sb.from('questions').select('*').order('created_at',{ascending:false});
  $('#pane').innerHTML=`<div class="card"><h3>Tambah Soal</h3>
  <select id=qt><option value=pg>Pilihan ganda</option><option value=bs>Benar-Salah</option><option value=esai>Esai</option></select>
  <textarea id=qx rows=3 placeholder="Teks soal"></textarea>
  <textarea id=qo rows=4 placeholder="Pilihan ganda: satu opsi per baris"></textarea>
  <input id=qa placeholder="Kunci: nomor opsi (PG) / Benar / Salah (BS); kosongkan untuk esai">
  <input id=qp type=number value=1 min=0 step=0.5 placeholder="Poin"><button id=qadd>Simpan</button></div>
  <div class="card"><h3>Bank Soal (${data.length})</h3>${data.map(q=>`<div class="item"><span>[${q.type}] ${esc(q.text.slice(0,120))} <i>(${q.points})</i></span><button onclick="delQ('${q.id}')">Hapus</button></div>`).join('')}</div>`;
  $('#qadd').onclick=async()=>{
    const type=$('#qt').value,opts=$('#qo').value.split('\n').map(s=>s.trim()).filter(Boolean);let ans=$('#qa').value.trim();
    if(!$('#qx').value.trim())return alert('Teks soal kosong');
    if(type==='pg'){const k=parseInt(ans);if(opts.length<2||!(k>=1&&k<=opts.length))return alert('Isi min. 2 opsi dan nomor kunci yang valid');ans=opts[k-1];}
    if(type==='bs'){ans=/^benar$/i.test(ans)?'Benar':/^salah$/i.test(ans)?'Salah':'';if(!ans)return alert('Kunci harus Benar atau Salah');}
    if(type==='esai')ans=null;
    const{error}=await sb.from('questions').insert({type,text:$('#qx').value,options:type==='pg'?opts:null,answer:ans,points:+$('#qp').value||1});
    if(error)return alert(error.message);tabSoal();
  };
}
async function delQ(id){if(!confirm('Hapus soal ini?'))return;const{error}=await sb.from('questions').delete().eq('id',id);if(error)alert(error.message);tabSoal();}

async function tabUjian(){
  const[{data:qs},{data:ps},{data:ex}]=await Promise.all([
    sb.from('questions').select('id,type,text'),
    sb.from('profiles').select('id,nama,nim').eq('role','peserta').order('nim'),
    sb.from('exams').select('*').order('created_at',{ascending:false})]);
  $('#pane').innerHTML=`<div class="card"><h3>Buat Ujian</h3>
  <input id=et placeholder="Judul ujian"><label>Durasi (menit)</label><input id=ed type=number value=30>
  <label>Mulai (opsional)</label><input id=es type=datetime-local><label>Tutup (opsional)</label><input id=ee type=datetime-local>
  <label>Jumlah soal diacak dari yang dipilih (0 = semua)</label><input id=en type=number value=0>
  <label><input type=checkbox id=er>Tampilkan nilai ke peserta setelah selesai</label>
  <h4>Soal</h4>${qs.map(q=>`<label class="opt"><input type=checkbox name=eq value="${q.id}">[${q.type}] ${esc(q.text.slice(0,100))}</label>`).join('')}
  <h4>Peserta <button onclick="document.querySelectorAll('input[name=ep]').forEach(x=>x.checked=true)">Pilih semua</button></h4>
  ${ps.map(p=>`<label class="opt"><input type=checkbox name=ep value="${p.id}">${esc(p.nim)} - ${esc(p.nama)}</label>`).join('')}
  <button id=esave>Simpan Ujian</button></div>
  <div class="card"><h3>Daftar Ujian</h3>${ex.map(e=>`<div class="item"><span>${esc(e.title)} · ${e.duration_min} mnt · <b>${e.active?'AKTIF':'nonaktif'}</b></span>
  <span><button onclick="toggleEx('${e.id}',${!e.active})">${e.active?'Nonaktifkan':'Aktifkan'}</button><button onclick="delEx('${e.id}')">Hapus</button></span></div>`).join('')}</div>`;
  const ids=n=>[...document.querySelectorAll(`input[name=${n}]:checked`)].map(x=>x.value);
  $('#esave').onclick=async()=>{
    if(!$('#et').value.trim()||!ids('eq').length)return alert('Isi judul dan pilih soal');
    const iso=v=>v?new Date(v).toISOString():null;
    const{data:e,error}=await sb.from('exams').insert({title:$('#et').value,duration_min:+$('#ed').value||30,start_at:iso($('#es').value),end_at:iso($('#ee').value),n_questions:+$('#en').value||0,show_result:$('#er').checked,active:false}).select().single();
    if(error)return alert(error.message);
    await sb.from('exam_questions').insert(ids('eq').map(q=>({exam_id:e.id,question_id:q})));
    if(ids('ep').length)await sb.from('exam_assign').insert(ids('ep').map(u=>({exam_id:e.id,user_id:u})));
    alert('Ujian dibuat. Aktifkan agar dapat diakses peserta.');tabUjian();
  };
}
async function toggleEx(id,v){await sb.from('exams').update({active:v}).eq('id',id);tabUjian();}
async function delEx(id){if(!confirm('Hapus ujian beserta seluruh hasilnya?'))return;await sb.from('exams').delete().eq('id',id);tabUjian();}

async function tabHasil(){
  const{data:ex}=await sb.from('exams').select('id,title').order('created_at',{ascending:false});
  $('#pane').innerHTML=`<div class="card"><select id=hx>${ex.map(e=>`<option value=${e.id}>${esc(e.title)}</option>`).join('')}</select>
  <button id=hl>Tampilkan</button><button id=hc>Unduh CSV</button></div><div id=hr></div>`;
  let rows=[];
  const load=async()=>{
    await sb.rpc('finalize_expired');
    const{data}=await sb.from('attempts').select('*,profiles(nama,nim)').eq('exam_id',$('#hx').value).order('started_at');rows=data||[];
    $('#hr').innerHTML=`<div class="card" style="overflow:auto"><table><tr><th>NIM</th><th>Nama</th><th>Status</th><th>Auto</th><th>Esai</th><th>Total</th><th>Pelanggaran</th><th></th></tr>
    ${rows.map(r=>`<tr><td>${esc(r.profiles.nim)}</td><td>${esc(r.profiles.nama)}</td><td>${r.status}</td><td>${r.score_auto}</td><td>${r.score_essay}</td><td><b>${+r.score_auto+ +r.score_essay}</b></td><td>${r.violations}</td><td><button onclick="detail('${r.id}')">Detail</button></td></tr>`).join('')}</table></div>`;
  };
  $('#hl').onclick=load;
  $('#hc').onclick=()=>{
    const csv=['NIM,Nama,Status,Skor Otomatis,Skor Esai,Total,Pelanggaran,Waktu Mulai,Waktu Selesai',
      ...rows.map(r=>[r.profiles.nim,r.profiles.nama,r.status,r.score_auto,r.score_essay,+r.score_auto+ +r.score_essay,r.violations,r.started_at,r.submitted_at].map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(','))].join('\n');
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv'}));a.download='hasil-ujian.csv';a.click();
  };
  if(ex.length)load();
}
async function detail(id){
  const[{data:an},{data:lg}]=await Promise.all([
    sb.from('answers').select('*,questions(type,text,answer,points)').eq('attempt_id',id),
    sb.from('logs').select('*').eq('attempt_id',id).order('at')]);
  $('#hr').innerHTML=`<button onclick="tabHasil()">← Kembali</button><div class="card"><h3>Jawaban</h3>
  ${an.map(a=>`<div class="item col"><b>[${a.questions.type}] ${esc(a.questions.text)}</b><span>Jawaban: ${esc(a.answer)}</span>
  ${a.questions.type==='esai'?`<label>Skor (maks ${a.questions.points})<input type=number step=0.5 min=0 max=${a.questions.points} value="${a.score??''}" onchange="gradeEs('${id}','${a.question_id}',this.value)"></label>`:`<span>Kunci: ${esc(a.questions.answer)} · skor ${a.score}</span>`}</div>`).join('')||'Tidak ada jawaban'}</div>
  <div class="card"><h3>Log Aktivitas</h3>${lg.map(l=>`<div>${fmtD(l.at)} — ${esc(l.event)}</div>`).join('')||'Tidak ada pelanggaran tercatat'}</div>`;
}
async function gradeEs(a,q,v){
  const{error}=await sb.from('answers').update({score:+v}).eq('attempt_id',a).eq('question_id',q);if(error)return alert(error.message);
  await sb.rpc('admin_recalc',{p_attempt:a});
}
