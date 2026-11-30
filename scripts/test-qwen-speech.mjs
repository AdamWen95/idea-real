import {build} from 'esbuild';
import {mkdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
await mkdir('.cache/tests',{recursive:true});
await build({entryPoints:['tests/qwen-speech-live.ts'],outfile:'.cache/tests/qwen-speech-live.mjs',bundle:true,platform:'node',target:'node24',format:'esm',packages:'external'});
const result=spawnSync(process.execPath,['.cache/tests/qwen-speech-live.mjs'],{stdio:'inherit'});
process.exit(result.status??1);
