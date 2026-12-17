// Foreground only. Never downloads, installs or schedules a miner.
import {spawn} from 'node:child_process';
import {availableParallelism} from 'node:os';
import {resolve,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkAddress} from './pool.mjs';

export function plan(env, cpus=availableParallelism()) {
  const user=checkAddress(env.ZMR_ADDRESS);
  const worker=env.ZMR_WORKER;
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(worker||'')) throw new Error('Invalid ZMR_WORKER');
  const threads=Number(env.ZMR_THREADS);
  if (!Number.isInteger(threads)||threads<1||threads>cpus) throw new Error('Invalid ZMR_THREADS');
  if (!env.ZMR_BIN||!isAbsolute(env.ZMR_BIN)) throw new Error('Set ZMR_BIN to the absolute path of a verified executable');
  let endpoint='stratum.zecnero.org:3334';
  if (env.ZMR_LOCAL_PORT) {
    const port=Number(env.ZMR_LOCAL_PORT);
    if (!Number.isInteger(port)||port<1024||port>65535) throw new Error('Invalid ZMR_LOCAL_PORT');
    endpoint='127.0.0.1:'+port;
  }
  return {bin:env.ZMR_BIN, endpoint, threads,
    args:['-o',endpoint,'--tls','-u',user+'.'+worker,'-a','rx/zecnero2','--threads',String(threads)]};
}

function main() {
  const mode=process.argv[2];
  if (!['--check','--run'].includes(mode)||process.argv.length!==3)
    throw new Error('Use --check to validate settings or --run to start the miner');
  const {bin,endpoint,threads,args}=plan(process.env);
  console.log('Zecnero · TLS · '+endpoint+' · threads '+threads);
  if (mode==='--check') return;
  if (process.env.ZMR_MINING_ALLOWED!=='yes')
    throw new Error('Confirm ownership and provider permission before setting ZMR_MINING_ALLOWED=yes');
  // Do not hand the other bot processes’ environment secrets to the miner.
  const env={};
  for (const k of ['HOME','PATH','LANG','TMPDIR','TEMP','TMP','SystemRoot','USERPROFILE'])
    if (process.env[k]) env[k]=process.env[k];
  const child=spawn(bin,args,{stdio:'inherit',shell:false,env});
  const stop=()=>child.kill('SIGTERM');
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal,stop);
  child.on('error',()=>{ console.error('Unable to start miner. Check path and permissions.'); process.exitCode=1; });
  child.on('exit',code=>{process.exitCode=code??1});
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) main();
