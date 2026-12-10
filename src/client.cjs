/* DSH lazy client module; React is provided by the host, not bundled. */
window.__ModuleLoader__.load({id:'dsh-adwb',factory(require){
  const {createElement:h,useEffect,useId,useRef,useState,useSyncExternalStore}=require('react');
  const slot='plugins.row.config';
  const row='agent-adb-toolkit';
  const fields={host:'',port:5555,keyFile:'',authorized:false};
  function Setup({view,form}){
    const state=useSyncExternalStore(fn=>form.subscribe(fn),()=>form.getSnapshot());
    const [draft,setDraft]=useState(fields);
    const [busy,setBusy]=useState(false);
    const [notice,setNotice]=useState('');
    const [search,setSearch]=useState({status:'idle',candidates:[]});
    const pendingSearch=useRef(null);
    useEffect(()=>()=>pendingSearch.current?.abort(),[]);
    const id=useId();
    useEffect(()=>{if(state.value)setDraft({
      host:state.value.host??'',port:state.value.port??5555,
      keyFile:state.value.keyFile??'',authorized:state.value.approvedTarget===JSON.stringify([state.value.host,state.value.port,state.value.keyFile]),
    });},[state.value,state.revision]);
    if(view!=='page')return 'Owner-authorized, read-only Android diagnostics';
    const edit=(key,value)=>{setNotice('');setDraft(d=>({...d,[key]:value,...(key==='authorized'?{}:{authorized:false})}));};
    const ready=state.status==='ready'&&state.writable&&!busy;
    const isZh=(document.documentElement.lang||navigator.language).toLowerCase().startsWith('zh');
    const t=(en,zh)=>isZh?zh:en;
    async function findDevices(){
      if(pendingSearch.current)return;
      const controller=new AbortController();
      pendingSearch.current=controller;
      const timer=setTimeout(()=>controller.abort(),6000);
      setSearch({status:'searching',candidates:[]});
      try{
        const response=await fetch(new URL('api/adwb/discover',document.baseURI),{
          method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
          headers:{'X-ADWB-Discover':'1'},signal:controller.signal,
        });
        if(!response.ok)throw new Error('Discovery unavailable');
        const body=await response.json();
        if(!Array.isArray(body.candidates)||body.candidates.length>24)throw new Error('Invalid discovery result');
        setSearch({status:'results',candidates:body.candidates});
      }catch{setSearch({status:'unavailable',candidates:[]});}
      finally{clearTimeout(timer);pendingSearch.current=null;}
    }
    function discoveryPanel(){
      const {status,candidates}=search;
      const message=status==='searching'?t('Looking for advertised ADB services…','正在查找局域网里广播的 ADB 服务…'):
        status==='unavailable'?t('Discovery is unavailable. You can still enter the address manually.','搜索暂不可用，仍可手动填写地址。'):
        status==='results'&&!candidates.length?t('No advertised ADB service found. Enter the address manually if you know it.','没有找到广播的 ADB 服务，知道地址的话可以手动填写。'):null;
      return h('div',null,
        h('button',{type:'button',disabled:!ready||status==='searching',onClick:findDevices},
          t('Find devices on the local network','查找局域网设备')),
        message&&h('p',{role:'status'},message),
        !!candidates.length&&h('ul',null,...candidates.map(({name,host,port,mode})=>{
          const addr=host+':'+port;
          return h('li',{key:addr+'/'+mode},mode!=='legacy'
            ?h('span',null,name+' · '+addr+' · '+t('TLS wireless debugging (not supported)','TLS 无线调试（暂不支持连接）'))
            :h('button',{type:'button',disabled:!ready,onClick:()=>{
              setNotice(t('Address filled in. Verify the device, then authorize and save.','地址已填入。请核实设备，再勾选授权并保存。'));
              setDraft(d=>({...d,host,port,authorized:false}));
            }},name+' · '+addr));
        })));
    }
    function field(key,label,attrs={}){
      return h('p',null,h('label',{htmlFor:id+key},label), ' ',h('input',{
        id:id+key,value:draft[key],disabled:!ready,onChange:e=>edit(key,e.target.value),...attrs,
      }));
    }
    return h('form',{onSubmit:async e=>{
      e.preventDefault();
      const host=draft.host.trim(), keyFile=draft.keyFile.trim(), port=Number(draft.port);
      if(draft.authorized&&(!host||!Number.isInteger(port)||port<1||port>65535)){
        setNotice(t('Enter the device address and a valid port first.','请先填写设备地址和有效端口。'));
        return;
      }
      setBusy(true);setNotice('');
      try{
        const values={host,port,keyFile,approvedTarget:draft.authorized?JSON.stringify([host,port,keyFile]):''};
        const ok=await form.mutate(Object.entries(values).map(([key,value])=>({op:'set',path:[key],value})),state.revision);
        setNotice(ok?t('Saved locally. No device was contacted.','已保存到本机，未连接设备。'):
          t('Not saved. Check the private IPv4 address and key path, or reload the page.','未保存。请检查私有 IPv4 地址、密钥路径，或刷新页面。'));
      }catch{setNotice(t('Could not save settings.','保存设置失败。'));}
      finally{setBusy(false);}
    }},
    h('h3',null,t('ADWB device setup','ADWB 设备设置')),
    h('p',null,t('ADWB never scans. Use an already approved key for an Android device you own or may service.',
      'ADWB 不会扫描设备。只使用已获设备认可的密钥连接你有权调试的 Android 设备。')),
    discoveryPanel(),
    field('host',t('Device IPv4 address','设备 IPv4 地址'),{placeholder:'192.168.1.20',spellCheck:false}),
    field('port',t('Port','端口'),{type:'number',min:1,max:65535,required:true}),
    field('keyFile',t('Approved key path (optional)','已认可的密钥路径（可选）'),{placeholder:'~/.android/adbkey',spellCheck:false}),
    h('p',null,t('Leave the path blank to use the DSH Host’s ~/.android/adbkey. Do not paste a private key.',
      '留空使用 DSH Host 的 ~/.android/adbkey。不要粘贴私钥内容。')),
    h('p',null,h('label',null,h('input',{type:'checkbox',checked:draft.authorized,disabled:!ready,
      onChange:e=>edit('authorized',e.target.checked)}),' ',t('I authorize read-only diagnostics for this device.','我授权对这台设备执行只读诊断。'))),
    h('button',{type:'submit',disabled:!ready},t('Save device settings','保存设备设置')),
    notice&&h('p',{role:'status'},notice));
  }
  function apply(ctx){
    const form=ctx.configForms.get(row);
    ctx.slots.inject(slot,()=>ctx.slots.register({name:slot,key:'dsh-adwb#'+row},props=>h(Setup,{...props,form})));
  }
  return {name:'adwb-client',inject:['slots','configForms'],apply};
}});
