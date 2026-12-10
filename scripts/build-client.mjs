import {copyFileSync,mkdirSync} from 'node:fs';
mkdirSync(new URL('../dist/',import.meta.url),{recursive:true});
copyFileSync(new URL('../src/client.cjs',import.meta.url),new URL('../dist/client.cjs',import.meta.url));
