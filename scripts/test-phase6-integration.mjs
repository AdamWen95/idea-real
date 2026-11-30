import {build} from 'esbuild';import {spawnSync} from 'node:child_process';
await build({entryPoints:['tests/production-live.ts'],outfile:'.cache/tests/production-live.mjs',bundle:true,platform:'node',target:'node24',format:'esm',packages:'external'});
const r=spawnSync(process.execPath,['.cache/tests/production-live.mjs'],{stdio:'inherit',windowsHide:true});process.exit(r.status??1);
