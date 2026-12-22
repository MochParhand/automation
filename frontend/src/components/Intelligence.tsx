import { useEffect, useState } from 'react';
import { request } from '../lib/api';
import type { Agent } from '../types/api';

const button='neu-btn-sm rounded-xl px-4 py-2 font-semibold disabled:opacity-50';
const field='neu-inset rounded-xl bg-neu p-3 w-full';
type Doc={id:string;title:string;size:number};

export function Intelligence({id,agents,reload}:{id:string;agents:Agent[];reload:()=>Promise<void>}) {
 const [selected,setSelected]=useState('');
 const agent=agents.find(a=>a.id===selected)??agents[0];
 const [docs,setDocs]=useState<Doc[]>([]);
 const [title,setTitle]=useState('');
 const [body,setBody]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [notice,setNotice]=useState('');
 const path='/knowledge/'+id;
 async function run(action:()=>Promise<void>,success=''){
   setError('');setBusy(true);setNotice('');
   try{await action();setNotice(success)}
   catch(e){setError(e instanceof Error?e.message:'Tidak dapat menyimpan perubahan')}
   finally{setBusy(false)}
 }
 async function list(){setDocs(await request<Doc[]>(path))}
 useEffect(()=>{void run(list)},[id,agents]);
 function change(data:object){
   if(!agent)return;
   void run(async()=>{
     await request('/agents/'+agent.id+'/intelligence',{method:'PUT',body:JSON.stringify({
       memory_enabled:!!agent.memory_enabled,supervisor:!!agent.supervisor,...data
     })});
     await reload();
   },'Pengaturan agen disimpan.');
 }
 return <div className="grid gap-5 lg:grid-cols-2">
 <fieldset disabled={busy} className="space-y-4 min-w-0">
 <h3 className="font-bold text-base">Pengaturan agen</h3>
 {agent?<><select aria-label="Pilih agen" className={field} value={agent.id} onChange={e=>setSelected(e.target.value)}>
 {agents.map(a=><option value={a.id} key={a.id}>{a.name}</option>)}</select>
 <label className="block font-bold"><input type="checkbox" checked={!!agent.memory_enabled} onChange={e=>change({memory_enabled:e.target.checked})}/> Memori agen</label>
 <p>Gunakan hingga lima hasil terakhir agen ini yang sudah disetujui.</p>
 <button className={button} onClick={()=>{if(confirm('Abaikan seluruh hasil sebelumnya untuk memori agen ini? Riwayat chat tetap tersedia.'))change({forget:true})}}>Lupakan hasil lama</button>
 <label className="block font-bold"><input type="checkbox" disabled={!!agent.next_agent_id} checked={!!agent.supervisor} onChange={e=>change({supervisor:e.target.checked})}/> Supervisor AI</label>
 <p>{agent.next_agent_id?'Pilih Selesai di Alur kerja sebelum mengaktifkan supervisor.':'Untuk tugas langsung atau terjadwal, agen ini menyusun rencana bagi maksimal lima agen pelaksana. Tinjau dan setujui rencana di chat untuk membagikan tugas.'}</p>
 {agent.supervisor&&!agents.some(a=>a.is_active&&!a.supervisor)&&<p className="text-neu-amber">Tambahkan agen pelaksana aktif terlebih dahulu.</p>}</>:<p>Buat agen untuk mengatur memori dan supervisor.</p>}
 <h3 className="font-bold">Coba ulang otomatis · Aktif</h3>
 <p>Jika provider mengalami gangguan sementara, worker mencoba panggilan AI lagi setelah 3 lalu 10 detik. Lihat catatan tugas di chat.</p>
 </fieldset>
 <fieldset disabled={busy} className="space-y-3 min-w-0">
 <h3 className="font-bold text-base">Pustaka dokumen divisi</h3>
 <p>Semua agen di divisi ini dapat mengirim kutipan yang relevan ke provider AI. Tempel teks atau pilih file TXT atau Markdown.</p>
 <form className="space-y-3" onSubmit={e=>{
   e.preventDefault();
   void run(async()=>{
     await request(path,{method:'POST',body:JSON.stringify({title,body})});
     setTitle('');setBody('');await list();
   },'Dokumen ditambahkan.');
 }}>
 <input className="w-full" type="file" aria-label="Pilih dokumen" accept=".txt,.md" onChange={e=>{
   const f=e.target.files?.[0];e.target.value='';
   if(f)void run(async()=>{
     if(f.size>200000||!/[.](md|txt)$/i.test(f.name))throw Error('Pilih file TXT atau MD maksimal 200 KB.');
     const text=await f.text();
     if(text.length>50000)throw Error('Teks melebihi 50.000 karakter.');
     setTitle(f.name);setBody(text);
   });
 }}/>
 <input className={field} aria-label="Judul" placeholder="Judul dokumen" required maxLength={160} value={title} onChange={e=>setTitle(e.target.value)}/>
 <textarea className={field} aria-label="Isi dokumen" placeholder="Teks referensi" required rows={5} maxLength={50000} value={body} onChange={e=>setBody(e.target.value)}/>
 <small className="block">{body.length.toLocaleString('id-ID')} / 50.000 karakter</small>
 <button className={button}>Tambah dokumen</button></form>
 {docs.map(doc=><div key={doc.id} className="flex gap-2 justify-between items-center border-t neu-divider pt-2">
 <span className="break-all">{doc.title} · {doc.size} karakter</span>
 <button className={button} onClick={()=>{if(confirm('Hapus '+doc.title+' dari pustaka?'))void run(async()=>{
 await request(path+'/'+doc.id,{method:'DELETE'});await list();
 },'Dokumen dihapus.')}}>Hapus</button></div>)}
 </fieldset>
 {error&&<p role="alert" className="text-red-500">{error}</p>}
 {notice&&<p role="status" className="text-neu-accent">{notice}</p>}
 </div>
}
