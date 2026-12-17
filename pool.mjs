import {createHmac, randomBytes} from 'node:crypto';

const key = randomBytes(32);
const alias = name => 'Worker ' + createHmac('sha256', key).update(name).digest('hex').slice(0, 10);
const invalid = () => { throw new Error('Invalid pool response'); };
const num = x => Number.isFinite(x) && x >= 0 ? x : invalid();
const fields = (o, keys) => Object.fromEntries(keys.map(k => [k, num(o[k])]));
const list = x => Array.isArray(x) ? x : invalid();
const workerName = x => x == null || x === '' ? 'default' :
  typeof x === 'string' && x.length <= 256 ? x : invalid();
const statuses = new Set(['confirmed','resolved_paid','signed','broadcast','confirming',
  'recorded','needs_review','paid','pending','prepared','failed','resolved_unpaid']);

export function checkAddress(value) {
  if (typeof value !== 'string' || !/^nu1[a-z0-9]{30,1000}$/.test(value))
    throw new Error('Expected a public Zecnero mainnet unified address');
  return value;
}

export function miner(raw, address) {
  const m = raw.miner;
  if (!address || m.address !== address) invalid();
  const stats = fields(m, ['hashrate','hashrate_1h','balance','immature','in_flight','paid','confirming']);
  const map = new Map();
  for (const w of list(m.workers)) {
    const id = workerName(w.name);
    if (map.has(id)) invalid();
    map.set(id, {name:alias(id), connections:0, ...fields(w,['hashrate','hashrate_1h','shares_1h','last_share'])});
  }
  for (const conn of list(raw.connected)) {
    if (!conn || typeof conn !== 'object' || !Object.hasOwn(conn, 'worker')) invalid();
    const id = workerName(conn.worker);
    if (!map.has(id)) map.set(id, {name:alias(id), connections:0, shares_1h:0});
    map.get(id).connections++;
  }
  const workers = [...map.values()].sort((a,b) => b.connections-a.connections ||
    (b.last_share||0)-(a.last_share||0) || a.name.localeCompare(b.name));
  const payments = list(m.payments).slice(0,100).map(p => {
    const status = p.status ?? p.state;
    return {time:num(p.time ?? p.timestamp ?? p.paid_at ?? p.created_at), amount:num(p.amount),
      status:statuses.has(status) ? status : '—'};
  });
  return {...stats, workers, payments};
}

export function network({network:n, config:c, pool:p, node}) {
  if (c.coinUnits !== 1e8 || c.symbol !== 'ZMR' || String(c.network).toLowerCase() !== 'mainnet' ||
      num(c.fee)>100) invalid();
  return {rate:num(n.hashrate), height:num(n.height), pool:num(p.hashrate),
    count:num(p.connectedMiners), fee:c.fee, threshold:num(c.minPaymentThreshold),
    target:num(c.coinDifficultyTarget), reward:num(n.reward), maturity:num(c.maturity),
    stale:node?.stale === true};
}

async function read(url) {
  const response = await fetch(url, {signal:AbortSignal.timeout(8000), redirect:'error'});
  if (!response.ok) throw new Error('Upstream unavailable');
  let size=0;
  const chunks=[];
  for await (const chunk of response.body) {
    size+=chunk.byteLength;
    if (size>1_500_000) invalid();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function sources(address, quote=false) {
  checkAddress(address);
  const base='https://pool.zecnero.org/api/';
  const jobs={
    miner: async () => miner(JSON.parse(await read(base+'miner/'+address)),address),
    net: async () => network(JSON.parse(await read(base+'stats')))
  };
  if (quote) jobs.market=async () => {
    const page=await read('https://noirtrade.com/');
    const price=Number(page.replace(/<[^>]+>/g,' ').match(/ZMR\/USDT\s+([\d.]+)\s+USDT/i)?.[1]);
    if (!(price>0)) invalid();
    return {price:num(price)};
  };
  return jobs;
}

// Synthetic fixtures never load a real account or contact the network.
export function demo(now) {
  const current=t=>Math.round(720+110*Math.sin(t/100));
  return {
    miner:async()=>({hashrate:current(now()),hashrate_1h:720,balance:1000000,immature:500000,
      in_flight:0,confirming:0,paid:16000000,
      workers:[{name:'Demo',connections:1,hashrate:current(now()),hashrate_1h:720,shares_1h:24,last_share:now()-45}],
      payments:Array.from({length:8},(_,i)=>({time:now()-(i+1)*86400,amount:2000000,status:'confirmed'}))}),
    net:async()=>({rate:10000000,height:100,pool:2000000,count:100,fee:1,threshold:2000000,
      target:90,reward:100000000,maturity:100,stale:false})
  };
}

export function collector(jobs, now, isDemo=false) {
  const state={demo:isDemo, points:[]};
  const due={};
  let busy=false;
  if (isDemo) {
    const end=now();
    for (let t=end-86400; t<end; t+=20)
      state.points.push([t,Math.round(720+110*Math.sin(t/100)),720]);
  }
  async function refresh() {
    if (busy) return;
    busy=true;
    try {
      await Promise.all(Object.entries(jobs).map(async ([key,job])=>{
        if ((due[key]||0)>now()) return;
        due[key]=now()+({miner:20,net:60,market:300})[key];
        try {
          const value=await job();
          const ts=now();
          state[key]={...value,ts};
          state[key+'Ok']=true;
          if (key==='miner') {
            state.points.push([ts,value.hashrate,value.hashrate_1h]);
            state.points=state.points.filter(row=>row[0]>=ts-86400).slice(-4321);
          }
        } catch {
          state[key+'Ok']=false;
        }
      }));
    } finally { busy=false; }
  }
  return {refresh, snapshot:()=>({...state,ts:now()})};
}
