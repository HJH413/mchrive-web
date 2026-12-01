import initSqlite from './sqlite/index.mjs';

export const databaseName='/mchrive-web.sqlite3';
const legacyName='/web-capture.sqlite3';
let runtime;
export function sqliteRuntime(){return runtime??=initSqlite().catch(e=>{runtime=null;throw e;});}

// Sync-access handles are exclusive even across workers in the same tab. Release
// them after each operation so capture, journal, backup and other tabs can share the DB.
export async function withDatabase(profile,operation,source=null){
  const sqlite=await sqliteRuntime();
  const name=profile?'mchrive-browser-'+profile:'mchrive-browser';
  return navigator.locks.request(name+'/sqlite',async()=>{
    const pool=await sqlite.installOpfsSAHPoolVfs({name,initialCapacity:4,forceReinitIfPreviouslyFailed:true});
    await pool.unpauseVfs();
    try{
      const files=pool.getFileNames();
      if(source){
        if(!profile||files.includes(databaseName))throw Error('이미 사용 중인 DB에는 복원할 수 없습니다.');
        pool.importDb(databaseName,new Uint8Array(await source.arrayBuffer()));
      }else if(!files.includes(databaseName)&&files.includes(legacyName)){
        const legacy=new pool.OpfsSAHPoolDb(legacyName);
        try{if(legacy.selectValue('PRAGMA quick_check')!=='ok')throw Error('기존 감지 DB 검사 실패');}
        finally{legacy.close();}
        const bytes=pool.exportFile(legacyName);
        if(bytes.length)pool.importDb(databaseName,bytes);
      }
      const db=new pool.OpfsSAHPoolDb(databaseName);
      try{db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON');return await operation(db);}
      finally{db.close();}
    }finally{pool.pauseVfs();}
  });
}
