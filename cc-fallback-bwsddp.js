/* Degen Desk price-history backup.
   Several tools ask CryptoCompare for price history. When CryptoCompare does not answer (it now refuses
   browser requests), this file answers the same request from Bitstamp (Bitcoin) or Coinbase (other coins),
   in the same shape, so the tools keep working. CryptoCompare is still tried first. */
(function(){
'use strict';
if(window.__ddCC||!window.fetch)return;window.__ddCC=true;
var real=window.fetch.bind(window),CC='https://min-api.cryptocompare.com/data/',dead=0,next=0;
function slot(){var now=Date.now(),at=Math.max(now,next);next=at+130;return new Promise(function(r){setTimeout(r,at-now)})}
function get(u,opt,tries){
  return slot().then(function(){return real(u,opt&&opt.signal?{signal:opt.signal}:undefined)}).then(function(r){
    if(r.status===429&&!tries){next=Date.now()+1500;return get(u,opt,1)}
    if(!r.ok)throw new Error('HTTP '+r.status);return r.json();
  });
}
function reply(o){return new Response(JSON.stringify(o),{status:200,headers:{'Content-Type':'application/json'}})}
function row(t,o,h,l,c,v){return{time:t,open:o,high:h,low:l,close:c,volumefrom:v,volumeto:v*c}}
function bitstamp(step,want,to,opt){           /* newest page first, walking back in time */
  var out=[],end=to;
  function page(){
    var n=Math.min(1000,want-out.length);
    return get('https://www.bitstamp.net/api/v2/ohlc/btcusd/?step='+step+'&limit='+n+'&end='+end,opt).then(function(j){
      var a=((j.data&&j.data.ohlc)||[]).map(function(k){return row(+k.timestamp,+k.open,+k.high,+k.low,+k.close,+k.volume)}).filter(function(x){return x.time<=end&&x.close>0});
      out=a.concat(out);
      if(a.length<n||out.length>=want)return out;
      end=a[0].time-step;return page();
    });
  }
  return page();
}
function coinbase(sym,step,want,to,opt){
  var map={},count=0,end=to,calls=0;
  function done(){return Object.keys(map).map(Number).sort(function(a,b){return a-b}).map(function(t){return map[t]}).slice(-want)}
  function page(){
    var start=end-step*299;calls++;
    return get('https://api.exchange.coinbase.com/products/'+encodeURIComponent(sym)+'-USD/candles?granularity='+step+'&start='+new Date(start*1000).toISOString()+'&end='+new Date(end*1000).toISOString(),opt).then(function(a){
      if(!Array.isArray(a)||!a.length)return done();
      a.forEach(function(k){if(!map[k[0]]){map[k[0]]=row(k[0],k[3],k[2],k[1],k[4],k[5]);count++}});
      if(count>=want||calls>=15)return done();
      end=start-step;return page();
    });
  }
  return page();
}
function history(sym,unit,q,opt){
  var step=unit==='histohour'?3600:86400,agg=+q.get('aggregate')||1,limit=+q.get('limit')||30;
  var want=q.get('allData')==='true'?6000:(limit+1)*agg,to=+q.get('toTs')||Math.floor(Date.now()/1000);
  var p=sym==='BTC'?bitstamp(step,want,to,opt):coinbase(sym,step,want,to,opt);
  return p.then(function(a){
    if(agg>1){
      var out=[],cur=null;
      a.forEach(function(x){var b=Math.floor(x.time/(step*agg))*step*agg;
        if(!cur||cur.time!==b){cur=row(b,x.open,x.high,x.low,x.close,x.volumefrom);out.push(cur)}
        else{cur.high=Math.max(cur.high,x.high);cur.low=Math.min(cur.low,x.low);cur.close=x.close;cur.volumefrom+=x.volumefrom;cur.volumeto=cur.volumefrom*cur.close}});
      a=out;
    }
    return reply({Response:'Success',Data:{Data:a}});
  });
}
function prices(fsyms,opt){
  var disp={},raw={};
  return Promise.all(fsyms.map(function(s){
    return get('https://api.exchange.coinbase.com/products/'+encodeURIComponent(s)+'-USD/stats',opt).then(function(j){
      var p=+j.last,o=+j.open;if(!(p>0))return;
      var chg=o>0?(p/o-1)*100:0;
      disp[s]={USD:p};raw[s]={USD:{PRICE:p,CHANGEPCT24HOUR:chg}};
    }).catch(function(){});
  })).then(function(){return{disp:disp,raw:raw}});
}
function backup(url,opt){
  var u=new URL(url),kind=u.pathname.split('/').pop(),q=u.searchParams;
  if(kind==='histoday'||kind==='histohour'){
    var sym=String(q.get('fsym')||'').toUpperCase();
    if(q.get('tsym')!=='USD')return Promise.reject(new TypeError('Failed to fetch'));
    return history(sym,kind,q,opt).catch(function(e){return reply({Response:'Error',Message:'No backup history for '+sym+' ('+e.message+')',Data:{}})});
  }
  var f=String(q.get('fsyms')||'').toUpperCase().split(',').filter(Boolean),t=String(q.get('tsyms')||'').toUpperCase();
  if((kind==='pricemulti'||kind==='pricemultifull')&&t==='USD')return prices(f,opt).then(function(r){
    return reply(kind==='pricemulti'?r.disp:{RAW:r.raw});
  });
  return Promise.reject(new TypeError('Failed to fetch'));
}
window.fetch=function(input,opt){
  if(typeof input!=='string'||input.indexOf(CC)!==0)return real(input,opt);
  if(dead&&Date.now()-dead<600000&&input.indexOf('api_key=')<0)return backup(input,opt);
  return real(input,opt).then(function(r){
    if(!r.ok)return backup(input,opt);
    return r.clone().json().then(function(j){return j&&j.Response==='Error'?backup(input,opt):r},function(){return backup(input,opt)});
  },function(e){
    if(opt&&opt.signal&&opt.signal.aborted)throw e;
    dead=Date.now();return backup(input,opt);
  });
};
})();
