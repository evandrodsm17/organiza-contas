// A random browser identifier is not a login credential. It scopes opt-in and logout.
const key='organiza-agenda-device';
export function agendaDeviceId(){
  let id=localStorage.getItem(key);
  if(!id || !/^[a-f0-9-]{36}$/i.test(id)){
    const b=crypto.getRandomValues(new Uint8Array(16));
    b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
    const h=Array.from(b,n=>n.toString(16).padStart(2,'0')).join('');
    id=[h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
    localStorage.setItem(key,id);
  }
  return id;
}
