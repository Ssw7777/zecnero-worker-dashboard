import http from 'node:http';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {collector, sources, demo} from './pool.mjs';

const html=readFileSync(new URL('./index.html',import.meta.url));
const now=()=>Math.floor(Date.now()/1000);

export function server(snapshot) {
  return http.createServer((req,res)=>{
    const end=(code,body='',type='text/plain')=>{
      res.writeHead(code,{
        'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
        'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
      });
      res.end(body);
    };
    const port=req.socket.localPort;
    if (!['127.0.0.1:'+port,'localhost:'+port].includes(req.headers.host)) return end(403);
    if (req.method!=='GET' && req.method!=='HEAD') return end(405);
    if (req.url==='/' || req.url==='/index.html') return end(200,html,'text/html');
    if (req.url==='/api/status') return end(200,JSON.stringify(snapshot()),'application/json');
    return end(404);
  });
}

function start() {
  const mode=process.argv[2];
  if (!['--demo','--live'].includes(mode) || process.argv.length!==3)
    throw new Error('Use node server.mjs --demo or --live');
  const port=Number(process.env.ZMR_PORT || 8787);
  if (!Number.isInteger(port)||port<1024||port>65535) throw new Error('Invalid port');
  const isDemo=mode==='--demo';
  const jobs=isDemo ? demo(now) : sources(process.env.ZMR_ADDRESS,process.env.ZMR_QUOTE==='1');
  const book=collector(jobs,now,isDemo);
  const app=server(book.snapshot);
  app.on('error',()=>{console.error('Cannot listen on local port');process.exitCode=1});
  app.listen(port,'127.0.0.1',()=>{
    console.log((isDemo?'DEMO':'LIVE')+' http://127.0.0.1:'+port+'/');
    book.refresh();
    setInterval(book.refresh,5000).unref();
  });
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) start();
