import './consent.js';
import {withDatabase} from './web-database.js';
import {ensureRecords,recordOperation} from './record-tables.js';
const ready=new Set();
self.onmessage=async({data:{id,profile,op,args}})=>{
  try{
    await Consent.require();
    const result=await withDatabase(profile,db=>{
      if(!ready.has(profile)){ensureRecords(db);ready.add(profile);}
      const value=recordOperation(db,op,args);
      return value===db?undefined:value;
    });
    self.postMessage({id,result});
  }catch(e){self.postMessage({id,error:e.message});}
};
