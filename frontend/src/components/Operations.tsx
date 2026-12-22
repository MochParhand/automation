import { Intelligence } from './Intelligence';
import { useEffect, useState } from 'react';
import { ArrowRight, ArrowDown, RefreshCw } from 'lucide-react';
import { api, request } from '../lib/api';
import type { Agent, Division } from '../types/api';

type EventRow = {id:number;actor:string;action:string;target:string;status:number;happened_at:string};
const labels:Record<string,string>={queued:'Masuk antrean',running:'Mulai bekerja',waiting_approval:'Menunggu persetujuan',approved:'Disetujui',rejected:'Ditolak',failed:'Gagal',POST:'Kirim',PATCH:'Ubah',PUT:'Simpan',DELETE:'Hapus'};
const button='neu-btn-sm rounded-xl px-4 py-2 font-semibold disabled:opacity-50';
const field='neu-inset rounded-xl bg-neu p-3 min-w-0 w-full';
const errorText=(e:unknown)=>e instanceof Error?e.message:'Tidak dapat terhubung ke server';

export function Operations({division,refresh}:{division:Division|null;refresh:()=>Promise<void>}) {
 const [tab,setTab]=useState('Alur kerja');
 const [agents,setAgents]=useState<Agent[]>([]);
 const [source,setSource]=useState('');
 const [next,setNext]=useState('');
 const [limit,setLimit]=useState('');
 const [cost,setCost]=useState(0);
 const [events,setEvents]=useState<EventRow[]>([]);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState('');
 const [error,setError]=useState('');
 const id=division?.id;
 const agent=agents.find(a=>a.id===source);
 const chain:Agent[]=[];
 let step=agent;
 while(step && !chain.includes(step)){
   chain.push(step);
   const dest:string|null=step===agent?next:step.next_agent_id;
   step=agents.find(a=>a.id===dest);
 }
 const cycle=!!step;

 async function load(before?:number){
   setBusy(true);setError('');
   try{
     if(tab==='Aktivitas'){
       const rows=await request<EventRow[]>('/activity'+(before?'?before='+before:''));
       setEvents(old=>before?[...old,...rows]:rows);
       setMore(rows.length===50);
     }else if(id && tab==='Anggaran'){
       const data=(await api.getUsageSummary()).by_division.find(d=>d.division_id===id);
       if(data){setLimit(String(data.budget_usd));setCost(data.cost_usd)}
     }else if(id){
       const list=await api.getAgents(id);
       setAgents(list);
       const first=list.find(a=>a.id===source)??list.find(a=>a.is_active&&!list.some(b=>b.next_agent_id===a.id))??list[0];
       setSource(first?.id??'');setNext(first?.next_agent_id??'');
     }
   }catch(e){setError(errorText(e))}finally{setBusy(false)}
 }
 const [more,setMore]=useState(false);
 useEffect(()=>{void load()},[tab,id]);
 async function save(){
   if(!id)return;
   setBusy(true);setError('');setNotice('');
   try{
     if(tab==='Anggaran'){
       await request('/divisions/'+id+'/budget',{method:'PUT',body:JSON.stringify({monthly_budget_usd:Number(limit)})});
     }else await api.updateAgent(source,{next_agent_id:next||null});
     setNotice('Perubahan tersimpan.');
     await refresh();await load();
   }catch(e){setError(errorText(e))}finally{setBusy(false)}
 }
 return <section className="h-full overflow-y-auto p-4 sm:p-6 text-sm text-neu-primary">
 <div className="mx-auto max-w-4xl space-y-5 pb-16">
 <div className="flex flex-wrap items-center gap-2">
 {['Alur kerja','Memori & AI','Anggaran','Aktivitas'].map(name=><button key={name} disabled={busy} aria-pressed={tab===name} className={button+(tab===name?' neu-pressed text-neu-accent':'')} onClick={()=>{setTab(name);setNotice('');setError('')}}>{name}</button>)}
 <button disabled={busy} className={button+' ml-auto'} aria-label="Muat ulang" onClick={()=>void load()}><RefreshCw size={16} className={busy?'animate-spin':''}/></button></div>
 {error&&<p role="alert" className="text-red-500">{error}</p>}
 {notice&&<p role="status" className="text-neu-accent">{notice}</p>}
 {tab!=='Aktivitas'&&!division&&<p>Pilih atau buat divisi terlebih dahulu.</p>}
 {id&&tab==='Memori & AI'&&<Intelligence id={id} agents={agents} reload={async()=>{await load();await refresh()}}/>}
 {id&&tab==='Alur kerja'&&(agent?<div className="space-y-5">
 <p>Pilih satu agen dan tentukan siapa yang menerima hasilnya setelah disetujui. Setiap sambungan berlaku untuk semua tugas agen tersebut.</p>
 <div className="grid gap-3 sm:grid-cols-2">
 <label>Agen awal<select className={field} value={source} onChange={e=>{setSource(e.target.value);setNext(agents.find(a=>a.id===e.target.value)?.next_agent_id??'');setNotice('')}}>
 {agents.map(a=><option key={a.id} value={a.id}>{a.name}{!a.is_active?' (nonaktif)':''}</option>)}</select></label>
 <label>Setelah disetujui<select className={field} disabled={agent.supervisor} value={next} onChange={e=>{setNext(e.target.value);setNotice('')}}>
 <option value="">Selesai</option>{agents.filter(a=>a.id!==source&&a.is_active).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
 </div>
 {agent.supervisor&&<p>Supervisor memilih penerima berdasarkan tugas. Nonaktifkan di Memori & AI untuk memakai alur tetap.</p>}
 <div className="neu-inset flex flex-col sm:flex-row items-center gap-3 overflow-auto rounded-2xl p-5">
 {chain.map((a,i)=><div key={a.id} className="flex shrink-0 flex-col sm:flex-row items-center gap-3">
 {i>0&&<><ArrowRight className="hidden sm:block text-neu-accent"/><ArrowDown className="sm:hidden text-neu-accent"/></>}
 <div className="neu-btn-sm rounded-xl p-4"><small className="text-neu-accent">Langkah {i+1}</small><strong className="block">{a.name}</strong><span>{a.role}</span></div></div>)}
 </div>
 {cycle&&<p role="alert">Alur kembali ke agen sebelumnya. Pilih agen lain atau Selesai.</p>}
 <button className={button+' text-neu-accent'} disabled={busy||cycle||(!agent.is_active&&!!next)||next===(agent.next_agent_id??'')} onClick={save}>Simpan alur</button>
 </div>:!busy&&<p>Tambahkan agen di menu Agen AI untuk menyusun alur.</p>)}

 {id&&tab==='Anggaran'&&<form className="max-w-lg space-y-4" onSubmit={e=>{e.preventDefault();void save()}}>
 <strong>{division?.name} · Pemakaian bulan ini USD {cost.toFixed(6)}</strong>
 <label className="block">Batas bulanan (USD)<input type="number" min="0" step="any" required className={field} value={limit} onChange={e=>{setLimit(e.target.value);setNotice('')}}/></label>
 <p>Isi 0 untuk tanpa batas. Biaya terakhir dapat melewati batas. Setelah batas tercapai, antrean menunggu bulan berikutnya atau kenaikan anggaran. Jadwal yang terlewat tidak diulang.</p>
 {Number(limit)>0&&cost>=Number(limit)&&<p className="text-neu-amber">Pemakaian sudah mencapai batas ini.</p>}
 <button className={button+' text-neu-accent'} disabled={busy||!limit}>Simpan anggaran</button>
 </form>}
 {tab==='Aktivitas'&&<>
 <p>Semua divisi · Aktivitas terbaru</p>
 {!busy&&!events.length&&<p>Belum ada aktivitas.</p>}
 {events.map(row=><article key={row.id} className="border-b neu-divider pb-3 break-words">
 <time className="text-xs text-neu-secondary">{new Date(row.happened_at).toLocaleString('id-ID')}</time>
 <div className="font-bold">{row.actor} · {labels[row.action]??row.action} {row.status>=400&&' · Gagal ('+row.status+')'}</div>
 <code className="text-xs break-all">{row.target}</code></article>)}
 {more&&<button disabled={busy} className={button} onClick={()=>void load(events[events.length-1].id)}>Tampilkan lebih banyak</button>}
 </>}
 </div></section>
}
