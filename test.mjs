import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {once} from 'node:events';
import vm from 'node:vm';
import {miner, network, collector, demo, sources} from './pool.mjs';
import {server} from './server.mjs';
import {plan} from './worker.mjs';

const address='nu1'+'x'.repeat(50);
function sample() {
  return {connected:[{worker:'hidden-a'},{worker:'hidden-a'},{worker:'hidden-b'}],
    miner:{address, hashrate:10,hashrate_1h:12,balance:5,immature:7,in_flight:0,confirming:0,paid:2,
      workers:[{name:'hidden-a',hashrate:10,hashrate_1h:12,shares_1h:3,last_share:100}],
      payments:[{time:100,amount:2,status:'confirmed',txid:'hidden-id'}]}};
}

test('pool response is allowlisted, including a connected worker without shares',()=>{
  const raw=sample(), view=miner(raw,address);
  assert.deepEqual(view.workers.map(w=>w.connections),[2,1]);
  assert.equal(view.workers[0].name,miner(raw,address).workers[0].name);
  assert.equal(view.workers[1].hashrate,undefined);
  assert(!JSON.stringify(view).includes('hidden'));
  assert(!JSON.stringify(view).includes(address));
  assert.throws(()=>miner(raw,'different'));
  raw.miner.paid=-1;
  assert.throws(()=>miner(raw,address));
  assert.throws(()=>sources(address+'/other'));
  assert.equal(sources(address).market,undefined);
});

test('network data requires matching network and units',()=>{
  const data={network:{hashrate:20,height:1,reward:100},pool:{connectedMiners:1,hashrate:10},
    node:{stale:true},config:{coinUnits:1e8,network:'Mainnet',symbol:'ZMR',fee:1,
      minPaymentThreshold:2,coinDifficultyTarget:10,maturity:10}};
  assert.equal(network(data).stale,true);
  data.config.network='Testnet';
  assert.throws(()=>network(data));
});

test('failed requests leave a gap instead of inserting zero into history',async()=>{
  let t=100, fail=false;
  const b=collector({miner:async()=>{if(fail)throw Error();return miner(sample(),address)}},()=>t);
  await b.refresh();
  fail=true;t+=20;
  await b.refresh();
  assert.equal(b.snapshot().minerOk,false);
  assert.equal(b.snapshot().miner.ts,100);
  fail=false;t+=60;
  await b.refresh();
  assert.deepEqual(b.snapshot().points,[[100,10,12],[180,10,12]]);
});

test('foreground arguments: TLS direct and local forwarding, no real process',()=>{
  const env={ZMR_ADDRESS:address,ZMR_WORKER:'test',ZMR_THREADS:'1',ZMR_BIN:process.execPath};
  assert.equal(plan(env).endpoint,'stratum.zecnero.org:3334');
  assert(plan(env).args.includes('--tls'));
  assert.equal(plan({...env,ZMR_LOCAL_PORT:'10000'}).endpoint,'127.0.0.1:10000');
  assert.throws(()=>plan({...env,ZMR_WORKER:'bad/name'}));
  assert.throws(()=>plan({...env,ZMR_THREADS:'3'},2));
});

test('temporary loopback service exposes only dashboard and snapshot',async t=>{
  const now=()=>100000;
  const b=collector(demo(now),now,true);
  await b.refresh();
  const app=server(b.snapshot);
  app.listen(0,'127.0.0.1');
  await once(app,'listening');
  t.after(()=>app.close());
  const base='http://127.0.0.1:'+app.address().port;
  assert.match(await (await fetch(base)).text(),/ZMR/);
  assert.equal((await (await fetch(base+'/api/status')).json()).demo,true);
  assert.equal((await fetch(base+'/.env')).status,404);
  assert.equal((await fetch(base+'/api/status',{method:'POST'})).status,405);
});

test('page: simulated data, pagination, stale state and automatic refresh',async()=>{
  const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
  class Element {
    style={}; rows=[];
    replaceChildren(){this.rows=[]}
    insertRow(){const row={insertCell:()=>({append(){}})};this.rows.push(row);return row}
  }
  const elements=new Map([...html.matchAll(/ id="([^"]+)"/g)].map(m=>[m[1],new Element()]));
  const el=id=>elements.get(id);
  const now=()=>Math.floor(Date.now()/1000);
  const book=collector(demo(now),now,true);
  await book.refresh();
  const data=book.snapshot();
  let interval;
  const context=vm.createContext({AbortSignal, Node:Element, window:{addEventListener(){}},
    document:{getElementById:el,createElement:()=>new Element(),addEventListener(){}},
    ResizeObserver:class {observe(){}},setInterval:(fn,ms)=>{interval=ms},
    fetch:async()=>({ok:true,json:async()=>data})});
  vm.runInContext(html.split('<script>')[1].split('</script>')[0],context);
  await new Promise(r=>setImmediate(r));
  assert.equal(interval,10000);
  assert.match(el('state').textContent,/演示/);
  assert.equal(el('pay').rows.length,7);
  el('next').onclick();
  assert.equal(el('pay').rows.length,1);
  data.demo=false;data.miner.ts-=120;
  vm.runInContext('render()',context);
  assert.equal(el('online').textContent,'—');
  assert.equal(el('estimate').textContent,'—');
});
