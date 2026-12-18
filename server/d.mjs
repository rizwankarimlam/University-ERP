import { PGlite } from '@electric-sql/pglite';
import fs from 'fs';
const db = new PGlite({ initialMemory: 128*1024*1024 });
for (const f of fs.readdirSync('../db/init').sort()) await db.exec(fs.readFileSync('../db/init/'+f,'utf8'));
await db.exec('VACUUM'); await db.exec('CHECKPOINT');
const blob = await db.dumpDataDir('gzip');
fs.writeFileSync('/tmp/demo.tar.gz', Buffer.from(await blob.arrayBuffer()));
console.log('dump', fs.statSync('/tmp/demo.tar.gz').size/1e6, 'MB');
await db.close();
