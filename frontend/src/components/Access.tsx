import { useState, useEffect, useRef, type FormEvent } from 'react';
import { UserRound } from 'lucide-react';
import { request, sessionKey, getApiBaseUrl } from '../lib/api';
import App from '../App';
import { LandingPage } from './LandingPage';
import './access.css';

export type User = {id:string;email:string;role:'admin'|'member'|'viewer';active:boolean};
const send = <T,>(path:string,data:object,method='POST') => request<T>(path,{method,body:JSON.stringify(data)});
const message = (e:unknown) => e instanceof TypeError ? 'Server tidak terhubung. Cek alamat API dan coba lagi.' : e instanceof Error ? e.message : 'Terjadi kesalahan';

export function Access(){
 const [user,setUser]=useState<User|null>(null);
 const [first,setFirst]=useState(false);
 const [busy,setBusy]=useState(true);
 const [error,setError]=useState('');
 const landing=location.pathname!=='/app';
 useEffect(()=>{
   if(landing)return;
   const clear=()=>{setUser(null);setError('Sesi berakhir. Silakan masuk kembali.')};
   window.addEventListener('session-ended',clear);
   async function start(){
     try{
       if(sessionStorage.getItem(sessionKey())) setUser(await request<User>('/auth/me'));
       else setFirst((await request<{needs_setup:boolean}>('/auth/setup')).needs_setup);
     }catch(e){setError(message(e))}finally{setBusy(false)}
   }
   void start();
   return ()=>window.removeEventListener('session-ended',clear);
 },[landing]);
 if(landing)return <LandingPage onOpenApp={()=>location.assign('/app')}/>;
 if(user)return <App user={user}/>;
 async function submit(e:FormEvent<HTMLFormElement>){
   e.preventDefault();
   const {email,password,token}=Object.fromEntries(new FormData(e.currentTarget));
   setBusy(true);setError('');
   try{
     const data=await send<{token:string}>(first?'/auth/setup':'/auth/login',{email,password,token});
     setFirst(false);
     sessionStorage.setItem(sessionKey(),data.token);
     setUser(await request<User>('/auth/me'));
   }catch(e){setError(message(e))}finally{setBusy(false)}
 }
 return <main className="access-page"><form className="access-card" onSubmit={submit}>
   <a href="/">AI Command Center</a>
   <h1>{first?'Buat akun Admin':'Masuk'}</h1>
   {first&&<label>Token penyiapan dari API_TOKEN di .env<input type="password" autoComplete="off" name="token" required/></label>}
   <label>Email<input name="email" autoComplete="username" type="email" required/></label>
   <label>Kata sandi<input name="password" type="password" autoComplete={first?'new-password':'current-password'} minLength={12} placeholder="Minimal 12 karakter" required/></label>
   {error&&<p role="alert">{error}</p>}
   <button disabled={busy}>{busy?'Menghubungkan…':first?'Buat akun dan masuk':'Masuk'}</button>
   <small>{getApiBaseUrl()}</small>
 </form></main>
}

export function Account({user}:{user:User}){
 const dialog=useRef<HTMLDialogElement>(null);
 const [users,setUsers]=useState<User[]>([]);
 const [editing,setEditing]=useState<User|null>(null);
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const admin=user.role==='admin';
 async function refresh(){
   if(admin)try{setUsers(await request<User[]>('/users'))}catch(e){setError(message(e))}
 }
 async function save(e:FormEvent<HTMLFormElement>){
   e.preventDefault();
   const form=e.currentTarget;
   const {email,password,role,active}=Object.fromEntries(new FormData(form));
   setBusy(true);setError('');
   try{
     if(editing){
       await send('/users/'+editing.id,{role,active:!!active,password:password||undefined},'PATCH');
       if(editing.id===user.id){sessionStorage.removeItem(sessionKey());location.reload();return}
     }else await send('/users',{email,password,role});
     setEditing(null);form.reset();await refresh();
   }catch(e){setError(message(e))}finally{setBusy(false)}
 }
 async function logout(){
   try{await send('/auth/logout',{})}catch(e){setError(message(e));return}
   sessionStorage.removeItem(sessionKey());location.reload();
 }
 return <><button type="button" aria-label="Akun dan keluar" title="Akun dan keluar" className="neu-btn-sm grid h-7 w-7 place-items-center rounded-full" onClick={()=>{setEditing(null);setError('');dialog.current?.showModal();void refresh()}}><UserRound size={16}/></button>
 <dialog ref={dialog} className="access-card">
   <div><strong>{user.email} · {user.role}</strong><button onClick={()=>dialog.current?.close()}>Tutup</button></div>
   <button onClick={logout}>Keluar</button>
   {error&&<p role="alert">{error}</p>}
   {admin&&<>
   <h2>Pengguna</h2>
   {users.map(u=><div key={u.id}><span>{u.email}<br/><small>{u.role} · {u.active?'Aktif':'Nonaktif'}</small></span><button onClick={()=>setEditing(u)}>Edit</button></div>)}
   <form key={editing?.id||'new'} onSubmit={save}>
    <h2>{editing?'Edit '+editing.email:'Tambah pengguna'}</h2>
    {!editing&&<label>Email<input type="email" required name="email"/></label>}
    <label>{editing?'Kata sandi baru (opsional)':'Kata sandi'}<input type="password" name="password" autoComplete="new-password" minLength={12} placeholder="Minimal 12 karakter" required={!editing}/></label>
    <label>Peran<select name="role" defaultValue={editing?.role||'viewer'}><option value="viewer">Viewer · Baca saja</option><option value="member">Member · Kelola tugas</option><option value="admin">Admin · Akses penuh</option></select></label>
    {editing&&<label><input type="checkbox" name="active" defaultChecked={editing.active}/> Akun aktif · Menyimpan akan mengakhiri sesi akun ini</label>}
    <button disabled={busy}>Simpan</button>
    {editing&&<button type="button" onClick={()=>setEditing(null)}>Batal</button>}
   </form></>}
 </dialog></>
}
