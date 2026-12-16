self.addEventListener('push', event => {
  let data={};
  try { data=event.data?.json() || {}; } catch {}
  event.waitUntil(self.registration.showNotification(data.title || 'Organiza Contas', {
    body: data.body || '', icon: data.icon || '/assets/logo.png',
    ...(data.tag ? {tag:data.tag} : {}), data: {url:data.url || '/'}
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async()=>{
    let url=new URL(event.notification.data?.url || '/',self.location.origin);
    if(url.origin!==self.location.origin)url=new URL('/',self.location.origin);
    const windows=await clients.matchAll({type:'window',includeUncontrolled:true});
    for(const client of windows){
      if(new URL(client.url).origin!==url.origin)continue;
      const navigated=await client.navigate(url.href).catch(()=>null);
      if(navigated){await navigated.focus();return;}
    }
    await clients.openWindow(url.href);
  })());
});
