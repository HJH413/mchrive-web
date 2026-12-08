const characterReads=new Map();
const ttl=5*60*1000;

export async function lookupCharacterBasicByName(input,key){
  const name=input.trim().normalize('NFC');
  const now=Date.now(),day=new Date(now+9*3600000).toISOString().slice(0,10);
  const cacheKey=JSON.stringify([key,day,name.toLocaleLowerCase('ko')]);
  for(const [id,entry] of characterReads)if(entry.until<=now)characterReads.delete(id);
  let entry=characterReads.get(cacheKey);
  if(!entry){
    entry={until:Infinity};
    entry.result=(async()=>{
      const {ocid}=await nexonRead('id?'+new URLSearchParams({character_name:name}),key);
      if(!ocid)throw Error('캐릭터를 찾지 못했어요.');
      const row=await nexonRead('character/basic?'+new URLSearchParams({ocid}),key);
      if(!row.character_name)throw Error('캐릭터 정보를 불러오지 못했어요.');
      entry.until=Date.now()+ttl;
      return row;
    })().catch(error=>{characterReads.delete(cacheKey);throw error;});
    characterReads.set(cacheKey,entry);
  }
  return entry.result;
}
